use crate::{AppError, AppState};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OpenFlags};
use std::{path::Path, time::Duration};

pub fn now() -> i64 {
    Utc::now().timestamp()
}
pub fn timestamp(value: i64) -> String {
    DateTime::<Utc>::from_timestamp(value, 0)
        .map(|d| d.to_rfc3339())
        .unwrap_or_default()
}
pub fn open(path: &Path) -> anyhow_result::Result<Connection> {
    // Restrict new database files before SQLite opens them.
    #[cfg(unix)]
    if path != Path::new(":memory:") {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        if !path.exists() {
            std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(path)?;
        }
        let actual = std::fs::symlink_metadata(path)?;
        if !actual.is_file() || actual.permissions().mode() & 0o077 != 0 {
            return Err("Database must not be group/world accessible (chmod 600).".into());
        }
    }
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_FULL_MUTEX,
    )?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "foreign_keys", true)?;
    db.pragma_update(None, "journal_mode", "WAL")?;
    db.pragma_update(None, "secure_delete", true)?;
    db.pragma_update(None, "synchronous", "FULL")?;
    let version: i64 = db.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version == 0 {
        db.execute_batch(include_str!("../migrations/001_initial.sql"))?;
    } else if version != 1 {
        return Err("Unsupported database schema version.".into());
    }
    Ok(db)
}

pub async fn run<T: Send + 'static>(
    state: &AppState,
    f: impl FnOnce(&mut Connection) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        let mut conn = db.lock().map_err(|_| AppError::internal())?;
        f(&mut conn)
    })
    .await
    .map_err(|_| AppError::internal())?
}

pub fn purge(conn: &Connection, now: i64) -> Result<(), AppError> {
    conn.execute("DELETE FROM sessions WHERE expires_at <= ?1", [now])?;
    conn.execute("DELETE FROM action_tokens WHERE expires_at <= ?1", [now])?;
    conn.execute("UPDATE vault_meta SET previous_wrapper=NULL,previous_key_valid_until=NULL,key_revision=key_revision+1 WHERE previous_key_valid_until <= ?1", [now])?;
    Ok(())
}

mod anyhow_result {
    pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
}
