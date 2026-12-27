# Vault Tree native Rust backend

An **independent, local-first reference backend** for eventual Supabase replacement. This directory does not modify or replace the current React/Supabase client or its hosted database. The implemented transport is Rust/Axum HTTP v1 with durable SQLite. All business authorization, hierarchy rules, quotas, revision checks, account lifecycle and backup/restore transactions live on the API server.

**Security boundary:** a vault master passphrase, key derivation, raw DEK, encryption, decryption and readable page content must stay on the client. Only the *separate account login password* goes to account authentication; it is hashed using Argon2id and never logged or stored in plaintext. This server does not accept plaintext page content or a master passphrase. It validates the supported encrypted envelope, KDF policy, owner, page IDs, storage limits and revisions. It cannot authenticate a claimed vault passphrase or prove two wrappers contain the same DEK without violating that boundary. The client must perform the verifier and decryption self-check before wrapper rotation, recovery, rollback and restore.

## Current scope

- Account registration, recipient-chosen password at single-use email verification, generic verification resend and password-reset response, login, authenticated session lookup, password reauthentication, token rotation, single/all-session logout, single-use reset and password change (both revoke account sessions). The account password and vault master passphrase are independent. Changing/resetting account credentials cannot decrypt or reset the encrypted vault.
- Opaque random 256-bit session tokens stored only as SHA-256 digests. One-hour rolling lifetime, 24-hour absolute maximum, 32 active sessions/account. Fresh login or password reauthentication (5 minutes) is required for key metadata changes, encrypted backup/restore and subtree deletion or revocation of all account sessions. Password KDF uses Argon2id with 64 MiB, three iterations, a unique salt; concurrent expensive KDF operations are bounded.
- Vault initialization, scoped metadata retrieval, versioned key rotation, independent recovery wrapper set/remove, seven-day rollback with server-owned deadline, revision CAS and periodic logical expiry purge. Active wrapper, previous wrapper and their salts/IVs are never accepted as plaintext keys.
- Encrypted page create/read/list/update/move/delete, owner derived from token, cross-owner parent rejection, CAS, no parent cycles, maximum depth, pagination, bounded ciphertext and cumulative quota, stable AAD page UUID and vault-wide page-IV history to reject reuse even on another row or after deletion. A subtree deletion additionally needs its explicit current descendant count.
- Consistent encrypted snapshot, transactional restore to an empty vault (including active/recovery wrapped keys) or import of client-reencrypted copies into an existing vault using key-revision CAS. Collisions and invalid hierarchy fail the entire operation. No overwrite or delete restore mode.
- Durable single-instance database with foreign keys, WAL, private permissions on Unix, parameterized SQL, server-owned timestamps, no secret/body logs, bounded requests, access-token expiry, password verification throttles and default deny cross-origin. No public database or access to other accounts.

## Start locally (synthetic data only)

Rust stable (verified with Rust/Cargo 1.101.0), Node.js 22+ for the cross-language smoke test. Lockfile checked in. Build/run from this folder:

```sh
cargo build --locked
mkdir -m 700 /tmp/vault-native-qa
mkdir -m 700 /tmp/vault-native-qa/mail
VAULT_MAIL_MODE=local \
VAULT_DB=/tmp/vault-native-qa/vault.sqlite \
VAULT_LOCAL_MAIL_DIR=/tmp/vault-native-qa/mail \
VAULT_BIND=127.0.0.1:8787 \
cargo run --locked
```

On Windows, use an account-private directory and equivalent environment variables. The binary refuses non-loopback listening in this mode and refuses startup without explicit local mail mode. This is **not** a deployed email service. In local testing, the recipient, purpose and disposable confirmation/reset token are written to unique private JSON files in the mail directory; never upload that directory or print its tokens. Delete used/expired messages and the isolated test directory when testing ends.

```sh
curl --fail http://127.0.0.1:8787/health
cargo test --locked
# Requires the existing packages/crypto workspace package to have been built
# from the repository root (pnpm --filter @vault-tree/crypto build).
cargo build --locked
node tests/live-smoke.mjs
```

The live script starts a new Rust server on an ephemeral loopback port, exercises the existing browser crypto library through HTTP, and deletes only its own generated test directory. No Supabase or production credentials are required.

## API contract

