use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;
use uuid::Uuid;
use vault_tree_native::{AppState, MailError, MailMessage, Mailer, router};

#[derive(Default)]
struct TestMail(Mutex<Vec<(String, String, String)>>);
impl Mailer for TestMail {
    fn deliver(&self, m: MailMessage<'_>) -> Result<(), MailError> {
        self.0
            .lock()
            .unwrap()
            .push((m.purpose.into(), m.recipient.into(), m.token.into()));
        Ok(())
    }
}
impl TestMail {
    fn token(&self, purpose: &str, email: &str) -> String {
        self.0
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|v| v.0 == purpose && v.1 == email)
            .unwrap()
            .2
            .clone()
    }
}
async fn req(
    app: &Router,
    method: Method,
    path: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header("Authorization", format!("Bearer {token}"));
    }
    let body = if let Some(body) = body {
        builder = builder.header("Content-Type", "application/json");
        Body::from(body.to_string())
    } else {
        Body::empty()
    };
    let response = app
        .clone()
        .oneshot(builder.body(body).unwrap())
        .await
        .unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 21 * 1024 * 1024)
        .await
        .unwrap();
    let data = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, data)
}
const PW: &str = "synthetic test password chosen by owner";
const PW2: &str = "synthetic alternate test password";
async fn signup(app: &Router, mail: &TestMail, email: &str) -> String {
    let (status, _) = req(
        app,
        Method::POST,
        "/v1/auth/register",
        None,
        Some(json!({"email":email,"password":PW})),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let token = mail.token("verify_email", email);
    let (status, _) = req(
        app,
        Method::POST,
        "/v1/auth/verify-email",
        None,
        Some(json!({"token":token,"new_password":PW})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    login(app, email, PW).await
}
async fn login(app: &Router, email: &str, pw: &str) -> String {
    let (status, body) = req(
        app,
        Method::POST,
        "/v1/auth/login",
        None,
        Some(json!({"email":email,"password":pw})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["access_token"].as_str().unwrap().into()
}
fn setup() -> (AppState, Router, Arc<TestMail>) {
    let mail = Arc::new(TestMail::default());
    let state = AppState::open(Path::new(":memory:"), mail.clone()).unwrap();
    (state.clone(), router(state), mail)
}
fn b64(byte: u8, len: usize) -> String {
    STANDARD.encode(vec![byte; len])
}
fn wrapper(seed: u8) -> Value {
    json!({"kdf_params":{"algorithm":"argon2id","salt":b64(seed,16),"memory":65536,"iterations":3,"parallelism":1,"hashLength":32},"wrapped_dek":b64(seed,48),"dek_iv":b64(seed,12),"verifier_ciphertext":b64(seed,38),"verifier_iv":b64(seed.wrapping_add(1),12)})
}
fn node(id: Uuid, parent: Option<Uuid>, iv: u8) -> Value {
    json!({"id":id,"parent_id":parent,"ciphertext":b64(77,64),"iv":b64(iv,12),"version":1})
}
async fn init(app: &Router, token: &str, seed: u8) {
    let (status, body) = req(
        app,
        Method::POST,
        "/v1/vault/meta",
        Some(token),
        Some(wrapper(seed)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}
async fn create(app: &Router, token: &str, id: Uuid, parent: Option<Uuid>, iv: u8) {
    let (status, body) = req(
        app,
        Method::POST,
        "/v1/vault/nodes",
        Some(token),
        Some(node(id, parent, iv)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}
fn page_path(id: Uuid) -> String {
    format!("/v1/vault/nodes/{id}")
}

#[tokio::test]
async fn auth_lifecycle_verification_one_use_reset_revoke_reauth() {
    let (_, app, mail) = setup();
    let email = "alice@example.invalid";
    let (status, _) = req(
        &app,
        Method::POST,
        "/v1/auth/register",
        None,
        Some(json!({"email":email,"password":PW2})),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/login",
            None,
            Some(json!({"email":email,"password":PW2}))
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let old = mail.token("verify_email", email);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/resend-verification",
            None,
            Some(json!({"email":email}))
        )
        .await
        .0,
        StatusCode::ACCEPTED
    );
    let verification = mail.token("verify_email", email);
    assert_ne!(old, verification);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/verify-email",
            None,
            Some(json!({"token":old,"new_password":PW}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/verify-email",
            None,
            Some(json!({"token":verification,"new_password":PW}))
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/verify-email",
            None,
            Some(json!({"token":verification,"new_password":PW2}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/login",
            None,
            Some(json!({"email":email,"password":PW2}))
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let token = login(&app, email, PW).await;
    assert_eq!(
        req(&app, Method::GET, "/v1/auth/session", Some(&token), None)
            .await
            .0,
        StatusCode::OK
    );
    let (status, new) = req(&app, Method::POST, "/v1/auth/refresh", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    let fresh = new["access_token"].as_str().unwrap();
    assert_ne!(token, fresh);
    assert_eq!(
        req(&app, Method::GET, "/v1/auth/session", Some(&token), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/reauth",
            Some(fresh),
            Some(json!({"password":PW2}))
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/reauth",
            Some(fresh),
            Some(json!({"password":PW}))
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (existing_status, existing) = req(
        &app,
        Method::POST,
        "/v1/auth/password/reset/request",
        None,
        Some(json!({"email":email})),
    )
    .await;
    let (missing_status, missing) = req(
        &app,
        Method::POST,
        "/v1/auth/password/reset/request",
        None,
        Some(json!({"email":"missing@example.invalid"})),
    )
    .await;
    assert_eq!(existing_status, missing_status);
    assert_eq!(existing, missing);
    let reset = mail.token("reset_password", email);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/password/reset/confirm",
            None,
            Some(json!({"token":reset,"new_password":PW2}))
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/password/reset/confirm",
            None,
            Some(json!({"token":reset,"new_password":PW}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        req(&app, Method::GET, "/v1/auth/session", Some(fresh), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let token = login(&app, email, PW2).await;
    let other = login(&app, email, PW2).await;
    assert_eq!(
        req(&app, Method::POST, "/v1/auth/logout", Some(&token), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        req(&app, Method::GET, "/v1/auth/session", Some(&token), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/logout-all",
            Some(&other),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        req(&app, Method::GET, "/v1/auth/session", Some(&other), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}
#[tokio::test]
async fn encrypted_crud_tenant_boundary_concurrent_cas_cycles_and_nonce_reuse() {
    let (_, app, mail) = setup();
    let alice = signup(&app, &mail, "alice@example.invalid").await;
    let bob = signup(&app, &mail, "bob@example.invalid").await;
    let root = Uuid::new_v4();
    let child = Uuid::new_v4();
    let other = Uuid::new_v4();
    assert_eq!(
        req(&app, Method::GET, "/v1/vault/nodes", None, None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/nodes",
            Some(&alice),
            Some(node(root, None, 1))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    init(&app, &alice, 20).await;
    init(&app, &bob, 30).await;
    create(&app, &alice, root, None, 1).await;
    create(&app, &alice, child, Some(root), 2).await;
    create(&app, &bob, other, None, 1).await; // nonce scope is vault, not global.
    let (status, data) = req(&app, Method::GET, "/v1/vault/nodes", Some(&bob), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(data["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(data["nodes"][0]["id"], other.to_string());
    assert_eq!(
        req(&app, Method::GET, &page_path(root), Some(&bob), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(
            &app,
            Method::PUT,
            &page_path(root),
            Some(&bob),
            Some(json!({"expected_revision":1,"ciphertext":b64(1,64),"iv":b64(3,12),"version":1}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(
            &app,
            Method::DELETE,
            &format!("{}?expected_revision=1", page_path(root)),
            Some(&bob),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/nodes",
            Some(&bob),
            Some(node(Uuid::new_v4(), Some(root), 3))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(
            &app,
            Method::PATCH,
            &format!("{}/parent", page_path(root)),
            Some(&alice),
            Some(json!({"expected_revision":1,"parent_id":child}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        req(
            &app,
            Method::PATCH,
            &format!("{}/parent", page_path(child)),
            Some(&alice),
            Some(json!({"expected_revision":1}))
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let body = json!({"expected_revision":1,"ciphertext":b64(12,64),"iv":b64(3,12),"version":1});
    let body2 = json!({"expected_revision":1,"ciphertext":b64(13,64),"iv":b64(4,12),"version":1});
    let path = page_path(root);
    let (a, b) = tokio::join!(
        req(&app, Method::PUT, &path, Some(&alice), Some(body)),
        req(&app, Method::PUT, &path, Some(&alice), Some(body2))
    );
    assert!(
        (a.0 == StatusCode::OK && b.0 == StatusCode::CONFLICT)
            || (b.0 == StatusCode::OK && a.0 == StatusCode::CONFLICT)
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/nodes",
            Some(&alice),
            Some(node(Uuid::new_v4(), None, 1))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(req(&app,Method::PUT,&path,Some(&alice),Some(json!({"expected_revision":2,"ciphertext":"plaintext rejected","iv":b64(8,12),"version":1}))).await.0,StatusCode::BAD_REQUEST);
    assert_eq!(req(&app,Method::PUT,&path,Some(&alice),Some(json!({"expected_revision":2,"ciphertext":b64(12,64),"iv":b64(8,12),"version":1,"master_passphrase":"SHOULD NOT BE ACCEPTED"}))).await.0,StatusCode::UNPROCESSABLE_ENTITY);
    let (status, first) = req(
        &app,
        Method::GET,
        "/v1/vault/nodes?limit=1",
        Some(&alice),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let after = first["next_after"].as_str().unwrap();
    let (status, last) = req(
        &app,
        Method::GET,
        &format!("/v1/vault/nodes?limit=1&after={after}"),
        Some(&alice),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(last["next_after"], Value::Null);
    assert_ne!(first["nodes"][0]["id"], last["nodes"][0]["id"]);
    assert_eq!(
        req(
            &app,
            Method::DELETE,
            &format!("{path}?expected_revision=2"),
            Some(&alice),
            None
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        req(
            &app,
            Method::DELETE,
            &format!("{path}?expected_revision=2&expected_descendants=1"),
            Some(&alice),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        req(&app, Method::GET, &page_path(child), Some(&alice), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        req(&app, Method::GET, &page_path(other), Some(&bob), None)
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/nodes",
            Some(&alice),
            Some(node(root, None, 1))
        )
        .await
        .0,
        StatusCode::CONFLICT,
        "deleted row IV must remain reserved"
    );
}
#[tokio::test]
async fn key_revision_and_encrypted_backup_restore_are_atomic() {
    let (_, app, mail) = setup();
    let alice = signup(&app, &mail, "alice@example.invalid").await;
    let bob = signup(&app, &mail, "bob@example.invalid").await;
    init(&app, &alice, 50).await;
    let mut weak = wrapper(51);
    weak["kdf_params"]["memory"] = json!(4096);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/meta/rotate",
            Some(&alice),
            Some(json!({"expected_revision":1,"new_active":weak}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (status, data) = req(
        &app,
        Method::POST,
        "/v1/vault/meta/rotate",
        Some(&alice),
        Some(json!({"expected_revision":1,"new_active":wrapper(52)})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(data["key_revision"], 2);
    assert_eq!(data["previous"], wrapper(50));
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/meta/rotate",
            Some(&alice),
            Some(json!({"expected_revision":1,"new_active":wrapper(53)}))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        req(
            &app,
            Method::PUT,
            "/v1/vault/meta/recovery",
            Some(&alice),
            Some(json!({"expected_revision":2,"recovery":wrapper(54)}))
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        req(
            &app,
            Method::PUT,
            "/v1/vault/meta/recovery",
            Some(&alice),
            Some(json!({"expected_revision":3}))
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (status, meta) = req(
        &app,
        Method::POST,
        "/v1/vault/meta/rollback",
        Some(&alice),
        Some(json!({"expected_revision":3})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(meta["key_revision"], 4);
    assert_eq!(meta["active"], wrapper(50));
    assert_eq!(meta["previous"], Value::Null);
    let root = Uuid::new_v4();
    let child = Uuid::new_v4();
    create(&app, &alice, root, None, 5).await;
    create(&app, &alice, child, Some(root), 6).await;
    let (status, backup) = req(&app, Method::GET, "/v1/vault/backup", Some(&alice), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(backup["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(backup["meta"]["active"], wrapper(50));
    let rows=backup["nodes"].as_array().unwrap().iter().map(|n|json!({"id":n["id"],"parent_id":n["parent_id"],"ciphertext":n["ciphertext"],"iv":n["iv"],"version":n["version"]})).collect::<Vec<_>>();
    // Destination has no vault; restore wrappers and original AAD IDs, never source ownership.
    let restore = json!({"initialize":backup["meta"]["active"],"recovery":backup["meta"]["recovery"],"nodes":rows});
    let (status, result) = req(
        &app,
        Method::POST,
        "/v1/vault/restore",
        Some(&bob),
        Some(restore.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{result}");
    assert_eq!(result["inserted"], 2);
    let (status, data) = req(&app, Method::GET, &page_path(child), Some(&bob), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(data["parent_id"], root.to_string());
    assert_eq!(data["ciphertext"], b64(77, 64));
    let (_, source) = req(&app, Method::GET, &page_path(child), Some(&alice), None).await;
    assert_ne!(data["user_id"], source["user_id"]);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/restore",
            Some(&bob),
            Some(restore)
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let new = Uuid::new_v4();
    let conflict =
        json!({"expected_key_revision":1,"nodes":[node(new,None,10),node(root,None,11)]});
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/restore",
            Some(&bob),
            Some(conflict)
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        req(&app, Method::GET, &page_path(new), Some(&bob), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let c1 = Uuid::new_v4();
    let c2 = Uuid::new_v4();
    assert_eq!(req(&app,Method::POST,"/v1/vault/restore",Some(&bob),Some(json!({"expected_key_revision":1,"nodes":[node(c1,Some(c2),14),node(c2,Some(c1),15)]}))).await.0,StatusCode::BAD_REQUEST);
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/restore",
            Some(&bob),
            Some(json!({"expected_key_revision":1,"nodes":[node(c1,Some(Uuid::new_v4()),14)]}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
}
#[tokio::test]
async fn restart_preserves_records_and_expired_reauth_and_tokens_fail() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.sqlite");
    let mail = Arc::new(TestMail::default());
    let state = AppState::open(&path, mail.clone()).unwrap();
    let app = router(state.clone());
    let user = signup(&app, &mail, "alice@example.invalid").await;
    init(&app, &user, 90).await;
    create(&app, &user, Uuid::new_v4(), None, 95).await;
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/vault/meta/rotate",
            Some(&user),
            Some(json!({"expected_revision":1,"new_active":wrapper(92)}))
        )
        .await
        .0,
        StatusCode::OK
    );
    drop(app);
    drop(state);
    let c = rusqlite::Connection::open(&path).unwrap();
    let password_hash: String = c
        .query_row("SELECT password_hash FROM users", [], |r| r.get(0))
        .unwrap();
    assert!(password_hash.starts_with("$argon2id$"));
    assert!(!password_hash.contains(PW));
    let digest: Vec<u8> = c
        .query_row("SELECT token_hash FROM sessions", [], |r| r.get(0))
        .unwrap();
    assert_eq!(digest.len(), 32);
    assert_ne!(digest, user.as_bytes());
    c.execute("UPDATE sessions SET reauthenticated_at=1", [])
        .unwrap();
    c.execute("UPDATE vault_meta SET previous_key_valid_until=1", [])
        .unwrap();
    drop(c);
    let state = AppState::open(&path, mail.clone()).unwrap();
    state.maintenance().await.unwrap();
    let app = router(state);
    assert_eq!(
        req(&app, Method::GET, "/v1/vault/backup", Some(&user), None)
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        req(
            &app,
            Method::POST,
            "/v1/auth/reauth",
            Some(&user),
            Some(json!({"password":PW}))
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (status, backup) = req(&app, Method::GET, "/v1/vault/backup", Some(&user), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(backup["nodes"].as_array().unwrap().len(), 1);
    assert_eq!(backup["meta"]["previous"], Value::Null);
    assert_eq!(backup["meta"]["key_revision"], 3);
    let c = rusqlite::Connection::open(&path).unwrap();
    c.execute("UPDATE sessions SET expires_at=1", []).unwrap();
    assert_eq!(
        req(&app, Method::GET, "/v1/vault/meta", Some(&user), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
}
