use std::{
    env,
    fs::OpenOptions,
    io::Write,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use uuid::Uuid;
use vault_tree_native::{AppState, MailError, MailMessage, Mailer, router};

/// Deliberately local-only delivery adapter. Never prints verification/reset tokens.
struct LocalMail(PathBuf);
impl Mailer for LocalMail {
    fn deliver(&self, message: MailMessage<'_>) -> Result<(), MailError> {
        let path = self.0.join(format!("{}.json", Uuid::new_v4()));
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&path).map_err(|_| MailError)?;
        let result = (|| {
            serde_json::to_writer(&mut file, &message).map_err(|_| MailError)?;
            file.write_all(b"\n").map_err(|_| MailError)?;
            file.sync_all().map_err(|_| MailError)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(path);
        }
        result
    }
}
fn private_dir(path: &Path) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        if !path.exists() {
            std::fs::DirBuilder::new()
                .mode(0o700)
                .recursive(false)
                .create(path)?;
        }
        let meta = std::fs::symlink_metadata(path)?;
        if !meta.is_dir() || meta.permissions().mode() & 0o077 != 0 {
            return Err("Mail and database directories must be private (chmod 700).".into());
        }
    }
    #[cfg(not(unix))]
    {
        if !path.exists() {
            std::fs::create_dir(path)?;
        }
    }
    Ok(())
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    if env::var("VAULT_MAIL_MODE").as_deref() != Ok("local") {
        return Err("Only the explicit local mail adapter is wired; set VAULT_MAIL_MODE=local for isolated synthetic testing. Production mail transport is not configured.".into());
    }
    let addr: SocketAddr = env::var("VAULT_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8787".into())
        .parse()?;
    if !addr.ip().is_loopback() {
        return Err("Local testing mode is restricted to a loopback address.".into());
    }
    let db = PathBuf::from(env::var("VAULT_DB")?);
    if !db.is_absolute() {
        return Err("VAULT_DB must be an absolute path in a private directory.".into());
    }
    let parent = db.parent().ok_or("Invalid database path")?;
    private_dir(parent)?;
    let mail = PathBuf::from(env::var("VAULT_LOCAL_MAIL_DIR")?);
    if !mail.is_absolute() {
        return Err("VAULT_LOCAL_MAIL_DIR must be an absolute path.".into());
    }
    private_dir(&mail)?;
    let state = AppState::open(&db, Arc::new(LocalMail(mail)))?;
    // Purge expired rollback wrappers and invalid sessions periodically even if no user connects.
    let task_state = state.clone();
    tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(60));
        loop {
            timer.tick().await;
            if task_state.maintenance().await.is_err() {
                eprintln!("Vault maintenance failed; manual attention needed.");
            }
        }
    });
    let listener = tokio::net::TcpListener::bind(addr).await?;
    eprintln!(
        "Vault Tree native local-only API listening on {}",
        listener.local_addr()?
    );
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}
