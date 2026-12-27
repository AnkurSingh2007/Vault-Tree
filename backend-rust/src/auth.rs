use crate::{ABSOLUTE_SESSION_TTL, AppError, AppState, MailMessage, SESSION_TTL, db};
use argon2::{
    Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier, Version,
    password_hash::SaltString,
};
use axum::{
    Json,
    extract::{FromRequestParts, State},
    http::{StatusCode, header, request::Parts},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

const VERIFY_TTL: i64 = 24 * 60 * 60;
const RESET_TTL: i64 = 15 * 60;
const REAUTH_TTL: i64 = 5 * 60;

pub fn hash_password(value: &str) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
    let salt = SaltString::generate(&mut OsRng);
    let argon = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(65536, 3, 1, Some(32))?,
    );
    Ok(argon.hash_password(value.as_bytes(), &salt)?.to_string())
}

fn check_password(hash: &str, value: &str) -> bool {
    PasswordHash::new(hash).ok().is_some_and(|p| {
        Argon2::default()
            .verify_password(value.as_bytes(), &p)
            .is_ok()
    })
}

async fn hash(state: &AppState, value: Zeroizing<String>) -> Result<String, AppError> {
    let permit = state
        .hash_slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| AppError::unavailable())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        hash_password(&value).map_err(|_| AppError::internal())
    })
    .await
    .map_err(|_| AppError::internal())?
}
async fn check(
    state: &AppState,
    stored: String,
    value: Zeroizing<String>,
) -> Result<bool, AppError> {
    let permit = state
        .hash_slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| AppError::unavailable())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        check_password(&stored, &value)
    })
    .await
    .map_err(|_| AppError::internal())
}

fn normalize_email(value: &str) -> Result<String, AppError> {
    let email = value.trim().to_ascii_lowercase();
    let (local, domain) = email
        .split_once('@')
        .ok_or(AppError::bad("Invalid email address."))?;
    if email.len() > 254
        || local.is_empty()
        || local.len() > 64
        || domain.len() > 253
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
        || domain.contains('@')
        || !domain.contains('.')
        || local
            .chars()
            .any(|c| !(c.is_ascii_alphanumeric() || ".!#$%&'*+-/=?^_`{|}~".contains(c)))
        || domain.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
    {
        return Err(AppError::bad("Invalid email address."));
    }
    Ok(email)
}
fn validate_new_password(value: &str) -> Result<(), AppError> {
    if value.chars().count() < 12 || value.len() > 1024 {
        return Err(AppError::bad(
            "Account password must contain at least 12 characters and at most 1024 bytes.",
        ));
    }
    Ok(())
}
fn valid_login_password(value: &str) -> bool {
    !value.is_empty() && value.len() <= 1024
}
fn make_token() -> (Zeroizing<String>, Vec<u8>) {
    let mut random = [0_u8; 32];
    OsRng.fill_bytes(&mut random);
    let raw = Zeroizing::new(URL_SAFE_NO_PAD.encode(random));
    random.zeroize();
    let digest = Sha256::digest(raw.as_bytes()).to_vec();
    (raw, digest)
}
fn token_hash(value: &str) -> Result<Vec<u8>, AppError> {
    if value.len() != 43 || URL_SAFE_NO_PAD.decode(value).is_err() {
        return Err(AppError::unauthorized());
    }
    Ok(Sha256::digest(value.as_bytes()).to_vec())
}
fn email_limit(state: &AppState, email: &str, group: &str, max: u32) -> Result<(), AppError> {
    let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(email.as_bytes()));
    state.limit(format!("{group}:{hash}"), max, Duration::from_secs(600))
}