All except health and specified account-entry routes require `Authorization: Bearer <opaque session token>`. Send JSON bodies with `Content-Type: application/json`. Do not put bearer tokens in URLs, logs, filenames or persistent browser storage. Native frontend should prefer an in-memory token; before public deployment evaluate secure same-site HTTP-only cookies/BFF or an audited token-storage policy. This API currently has no CORS grant and is intended for same-origin reverse proxying after production gates are met.

See [OpenAPI JSON](docs/openapi.json) for parameters, request schemas and response models.

| Method | Route | Purpose |
|---|---|---|
| GET | /health | SQLite readiness |
| POST | /v1/auth/register | Request account verification; generic 202 |
| POST | /v1/auth/resend-verification | Replace previous verification token; generic 202 |
| POST | /v1/auth/verify-email | Consume verification token and choose recipient's account password (not master key) |
| POST | /v1/auth/login | Return opaque access token + expirations + account |
| GET | /v1/auth/session | Current verified account |
| POST | /v1/auth/reauth | Verify current account password for sensitive operations |
| POST | /v1/auth/refresh | Atomically rotate token without extending absolute lifetime |
| POST | /v1/auth/logout | Revoke current session |
| POST | /v1/auth/logout-all | Revoke all account sessions (recent password verification) |
| POST | /v1/auth/password/reset/request | Generic reset request |
| POST | /v1/auth/password/reset/confirm | Consume reset token, set account password, revoke sessions |
| POST | /v1/auth/password/change | Confirm current password, set new one, revoke sessions |
| GET | /v1/vault/meta | Encrypted wrappers/revision (404 if no vault) |
| POST | /v1/vault/meta | Create initial encrypted wrapper (recent account auth) |
| POST | /v1/vault/meta/rotate | CAS rotation with server-owned rollback deadline |
| PUT | /v1/vault/meta/recovery | CAS set/remove independently wrapped recovery |
| POST | /v1/vault/meta/rollback | CAS restore unexpired previous wrapper |
| GET | /v1/vault/nodes?limit=100&after=<uuid> | Stable ID cursor, up to 100 nodes/2 MiB ciphertext |
| POST | /v1/vault/nodes | Client-created UUID + encrypted payload |
| GET | /v1/vault/nodes/{id} | Read scoped encrypted row |
| PUT | /v1/vault/nodes/{id} | Update ciphertext/IV with expected revision |
| PATCH | /v1/vault/nodes/{id}/parent | Move using expected revision, hierarchy checks |
| DELETE | /v1/vault/nodes/{id}?expected_revision=1&expected_descendants=0 | CAS delete, recent password verification + descendant count for non-leaf |
| GET | /v1/vault/backup | Consistent encrypted snapshot, recent account auth |
| POST | /v1/vault/restore | Atomic initial restore or non-overwriting append of encrypted copies |

JSON uses `error` for service-defined errors, while Axum's request-parse rejections may be plain text. Invalid input: 400/422, unauthenticated: 401, inaccessible/missing row: 404 (no cross-tenant existence disclosure), stale/conflicting state: 409, too large: 413, wrong media type: 415, rate limited: 429 and temporary error: 503. A 409 is never permission to overwrite; reload and ask/merge locally. On an uncertain network outcome re-fetch before retrying. Do not blindly replay mutating requests.

Limits: 5,000 pages/account; 512 KiB decoded page ciphertext; 16 MiB cumulative *base64 ciphertext* per vault; page tree depth 64 including its root; 20 MiB request body; 16 concurrent requests/service, two concurrent password KDFs; one million distinct page IVs/vault. These conservative local-pilot limits are intentional and not claimed benchmarks. API rate limits are in-memory per direct socket peer, with account/email-specific auth limits; do not trust forwarded headers from clients. Reverse proxies and scaled installations require proper external rate limiting. Backups contain visible IDs, parent links, timestamps, ciphertext sizes and opaque wrappers; treat backups as sensitive despite encryption.

## Migration and release gates

See [migration plan](docs/MIGRATION.md). This backend deliberately does **not** claim PostgreSQL parity, hosted deployment, real email delivery, enterprise HA, an integrated native frontend, or independent security review. The next stages are production DB adapter, real mail transport and externally rate-limited TLS deployment, adapter to existing React auth/metadata/storage interfaces, local plus isolated hosted end-to-end verification and controlled migration. No live vault should be used to test migration or a backend cutover.
