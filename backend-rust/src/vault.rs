use crate::{
    AppError, AppState, MAX_DEPTH, MAX_PAGE_BYTES, MAX_PAGES, MAX_TOTAL_BYTES, auth::Auth, db,
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const ROLLBACK_TTL: i64 = 7 * 24 * 60 * 60;
const NODE_COLUMNS: &str =
    "id,user_id,parent_id,ciphertext,iv,version,revision,created_at,updated_at";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Kdf {
    algorithm: String,
    salt: String,
    memory: u32,
    iterations: u32,
    parallelism: u32,
    #[serde(rename = "hashLength")]
    hash_length: u32,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Wrapper {
    kdf_params: Kdf,
    wrapped_dek: String,
    dek_iv: String,
    verifier_ciphertext: String,
    verifier_iv: String,
}
fn b64(value: &str, min: usize, max: usize) -> Result<usize, AppError> {
    if value.len() > max.saturating_add(2).saturating_div(3).saturating_mul(4) {
        return Err(AppError::bad("Encrypted value exceeds its size limit."));
    }
    let decoded = STANDARD
        .decode(value)
        .map_err(|_| AppError::bad("Invalid base64 encrypted value."))?;
    if decoded.len() < min || decoded.len() > max || STANDARD.encode(&decoded) != value {
        return Err(AppError::bad("Invalid encrypted value length or encoding."));
    }
    Ok(decoded.len())
}
impl Wrapper {
    fn validate(&self) -> Result<(), AppError> {
        let k = &self.kdf_params;
        if k.algorithm != "argon2id"
            || !(65536..=262144).contains(&k.memory)
            || !(3..=10).contains(&k.iterations)
            || !(1..=4).contains(&k.parallelism)
            || k.hash_length != 32
        {
            return Err(AppError::bad("Unsupported KDF parameters."));
        }
        b64(&k.salt, 16, 64)?;
        b64(&self.wrapped_dek, 48, 48)?;
        b64(&self.dek_iv, 12, 12)?;
        // AES-GCM ciphertext of the 22-byte fixed verifier (incl. 16-byte tag).
        b64(&self.verifier_ciphertext, 38, 38)?;
        b64(&self.verifier_iv, 12, 12)?;
        if self.dek_iv == self.verifier_iv {
            return Err(AppError::bad("Wrapper IVs must differ."));
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Meta {
    user_id: String,
    key_revision: i64,
    active: Wrapper,
    recovery: Option<Wrapper>,
    previous: Option<Wrapper>,
    previous_key_valid_until: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rotation {
    expected_revision: i64,
    new_active: Wrapper,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recovery {
    expected_revision: i64,
    #[serde(deserialize_with = "explicit_nullable")]
    recovery: Option<Wrapper>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Revision {
    expected_revision: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Delete {
    expected_revision: i64,
    expected_descendants: Option<u32>,
}
fn explicit_nullable<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}
fn dump(wrapper: &Wrapper) -> Result<String, AppError> {
    serde_json::to_string(wrapper).map_err(|_| AppError::internal())
}
fn load(raw: String) -> Result<Wrapper, AppError> {
    serde_json::from_str(&raw).map_err(|_| AppError::internal())
}

fn read_meta(c: &Connection, user: &str) -> Result<Meta, AppError> {
    let raw=c.query_row("SELECT key_revision,active_wrapper,recovery_wrapper,previous_wrapper,previous_key_valid_until FROM vault_meta WHERE user_id=?1",[user],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?,r.get::<_,Option<i64>>(4)?)))?;
    Ok(Meta {
        user_id: user.to_string(),
        key_revision: raw.0,
        active: load(raw.1)?,
        recovery: raw.2.map(load).transpose()?,
        previous: raw.3.map(load).transpose()?,
        previous_key_valid_until: raw.4.map(db::timestamp),
    })
}
fn require_revision(c: &Connection, user: &str, revision: i64) -> Result<Meta, AppError> {
    let meta = read_meta(c, user)?;
    if revision < 1 || meta.key_revision != revision {
        return Err(AppError::conflict(
            "Vault key revision has changed. Reload before retrying.",
        ));
    }
    Ok(meta)
}
fn unique_fresh_kdf(meta: &Meta, next: &Wrapper) -> Result<(), AppError> {
    // All key wrappers are independently derived from fresh per-wrapper salts.
    let reused = [
        Some(&meta.active),
        meta.recovery.as_ref(),
        meta.previous.as_ref(),
    ]
    .into_iter()
    .flatten()
    .any(|existing| existing.kdf_params.salt == next.kdf_params.salt);
    if reused {
        return Err(AppError::bad("New wrapper must use a fresh KDF salt."));
    }
    Ok(())
}
pub async fn get_meta(State(state): State<AppState>, auth: Auth) -> Result<Json<Meta>, AppError> {
    db::run(&state, move |c| {
        auth.require(c)?;
        db::purge(c, db::now())?;
        Ok(Json(read_meta(c, &auth.user_id)?))
    })
    .await
}
pub async fn create_meta(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Wrapper>,
) -> Result<(StatusCode, Json<Meta>), AppError> {
    input.validate()?;
    db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require_recent(&tx)?;
        tx.execute(
            "INSERT INTO vault_meta(user_id,key_revision,active_wrapper) VALUES(?1,1,?2)",
            params![auth.user_id, dump(&input)?],
        )?;
        let result = read_meta(&tx, &auth.user_id)?;
        tx.commit()?;
        Ok((StatusCode::CREATED, Json(result)))
    })
    .await
}
pub async fn rotate(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Rotation>,
) -> Result<Json<Meta>, AppError> {
    input.new_active.validate()?;
    db::run(&state,move|c|{
       db::purge(c,db::now())?;
       let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
       auth.require_recent(&tx)?;
       let old=require_revision(&tx,&auth.user_id,input.expected_revision)?;
       unique_fresh_kdf(&old,&input.new_active)?;
       tx.execute("UPDATE vault_meta SET active_wrapper=?1,previous_wrapper=active_wrapper,previous_key_valid_until=?2,key_revision=key_revision+1 WHERE user_id=?3 AND key_revision=?4",params![dump(&input.new_active)?,db::now()+ROLLBACK_TTL,auth.user_id,input.expected_revision])?;
       let result=read_meta(&tx,&auth.user_id)?;
       tx.commit()?;
       Ok(Json(result))
    }).await
}
pub async fn set_recovery(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Recovery>,
) -> Result<Json<Meta>, AppError> {
    if let Some(wrapper) = &input.recovery {
        wrapper.validate()?;
    }
    db::run(&state,move|c|{
       db::purge(c,db::now())?;
       let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
       auth.require_recent(&tx)?;
       let old=require_revision(&tx,&auth.user_id,input.expected_revision)?;
       if let Some(next)=&input.recovery{unique_fresh_kdf(&old,next)?;}
       tx.execute("UPDATE vault_meta SET recovery_wrapper=?1,key_revision=key_revision+1 WHERE user_id=?2 AND key_revision=?3",params![input.recovery.as_ref().map(dump).transpose()?,auth.user_id,input.expected_revision])?;
       let result=read_meta(&tx,&auth.user_id)?;
       tx.commit()?;
       Ok(Json(result))
    }).await
}
pub async fn rollback(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Revision>,
) -> Result<Json<Meta>, AppError> {
    db::run(&state,move|c|{
       db::purge(c,db::now())?;
       let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
       auth.require_recent(&tx)?;
       require_revision(&tx,&auth.user_id,input.expected_revision)?;
       let changed=tx.execute("UPDATE vault_meta SET active_wrapper=previous_wrapper,previous_wrapper=NULL,previous_key_valid_until=NULL,key_revision=key_revision+1 WHERE user_id=?1 AND key_revision=?2 AND previous_key_valid_until>?3",params![auth.user_id,input.expected_revision,db::now()])?;
       if changed!=1{return Err(AppError::conflict("No valid rollback wrapper exists."));}
       let result=read_meta(&tx,&auth.user_id)?;
       tx.commit()?;
       Ok(Json(result))
    }).await
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NodeInput {
    id: Uuid,
    parent_id: Option<Uuid>,
    ciphertext: String,
    iv: String,
    version: i32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NodeUpdate {
    expected_revision: i64,
    ciphertext: String,
    iv: String,
    version: i32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Move {
    expected_revision: i64,
    #[serde(deserialize_with = "explicit_nullable")]
    parent_id: Option<Uuid>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Node {
    id: Uuid,
    user_id: Uuid,
    parent_id: Option<Uuid>,
    ciphertext: String,
    iv: String,
    version: i32,
    revision: i64,
    created_at: String,
    updated_at: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct List {
    limit: Option<u32>,
    after: Option<Uuid>,
}
#[derive(Serialize)]
pub struct PageList {
    nodes: Vec<Node>,
    next_after: Option<Uuid>,
}

fn envelope(ciphertext: &str, iv: &str, version: i32) -> Result<usize, AppError> {
    if version != 1 {
        return Err(AppError::bad("Unsupported encrypted envelope version."));
    }
    b64(iv, 12, 12)?;
    b64(ciphertext, 16, MAX_PAGE_BYTES)?;
    Ok(ciphertext.len())
}
fn parse_uuid(v: String, idx: usize) -> rusqlite::Result<Uuid> {
    Uuid::parse_str(&v).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}
fn read_node(r: &rusqlite::Row<'_>) -> rusqlite::Result<Node> {
    Ok(Node {
        id: parse_uuid(r.get(0)?, 0)?,
        user_id: parse_uuid(r.get(1)?, 1)?,
        parent_id: r
            .get::<_, Option<String>>(2)?
            .map(|v| parse_uuid(v, 2))
            .transpose()?,
        ciphertext: r.get(3)?,
        iv: r.get(4)?,
        version: r.get(5)?,
        revision: r.get(6)?,
        created_at: db::timestamp(r.get(7)?),
        updated_at: db::timestamp(r.get(8)?),
    })
}
fn one(c: &Connection, user: &str, id: &str) -> Result<Node, AppError> {
    Ok(c.query_row(
        &format!("SELECT {NODE_COLUMNS} FROM nodes WHERE user_id=?1 AND id=?2"),
        params![user, id],
        read_node,
    )?)
}
fn list(
    c: &Connection,
    user: &str,
    limit: u32,
    after: Option<Uuid>,
) -> Result<Vec<Node>, AppError> {
    let mut statement=c.prepare(&format!("SELECT {NODE_COLUMNS} FROM nodes WHERE user_id=?1 AND (?2 IS NULL OR id>?2) ORDER BY id LIMIT ?3"))?;
    Ok(statement
        .query_map(
            params![user, after.map(|v| v.to_string()), limit],
            read_node,
        )?
        .collect::<Result<Vec<_>, _>>()?)
}
fn quota(
    c: &Connection,
    user: &str,
    new_pages: usize,
    bytes: usize,
    replaced: usize,
) -> Result<(), AppError> {
    let (count, total): (i64, i64) = c.query_row(
        "SELECT count(*),coalesce(sum(length(ciphertext)),0) FROM nodes WHERE user_id=?1",
        [user],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if count as usize + new_pages > MAX_PAGES
        || (total as usize)
            .saturating_sub(replaced)
            .saturating_add(bytes)
            > MAX_TOTAL_BYTES
    {
        return Err(AppError::bad("Vault storage limit exceeded."));
    }
    Ok(())
}
fn node_parent(
    c: &Connection,
    user: &str,
    parent: Option<Uuid>,
    child_id: Uuid,
) -> Result<usize, AppError> {
    let Some(parent) = parent else {
        return Ok(0);
    };
    let mut cursor = Some(parent);
    let mut seen = HashSet::new();
    while let Some(id) = cursor {
        if id == child_id || !seen.insert(id) {
            return Err(AppError::bad("Page hierarchy would contain a cycle."));
        }
        if seen.len() >= MAX_DEPTH {
            return Err(AppError::bad("Page hierarchy is too deep."));
        }
        let p = c
            .query_row(
                "SELECT parent_id FROM nodes WHERE user_id=?1 AND id=?2",
                params![user, id.to_string()],
                |r| r.get::<_, Option<String>>(0),
            )
            .optional()?
            .ok_or_else(AppError::not_found)?;
        cursor = p
            .map(|v| Uuid::parse_str(&v).map_err(|_| AppError::internal()))
            .transpose()?;
    }
    Ok(seen.len())
}
fn check_rev(node: &Node, expected: i64) -> Result<(), AppError> {
    if expected != node.revision || expected < 1 {
        return Err(AppError::conflict(
            "Page revision has changed. Reload before retrying.",
        ));
    }
    Ok(())
}
fn remember_nonce(c: &Connection, user: &str, id: &str, iv: &str) -> Result<(), AppError> {
    // AES-GCM requires nonce uniqueness for the same DEK, even with different row AAD.
    let count: i64 = c.query_row(
        "SELECT count(*) FROM node_nonces WHERE user_id=?1",
        [user],
        |r| r.get(0),
    )?;
    if count >= 1_000_000 {
        return Err(AppError::conflict(
            "Vault update limit reached. A fresh-key migration is required.",
        ));
    }
    let changed = c.execute(
        "INSERT OR IGNORE INTO node_nonces VALUES(?1,?2,?3)",
        params![user, id, iv],
    )?;
    if changed != 1 {
        return Err(AppError::conflict(
            "An IV has already been used in this vault.",
        ));
    }
    Ok(())
}
fn insert_node(c: &Connection, user: &str, input: &NodeInput, now: i64) -> Result<(), AppError> {
    c.execute("INSERT INTO nodes(user_id,id,parent_id,ciphertext,iv,version,revision,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,1,?7,?7)",params![user,input.id.to_string(),input.parent_id.map(|v|v.to_string()),input.ciphertext,input.iv,input.version,now])?;
    remember_nonce(c, user, &input.id.to_string(), &input.iv)
}
pub async fn list_nodes(
    State(state): State<AppState>,
    auth: Auth,
    Query(input): Query<List>,
) -> Result<Json<PageList>, AppError> {
    let limit = input.limit.unwrap_or(100).clamp(1, 100);
    db::run(&state,move|c|{
        auth.require(c)?;
        // Cap response size as well as count to avoid allocating all ciphertext in a list page.
        let mut statement=c.prepare(&format!("SELECT {NODE_COLUMNS} FROM nodes WHERE user_id=?1 AND (?2 IS NULL OR id>?2) ORDER BY id LIMIT ?3"))?;
        let mut rows=statement.query(params![auth.user_id,input.after.map(|v|v.to_string()),limit+1])?;
        let mut nodes=Vec::new();
        let mut total=0;
        let mut more=false;
        while let Some(row)=rows.next()?{
            let node=read_node(row)?;
            if nodes.len()==limit as usize || total+node.ciphertext.len()>2*1024*1024{more=true;break;}
            total+=node.ciphertext.len();
            nodes.push(node);
        }
        let next_after=if more{nodes.last().map(|n|n.id)}else{None};
        Ok(Json(PageList{nodes,next_after}))
    }).await
}
pub async fn get_node(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<Uuid>,
) -> Result<Json<Node>, AppError> {
    db::run(&state, move |c| {
        auth.require(c)?;
        Ok(Json(one(c, &auth.user_id, &id.to_string())?))
    })
    .await
}
pub async fn create_node(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<NodeInput>,
) -> Result<(StatusCode, Json<Node>), AppError> {
    let bytes = envelope(&input.ciphertext, &input.iv, input.version)?;
    db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        read_meta(&tx, &auth.user_id)?;
        node_parent(&tx, &auth.user_id, input.parent_id, input.id)?;
        quota(&tx, &auth.user_id, 1, bytes, 0)?;
        insert_node(&tx, &auth.user_id, &input, db::now())?;
        let result = one(&tx, &auth.user_id, &input.id.to_string())?;
        tx.commit()?;
        Ok((StatusCode::CREATED, Json(result)))
    })
    .await
}
pub async fn update_node(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<Uuid>,
    Json(input): Json<NodeUpdate>,
) -> Result<Json<Node>, AppError> {
    let bytes = envelope(&input.ciphertext, &input.iv, input.version)?;
    db::run(&state,move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        let old=one(&tx,&auth.user_id,&id.to_string())?;
        check_rev(&old,input.expected_revision)?;
        quota(&tx,&auth.user_id,0,bytes,old.ciphertext.len())?;
        remember_nonce(&tx,&auth.user_id,&id.to_string(),&input.iv)?;
        tx.execute("UPDATE nodes SET ciphertext=?1,iv=?2,version=?3,revision=revision+1,updated_at=?4 WHERE user_id=?5 AND id=?6 AND revision=?7",params![input.ciphertext,input.iv,input.version,db::now(),auth.user_id,id.to_string(),input.expected_revision])?;
        let result=one(&tx,&auth.user_id,&id.to_string())?;
        tx.commit()?;
        Ok(Json(result))
    }).await
}
pub async fn move_node(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<Uuid>,
    Json(input): Json<Move>,
) -> Result<Json<Node>, AppError> {
    db::run(&state,move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        let old=one(&tx,&auth.user_id,&id.to_string())?;
        check_rev(&old,input.expected_revision)?;
        let parent_depth=node_parent(&tx,&auth.user_id,input.parent_id,id)?;
        let subtree_height:i64=tx.query_row("WITH RECURSIVE subtree(id,depth) AS (SELECT ?2,1 UNION ALL SELECT n.id,s.depth+1 FROM nodes n JOIN subtree s ON n.parent_id=s.id WHERE n.user_id=?1) SELECT max(depth) FROM subtree",params![auth.user_id,id.to_string()],|r|r.get(0))?;
        if parent_depth+subtree_height as usize>MAX_DEPTH{return Err(AppError::bad("Page hierarchy is too deep."));}
        tx.execute("UPDATE nodes SET parent_id=?1,revision=revision+1,updated_at=?2 WHERE user_id=?3 AND id=?4 AND revision=?5",params![input.parent_id.map(|v|v.to_string()),db::now(),auth.user_id,id.to_string(),input.expected_revision])?;
        let result=one(&tx,&auth.user_id,&id.to_string())?;
        tx.commit()?;
        Ok(Json(result))
    }).await
}
pub async fn delete_node(
    State(state): State<AppState>,
    auth: Auth,
    Path(id): Path<Uuid>,
    Query(input): Query<Delete>,
) -> Result<StatusCode, AppError> {
    db::run(&state,move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        check_rev(&one(&tx,&auth.user_id,&id.to_string())?,input.expected_revision)?;
        let descendants:i64=tx.query_row("WITH RECURSIVE subtree(id) AS (SELECT ?2 UNION ALL SELECT n.id FROM nodes n JOIN subtree s ON n.parent_id=s.id WHERE n.user_id=?1) SELECT count(*)-1 FROM subtree",params![auth.user_id,id.to_string()],|r|r.get(0))?;
        if descendants>0 {
            auth.require_recent(&tx)?;
            if input.expected_descendants!=Some(descendants as u32){return Err(AppError::conflict("Recursive deletion requires the current descendant count and recent reauthentication."));}
        }else if input.expected_descendants.unwrap_or(0)!=0{return Err(AppError::conflict("Page hierarchy changed. Reload before retrying."));}
        tx.execute("DELETE FROM nodes WHERE user_id=?1 AND id=?2 AND revision=?3",params![auth.user_id,id.to_string(),input.expected_revision])?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    }).await
}
#[derive(Serialize)]
pub struct Backup {
    format: &'static str,
    created_at: String,
    meta: Meta,
    nodes: Vec<Node>,
}
pub async fn backup(State(state): State<AppState>, auth: Auth) -> Result<Json<Backup>, AppError> {
    db::run(&state, move |c| {
        db::purge(c, db::now())?;
        let tx = c.transaction()?;
        auth.require_recent(&tx)?;
        let meta = read_meta(&tx, &auth.user_id)?;
        let nodes = list(&tx, &auth.user_id, MAX_PAGES as u32, None)?;
        tx.commit()?;
        Ok(Json(Backup {
            format: "vault-tree-native-encrypted-backup-v1",
            created_at: db::timestamp(db::now()),
            meta,
            nodes,
        }))
    })
    .await
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Restore {
    expected_key_revision: Option<i64>,
    initialize: Option<Wrapper>,
    recovery: Option<Wrapper>,
    nodes: Vec<NodeInput>,
}
#[derive(Serialize)]
pub struct Restored {
    inserted: usize,
    key_revision: i64,
}
fn order_restore(nodes: &[NodeInput]) -> Result<Vec<usize>, AppError> {
    if nodes.len() > MAX_PAGES {
        return Err(AppError::bad("Backup exceeds the page limit."));
    }
    let positions = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id, i))
        .collect::<HashMap<_, _>>();
    if positions.len() != nodes.len() {
        return Err(AppError::bad("Backup contains duplicate page IDs."));
    }
    let mut depths = Vec::with_capacity(nodes.len());
    for (idx, node) in nodes.iter().enumerate() {
        let mut seen = HashSet::from([node.id]);
        let mut cursor = node.parent_id;
        while let Some(p) = cursor {
            if !seen.insert(p) || seen.len() > MAX_DEPTH {
                return Err(AppError::bad(
                    "Backup hierarchy contains a cycle or is too deep.",
                ));
            }
            let i = positions
                .get(&p)
                .ok_or(AppError::bad("Backup contains a missing parent."))?;
            cursor = nodes[*i].parent_id;
        }
        depths.push((seen.len(), idx));
    }
    depths.sort_unstable();
    Ok(depths.into_iter().map(|(_, idx)| idx).collect())
}
pub async fn restore(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Restore>,
) -> Result<(StatusCode, Json<Restored>), AppError> {
    let order = order_restore(&input.nodes)?;
    let mut total = 0_usize;
    for node in &input.nodes {
        total = total.saturating_add(envelope(&node.ciphertext, &node.iv, node.version)?);
    }
    if total > MAX_TOTAL_BYTES {
        return Err(AppError::bad("Backup exceeds the storage limit."));
    }
    if let Some(init) = &input.initialize {
        init.validate()?;
    }
    if let Some(recovery) = &input.recovery {
        recovery.validate()?;
    }
    db::run(&state,move|c|{
        db::purge(c,db::now())?;
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require_recent(&tx)?;
        let old=read_meta(&tx,&auth.user_id);
        let revision=if let Some(init)=&input.initialize{
            if input.expected_key_revision.is_some(){return Err(AppError::bad("Initial restore cannot specify an existing key revision."));}
            match old{Ok(_)=>return Err(AppError::conflict("Destination vault already exists.")),Err(e) if e.status==StatusCode::NOT_FOUND=>{},Err(e)=>return Err(e)}
            if input.recovery.as_ref().is_some_and(|next|next.kdf_params.salt==init.kdf_params.salt){return Err(AppError::bad("Recovery must use an independent KDF salt."));}
            tx.execute("INSERT INTO vault_meta(user_id,key_revision,active_wrapper,recovery_wrapper) VALUES(?1,1,?2,?3)",params![auth.user_id,dump(init)?,input.recovery.as_ref().map(dump).transpose()?])?;
            1
        }else{
            if input.recovery.is_some(){return Err(AppError::bad("Recovery metadata cannot overwrite an existing vault."));}
            let expected=input.expected_key_revision.ok_or(AppError::bad("Destination key revision is required."))?;
            let old=old?;
            if expected!=old.key_revision{return Err(AppError::conflict("Destination key revision has changed."));}
            expected
        };
        quota(&tx,&auth.user_id,input.nodes.len(),total,0)?;
        for idx in order{insert_node(&tx,&auth.user_id,&input.nodes[idx],db::now())?;}
        // Any invalid record, conflict or constraint violation aborts the entire import.
        tx.commit()?;
        Ok((StatusCode::CREATED,Json(Restored{inserted:input.nodes.len(),key_revision:revision})))
    }).await
}
