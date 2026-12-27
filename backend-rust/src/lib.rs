mod auth;
mod db;
mod vault;

use axum::{
    Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
use rusqlite::Connection;
use serde::Serialize;
use std::{
    collections::HashMap,
    net::SocketAddr,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;

const MAX_BODY: usize = 20 * 1024 * 1024;
pub const MAX_PAGES: usize = 5000;
pub const MAX_TOTAL_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_PAGE_BYTES: usize = 512 * 1024;
pub const MAX_DEPTH: usize = 64;
pub const SESSION_TTL: i64 = 60 * 60;
pub const ABSOLUTE_SESSION_TTL: i64 = 24 * 60 * 60;

#[derive(Clone)]
pub struct AppState {
    db: Arc<Mutex<Connection>>,
    mail: Arc<dyn Mailer>,
    hash_slots: Arc<Semaphore>,
    request_slots: Arc<Semaphore>,
    dummy_hash: Arc<str>,
    rate: Arc<Mutex<HashMap<String, (Instant, u32)>>>,
}

#[derive(Serialize)]
pub struct MailMessage<'a> {
    pub purpose: &'a str,
    pub recipient: &'a str,
    pub token: &'a str,
}
#[derive(Debug)]
pub struct MailError;
pub trait Mailer: Send + Sync {
    /// Must deliver only to the registered destination. The token must never enter application logs.
    fn deliver(&self, message: MailMessage<'_>) -> Result<(), MailError>;
}

impl AppState {
    pub fn open(
        path: &Path,
        mail: Arc<dyn Mailer>,
    ) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let db = db::open(path)?;
        let dummy_hash =
            auth::hash_password("random dummy input for constant-cost unknown account checks")?;
        Ok(Self {
            db: Arc::new(Mutex::new(db)),
            mail,
            hash_slots: Arc::new(Semaphore::new(2)),
            request_slots: Arc::new(Semaphore::new(16)),
            dummy_hash: dummy_hash.into(),
            rate: Arc::new(Mutex::new(HashMap::new())),
        })
    }
    fn limit(&self, key: String, max: u32, window: Duration) -> Result<(), AppError> {
        let mut rate = self.rate.lock().map_err(|_| AppError::internal())?;
        let now = Instant::now();
        // Fixed window map is explicitly bounded; fail closed under a flood.
        if rate.len() >= 10_000 && !rate.contains_key(&key) {
            rate.retain(|_, (start, _)| now.duration_since(*start) < Duration::from_secs(600));
            if rate.len() >= 10_000 {
                return Err(AppError::limited());
            }
        }
        let entry = rate.entry(key).or_insert((now, 0));
        if now.duration_since(entry.0) >= window {
            *entry = (now, 0);
        }
        if entry.1 >= max {
            return Err(AppError::limited());
        }
        entry.1 += 1;
        Ok(())
    }

    /// For single-instance maintenance; purges expired server-held rollback wrappers and tokens.
    pub async fn maintenance(&self) -> Result<(), AppError> {
        db::run(self, |c| db::purge(c, db::now())).await
    }
}

#[derive(Debug)]
pub struct AppError {
    status: StatusCode,
    message: &'static str,
}
impl AppError {
    fn new(status: StatusCode, message: &'static str) -> Self {
        Self { status, message }
    }
    fn bad(message: &'static str) -> Self {
        Self::new(StatusCode::BAD_REQUEST, message)
    }
    fn unauthorized() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "Authentication required or credentials invalid.",
        )
    }
    fn not_found() -> Self {
        Self::new(StatusCode::NOT_FOUND, "Record not found.")
    }
    fn conflict(message: &'static str) -> Self {
        Self::new(StatusCode::CONFLICT, message)
    }
    fn internal() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Request could not be completed.",
        )
    }
    fn limited() -> Self {
        Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many requests. Retry later.",
        )
    }
    fn unavailable() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service temporarily unavailable.",
        )
    }
}
impl From<rusqlite::Error> for AppError {
    fn from(value: rusqlite::Error) -> Self {
        // Do not expose SQL, email addresses, encrypted input or database paths in HTTP responses.
        match &value {
            rusqlite::Error::QueryReturnedNoRows => Self::not_found(),
            rusqlite::Error::SqliteFailure(e, _)
                if e.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                Self::conflict("Record conflicts with an existing record or relationship.")
            }
            rusqlite::Error::SqliteFailure(e, _)
                if matches!(
                    e.code,
                    rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
                ) =>
            {
                Self::unavailable()
            }
            _ => Self::internal(),
        }
    }
}
impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let mut response =
            (self.status, Json(serde_json::json!({"error":self.message}))).into_response();
        if self.status == StatusCode::TOO_MANY_REQUESTS {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
        }
        response
    }
}

async fn common(State(state): State<AppState>, request: Request, next: Next) -> Response {
    // No proxy headers trusted. Reverse proxies must rate-limit externally.
    let ip = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|v| v.0.ip().to_string())
        .unwrap_or_else(|| "local-test".into());
    let is_auth = request.uri().path().starts_with("/v1/auth/");
    let rule = if is_auth { ("auth", 30) } else { ("api", 180) };
    let mut response =
        match state.limit(format!("{ip}:{}", rule.0), rule.1, Duration::from_secs(60)) {
            Ok(()) => match state.request_slots.clone().try_acquire_owned() {
                Ok(_permit) => next.run(request).await,
                Err(_) => AppError::unavailable().into_response(),
            },
            Err(e) => e.into_response(),
        };
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'; base-uri 'none'"),
    );
    response
}

async fn health(State(state): State<AppState>) -> Result<Json<serde_json::Value>, AppError> {
    db::run(&state, |c| {
        c.query_row("SELECT 1", [], |_| Ok(()))?;
        Ok(())
    })
    .await?;
    Ok(Json(serde_json::json!({"status":"ok","api_version":1})))
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/v1/auth/register", post(auth::register))
        .route("/v1/auth/resend-verification", post(auth::resend))
        .route("/v1/auth/verify-email", post(auth::verify_email))
        .route("/v1/auth/login", post(auth::login))
        .route("/v1/auth/session", get(auth::session))
        .route("/v1/auth/reauth", post(auth::reauthenticate))
        .route("/v1/auth/refresh", post(auth::refresh))
        .route("/v1/auth/logout", post(auth::logout))
        .route("/v1/auth/logout-all", post(auth::logout_all))
        .route("/v1/auth/password/reset/request", post(auth::reset_request))
        .route("/v1/auth/password/reset/confirm", post(auth::reset_confirm))
        .route("/v1/auth/password/change", post(auth::change_password))
        .route(
            "/v1/vault/meta",
            get(vault::get_meta).post(vault::create_meta),
        )
        .route("/v1/vault/meta/rotate", post(vault::rotate))
        .route("/v1/vault/meta/recovery", put(vault::set_recovery))
        .route("/v1/vault/meta/rollback", post(vault::rollback))
        .route(
            "/v1/vault/nodes",
            get(vault::list_nodes).post(vault::create_node),
        )
        .route(
            "/v1/vault/nodes/{id}",
            get(vault::get_node)
                .put(vault::update_node)
                .delete(vault::delete_node),
        )
        .route("/v1/vault/nodes/{id}/parent", patch(vault::move_node))
        .route("/v1/vault/backup", get(vault::backup))
        .route("/v1/vault/restore", post(vault::restore))
        .layer(DefaultBodyLimit::max(MAX_BODY))
        .layer(middleware::from_fn_with_state(state.clone(), common))
        .with_state(state)
}