#[derive(Clone)]
pub struct Auth {
    pub user_id: String,
    pub token_hash: Vec<u8>,
}
impl Auth {
    pub fn require(&self, conn: &Connection) -> Result<(), AppError> {
        let present=conn.query_row("SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.user_id=?2 AND s.expires_at>?3 AND u.verified_at IS NOT NULL",
            params![self.token_hash,self.user_id,db::now()], |_|Ok(())).optional()?;
        present.ok_or_else(AppError::unauthorized)
    }
    pub fn require_recent(&self, conn: &Connection) -> Result<(), AppError> {
        self.require(conn)?;
        let fresh = conn
            .query_row(
                "SELECT 1 FROM sessions WHERE token_hash=?1 AND reauthenticated_at>?2",
                params![self.token_hash, db::now() - REAUTH_TTL],
                |_| Ok(()),
            )
            .optional()?;
        fresh.ok_or_else(|| AppError::conflict("Recent account-password verification required."))
    }
}
impl FromRequestParts<AppState> for Auth {
    type Rejection = AppError;
    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let mut headers = parts.headers.get_all(header::AUTHORIZATION).iter();
        let value = headers
            .next()
            .ok_or_else(AppError::unauthorized)?
            .to_str()
            .map_err(|_| AppError::unauthorized())?;
        if headers.next().is_some() {
            return Err(AppError::unauthorized());
        }
        let token = value
            .strip_prefix("Bearer ")
            .ok_or_else(AppError::unauthorized)?;
        let hash = token_hash(token)?;
        db::run(state,move|c|{
            let user=c.query_row("SELECT s.user_id FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token_hash=?1 AND s.expires_at>?2 AND u.verified_at IS NOT NULL",params![hash,db::now()],|r|r.get(0)).optional()?.ok_or_else(AppError::unauthorized)?;
            Ok(Auth{user_id:user,token_hash:hash})
        }).await
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    email: String,
    password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Email {
    email: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reset {
    token: String,
    new_password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    current_password: String,
    new_password: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reauth {
    password: String,
}
#[derive(Serialize)]
pub struct Notice {
    message: &'static str,
}
#[derive(Serialize)]
pub struct Account {
    id: String,
    email: String,
    verified: bool,
}
#[derive(Serialize)]
pub struct Session {
    access_token: String,
    token_type: &'static str,
    expires_at: String,
    absolute_expires_at: String,
    user: Account,
}
fn accepted() -> (StatusCode, Json<Notice>) {
    (
        StatusCode::ACCEPTED,
        Json(Notice {
            message: "If eligible, an email will be sent.",
        }),
    )
}
fn account(conn: &Connection, id: &str) -> Result<Account, AppError> {
    conn.query_row(
        "SELECT id,email,verified_at IS NOT NULL FROM users WHERE id=?1",
        [id],
        |r| {
            Ok(Account {
                id: r.get(0)?,
                email: r.get(1)?,
                verified: r.get(2)?,
            })
        },
    )
    .map_err(Into::into)
}
async fn issue_action(
    state: &AppState,
    email: String,
    purpose: &'static str,
) -> Result<(), AppError> {
    let (raw, digest) = make_token();
    let expires = db::now()
        + if purpose == "verify_email" {
            VERIFY_TTL
        } else {
            RESET_TTL
        };
    let destination = email.clone();
    let issued=db::run(state,move|c|{
        let exists=c.query_row("SELECT id,verified_at IS NOT NULL FROM users WHERE email=?1",[email],|r|Ok((r.get::<_,String>(0)?,r.get::<_,bool>(1)?))).optional()?;
        if let Some((id,verified))=exists
            && ((purpose=="verify_email" && !verified)||(purpose=="reset_password" && verified)){
                c.execute("INSERT INTO action_tokens(token_hash,user_id,purpose,expires_at) VALUES(?1,?2,?3,?4) ON CONFLICT(user_id,purpose) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at",params![digest,id,purpose,expires])?;
                return Ok(true);
        }
        Ok(false)
    }).await?;
    if issued {
        let mail = state.mail.clone();
        // Generic response avoids distinguishing existent accounts and transport failures.
        let _ = tokio::task::spawn_blocking(move || {
            mail.deliver(MailMessage {
                purpose,
                recipient: &destination,
                token: &raw,
            })
        })
        .await;
    }
    Ok(())
}

pub async fn register(
    State(state): State<AppState>,
    Json(input): Json<Credentials>,
) -> Result<(StatusCode, Json<Notice>), AppError> {
    let password = Zeroizing::new(input.password);
    let email = normalize_email(&input.email)?;
    validate_new_password(&password)?;
    email_limit(&state, &email, "signup", 3)?;
    let password_hash = hash(&state, password).await?;
    let stored_email = email.clone();
    db::run(&state,move|c|{
        c.execute("INSERT INTO users(id,email,password_hash,created_at) VALUES(?1,?2,?3,?4) ON CONFLICT(email) DO NOTHING",params![Uuid::new_v4().to_string(),stored_email,password_hash,db::now()])?;
        Ok(())
    }).await?;
    issue_action(&state, email, "verify_email").await?;
    Ok(accepted())
}
pub async fn resend(
    State(state): State<AppState>,
    Json(input): Json<Email>,
) -> Result<(StatusCode, Json<Notice>), AppError> {
    let email = normalize_email(&input.email)?;
    email_limit(&state, &email, "resend", 3)?;
    issue_action(&state, email, "verify_email").await?;
    Ok(accepted())
}
pub async fn verify_email(
    State(state): State<AppState>,
    Json(input): Json<Reset>,
) -> Result<StatusCode, AppError> {
    // Require a password chosen by the recipient of the verification token.
    // This prevents an unverified signup from fixing an attacker-chosen login password.
    let password = Zeroizing::new(input.new_password);
    validate_new_password(&password)?;
    let digest = token_hash(&input.token)?;
    let precheck = digest.clone();
    let valid=db::run(&state,move|c|Ok(c.query_row("SELECT 1 FROM action_tokens WHERE token_hash=?1 AND purpose='verify_email' AND expires_at>?2",params![precheck,db::now()],|_|Ok(())).optional()?.is_some())).await?;
    if !valid {
        return Err(AppError::bad("Invalid or expired verification token."));
    }
    let password_hash = hash(&state, password).await?;
    db::run(&state,move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let user: String=tx.query_row("SELECT user_id FROM action_tokens WHERE token_hash=?1 AND purpose='verify_email' AND expires_at>?2",params![digest,db::now()],|r|r.get(0)).optional()?.ok_or(AppError::bad("Invalid or expired verification token."))?;
        let changed=tx.execute("UPDATE users SET verified_at=?1,password_hash=?2 WHERE id=?3 AND verified_at IS NULL",params![db::now(),password_hash,user])?;
        if changed!=1 {return Err(AppError::bad("Invalid or expired verification token."));}
        tx.execute("DELETE FROM action_tokens WHERE token_hash=?1",[digest])?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    }).await
}
pub async fn login(
    State(state): State<AppState>,
    Json(input): Json<Credentials>,
) -> Result<Json<Session>, AppError> {
    let password = Zeroizing::new(input.password);
    let email = normalize_email(&input.email)?;
    if !valid_login_password(&password) {
        return Err(AppError::unauthorized());
    }
    email_limit(&state, &email, "login", 8)?;
    let user = db::run(&state, move |c| {
        Ok(c.query_row(
            "SELECT id,password_hash,verified_at IS NOT NULL FROM users WHERE email=?1",
            [email],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            },
        )
        .optional()?)
    })
    .await?;
    let candidate = user
        .as_ref()
        .map(|u| u.1.clone())
        .unwrap_or_else(|| state.dummy_hash.to_string());
    let correct = check(&state, candidate, password).await?;
    let (id, stored, verified) = user.ok_or_else(AppError::unauthorized)?;
    if !correct || !verified {
        return Err(AppError::unauthorized());
    }
    let (token, digest) = make_token();
    let now = db::now();
    let expires = now + SESSION_TTL;
    let absolute = now + ABSOLUTE_SESSION_TTL;
    let result = db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Password reset between the expensive hash check and transaction invalidates login.
        let still_valid = tx
            .query_row(
                "SELECT 1 FROM users WHERE id=?1 AND password_hash=?2 AND verified_at IS NOT NULL",
                params![id, stored],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !still_valid {
            return Err(AppError::unauthorized());
        }
        tx.execute("DELETE FROM sessions WHERE expires_at<=?1", [now])?;
        let count: i64 = tx.query_row(
            "SELECT count(*) FROM sessions WHERE user_id=?1",
            [&id],
            |r| r.get(0),
        )?;
        if count >= 32 {
            return Err(AppError::conflict(
                "Too many active sessions. Sign out other sessions first.",
            ));
        }
        tx.execute(
            "INSERT INTO sessions VALUES(?1,?2,?3,?4,?5,?3)",
            params![digest, id, now, expires, absolute],
        )?;
        let user = account(&tx, &id)?;
        tx.commit()?;
        Ok(user)
    })
    .await?;
    Ok(Json(Session {
        access_token: token.to_string(),
        token_type: "Bearer",
        expires_at: db::timestamp(expires),
        absolute_expires_at: db::timestamp(absolute),
        user: result,
    }))
}
pub async fn session(State(state): State<AppState>, auth: Auth) -> Result<Json<Account>, AppError> {
    db::run(&state, move |c| {
        auth.require(c)?;
        Ok(Json(account(c, &auth.user_id)?))
    })
    .await
}
pub async fn refresh(State(state): State<AppState>, auth: Auth) -> Result<Json<Session>, AppError> {
    let (token, digest) = make_token();
    let now = db::now();
    let (user, expires, absolute) = db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        let (absolute, reauth): (i64, i64) = tx.query_row(
            "SELECT absolute_expires_at,reauthenticated_at FROM sessions WHERE token_hash=?1",
            [&auth.token_hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let expires = (now + SESSION_TTL).min(absolute);
        if expires <= now {
            return Err(AppError::unauthorized());
        }
        tx.execute(
            "DELETE FROM sessions WHERE token_hash=?1",
            [&auth.token_hash],
        )?;
        tx.execute(
            "INSERT INTO sessions VALUES(?1,?2,?3,?4,?5,?6)",
            params![digest, auth.user_id, now, expires, absolute, reauth],
        )?;
        let user = account(&tx, &auth.user_id)?;
        tx.commit()?;
        Ok((user, expires, absolute))
    })
    .await?;
    Ok(Json(Session {
        access_token: token.to_string(),
        token_type: "Bearer",
        expires_at: db::timestamp(expires),
        absolute_expires_at: db::timestamp(absolute),
        user,
    }))
}
pub async fn logout(State(state): State<AppState>, auth: Auth) -> Result<StatusCode, AppError> {
    db::run(&state, move |c| {
        c.execute(
            "DELETE FROM sessions WHERE token_hash=?1",
            [auth.token_hash],
        )?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}
pub async fn logout_all(State(state): State<AppState>, auth: Auth) -> Result<StatusCode, AppError> {
    db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require_recent(&tx)?;
        tx.execute("DELETE FROM sessions WHERE user_id=?1", [auth.user_id])?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}
pub async fn reset_request(
    State(state): State<AppState>,
    Json(input): Json<Email>,
) -> Result<(StatusCode, Json<Notice>), AppError> {
    let email = normalize_email(&input.email)?;
    email_limit(&state, &email, "reset", 3)?;
    issue_action(&state, email, "reset_password").await?;
    Ok(accepted())
}
pub async fn reset_confirm(
    State(state): State<AppState>,
    Json(input): Json<Reset>,
) -> Result<StatusCode, AppError> {
    let password = Zeroizing::new(input.new_password);
    validate_new_password(&password)?;
    let digest = token_hash(&input.token)?;
    // Reject expired/unknown tokens before expensive work; transaction rechecks single-use semantics.
    let precheck = digest.clone();
    let valid=db::run(&state,move|c|Ok(c.query_row("SELECT 1 FROM action_tokens WHERE token_hash=?1 AND purpose='reset_password' AND expires_at>?2",params![precheck,db::now()],|_|Ok(())).optional()?.is_some())).await?;
    if !valid {
        return Err(AppError::bad("Invalid or expired reset token."));
    }
    let password_hash = hash(&state, password).await?;
    db::run(&state,move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let user:String=tx.query_row("SELECT user_id FROM action_tokens WHERE token_hash=?1 AND purpose='reset_password' AND expires_at>?2",params![digest,db::now()],|r|r.get(0)).optional()?.ok_or(AppError::bad("Invalid or expired reset token."))?;
        tx.execute("UPDATE users SET password_hash=?1 WHERE id=?2",params![password_hash,user])?;
        tx.execute("DELETE FROM sessions WHERE user_id=?1",[&user])?;
        tx.execute("DELETE FROM action_tokens WHERE token_hash=?1",[digest])?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    }).await
}
pub async fn change_password(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Change>,
) -> Result<StatusCode, AppError> {
    let current = Zeroizing::new(input.current_password);
    let new = Zeroizing::new(input.new_password);
    validate_new_password(&new)?;
    if !valid_login_password(&current) {
        return Err(AppError::unauthorized());
    }
    let auth_copy = auth.clone();
    let stored: String = db::run(&state, move |c| {
        auth_copy.require(c)?;
        Ok(c.query_row(
            "SELECT password_hash FROM users WHERE id=?1",
            [auth_copy.user_id],
            |r| r.get(0),
        )?)
    })
    .await?;
    if !check(&state, stored.clone(), current).await? {
        return Err(AppError::unauthorized());
    }
    let password_hash = hash(&state, new).await?;
    db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        let changed = tx.execute(
            "UPDATE users SET password_hash=?1 WHERE id=?2 AND password_hash=?3",
            params![password_hash, auth.user_id, stored],
        )?;
        if changed != 1 {
            return Err(AppError::conflict("Account settings changed. Retry."));
        }
        tx.execute("DELETE FROM sessions WHERE user_id=?1", [&auth.user_id])?;
        tx.execute(
            "DELETE FROM action_tokens WHERE user_id=?1 AND purpose='reset_password'",
            [&auth.user_id],
        )?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}

pub async fn reauthenticate(
    State(state): State<AppState>,
    auth: Auth,
    Json(input): Json<Reauth>,
) -> Result<StatusCode, AppError> {
    let password = Zeroizing::new(input.password);
    if !valid_login_password(&password) {
        return Err(AppError::unauthorized());
    }
    state.limit(
        format!("reauth:{}", auth.user_id),
        8,
        Duration::from_secs(600),
    )?;
    let copy = auth.clone();
    let stored: String = db::run(&state, move |c| {
        copy.require(c)?;
        Ok(c.query_row(
            "SELECT password_hash FROM users WHERE id=?1",
            [copy.user_id],
            |r| r.get(0),
        )?)
    })
    .await?;
    if !check(&state, stored.clone(), password).await? {
        return Err(AppError::unauthorized());
    }
    db::run(&state, move |c| {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        auth.require(&tx)?;
        let valid = tx
            .query_row(
                "SELECT 1 FROM users WHERE id=?1 AND password_hash=?2",
                params![auth.user_id, stored],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !valid {
            return Err(AppError::unauthorized());
        }
        tx.execute(
            "UPDATE sessions SET reauthenticated_at=?1 WHERE token_hash=?2",
            params![db::now(), auth.token_hash],
        )?;
        tx.commit()?;
        Ok(StatusCode::NO_CONTENT)
    })
    .await
}
