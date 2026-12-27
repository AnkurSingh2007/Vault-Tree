BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    verified_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
    token_hash BLOB PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    absolute_expires_at INTEGER NOT NULL,
    reauthenticated_at INTEGER NOT NULL,
    CHECK(expires_at <= absolute_expires_at)
) STRICT;
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS action_tokens (
    token_hash BLOB PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK(purpose IN ('verify_email','reset_password')),
    expires_at INTEGER NOT NULL,
    UNIQUE(user_id, purpose)
) STRICT;
CREATE INDEX IF NOT EXISTS actions_expiry ON action_tokens(expires_at);
CREATE TABLE IF NOT EXISTS vault_meta (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    key_revision INTEGER NOT NULL CHECK(key_revision > 0),
    active_wrapper TEXT NOT NULL CHECK(json_valid(active_wrapper)),
    recovery_wrapper TEXT CHECK(recovery_wrapper IS NULL OR json_valid(recovery_wrapper)),
    previous_wrapper TEXT CHECK(previous_wrapper IS NULL OR json_valid(previous_wrapper)),
    previous_key_valid_until INTEGER,
    CHECK((previous_wrapper IS NULL) = (previous_key_valid_until IS NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS nodes (
    user_id TEXT NOT NULL REFERENCES vault_meta(user_id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    parent_id TEXT,
    ciphertext TEXT NOT NULL,
    iv TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version = 1),
    revision INTEGER NOT NULL CHECK(revision > 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, id),
    FOREIGN KEY(user_id, parent_id) REFERENCES nodes(user_id, id) ON DELETE CASCADE,
    CHECK(parent_id IS NULL OR parent_id <> id)
) STRICT;
CREATE INDEX IF NOT EXISTS nodes_owner_parent ON nodes(user_id,parent_id,id);
CREATE INDEX IF NOT EXISTS nodes_owner_updated ON nodes(user_id, updated_at,id);
-- Track IVs across all pages of an account for the vault DEK, including deleted pages.
CREATE TABLE IF NOT EXISTS node_nonces (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    iv TEXT NOT NULL,
    PRIMARY KEY(user_id,iv),
    FOREIGN KEY(user_id) REFERENCES vault_meta(user_id) ON DELETE CASCADE
) STRICT;
PRAGMA user_version=1;
COMMIT;
