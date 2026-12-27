# Vault Tree

Vault Tree is a static React + Vite credential and project manager. Supabase provides authentication and opaque encrypted blob storage only. The server never receives page titles, blocks, tags, secrets, or ordering.

## Monorepo layout

```text
apps/web/                 React application
packages/crypto/          Framework-free Web Crypto and Zod implementation
supabase/migrations/      Postgres schema, RLS, and updated_at trigger
```

## Setup

1. Create a Supabase project and run the SQL migrations in `supabase/migrations/` in filename order.
2. Copy `.env.example` to `apps/web/.env.local` and set:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. In Supabase **Authentication → URL Configuration**, add your deployed app URL to the allowed redirect URLs. This is required for password-reset links.
4. Install and run:

```bash
corepack pnpm install
corepack pnpm --filter @vault-tree/web dev
```

Build static output with:

```bash
corepack pnpm build
```

Deploy `apps/web/dist` to Cloudflare Pages, Netlify, or GitHub Pages. Set the two Vite variables in the deployment environment.

### GitHub Actions / GitHub Pages

The workflow at `.github/workflows/deploy.yml` runs tests and a production build on pull requests, then deploys pushes to `main` and manually dispatched runs to GitHub Pages.

1. In repository **Settings → Secrets and variables → Actions**, add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
2. In **Settings → Pages**, set the build and deployment source to **GitHub Actions**.

The workflow requires these secrets for deploys and never prints their values. The anon key is intended for browser use and must be protected by the configured RLS policies. **Never add a Supabase service-role key** to the frontend or GitHub Actions secrets for this app.

GitHub Pages does not apply the `public/_headers` file, so deployments there do not receive the custom CSP and security response headers. Use Cloudflare Pages or Netlify if enforcing those headers is a deployment requirement.

## Security model

The Supabase login password authenticates you. A separate secret key derives a KEK with Argon2id, wraps a random AES-256-GCM DEK, and is never sent to Supabase. The DEK is held only in memory after unlock. The master passphrase is not persisted in browser storage. Locking, reloading or signing out requires a fresh unlock, or an explicitly configured device/recovery method.

Every page payload is encrypted as JSON with AES-256-GCM using a fresh 12-byte IV. The row ID and envelope version are bound as additional authenticated data.

### Continuous page documents

Page bodies are TipTap/ProseMirror JSON stored in the encrypted payload's `content` field. Payload schema version 2 migrates existing version-1 `blocks[]` into document nodes during local decryption and retains the original `blocks` array for compatibility. Editor changes are encrypted and autosaved after an 800 ms debounce; the document and its per-page undo history stay in the browser.

The editor uses pinned TipTap 2.27.3 packages. Pasted HTML is stripped of executable content, event handlers, inline styles, and images; the response CSP also disallows remote images and inline scripts. TipTap works with the existing external stylesheet, so the CSP does not allow `unsafe-inline` styles or scripts. Search omits secret-marked text and secret field values unless "Include secret text in search" is enabled. The framework-independent crypto package exports helpers to extract document text, fields, and environment blocks without a DOM.

### Installable app and device unlock

The web app includes a PWA manifest and service worker. It caches only the static application shell, icons, manifest, and hashed assets; vault pages and API responses are never placed in the service-worker cache, so offline mode does not provide access to unsynced or uncached vault data.

On supported browsers, Security settings can opt into device unlock using the WebAuthn PRF extension and a platform authenticator. The authenticator performs device verification (biometric when available, or device PIN); Vault Tree never receives biometric data. A locally stored ciphertext wraps the data key, and neither it nor the credential is uploaded. This is browser/device-specific and the vault secret key or recovery code remains the required fallback.

### Forgotten passphrase

The account's login password can be reset by email; resetting it does not recover or change the separate vault secret key. A separately generated recovery code can unlock the same vault if it was saved offline. Losing both the passphrase and recovery code makes the data unrecoverable.

### Settings → Security → Keys

The security settings let an unlocked user change the vault passphrase, upgrade Argon2id parameters, create or replace an offline recovery code, and explicitly revert a passphrase/KDF change for seven days. Each operation requires a freshly downloaded encrypted full-vault backup, re-authentication, local DEK verification, and a single optimistic-concurrency-protected `vault_meta` update. Changing the passphrase re-wraps the existing DEK; page ciphertext is unchanged. The prior wrapper is removed by the hourly `pg_cron` job after its rollback window expires.

Recovery codes contain 128 bits of random entropy. They are shown only during setup/regeneration; save them offline. The recovery wrapper is stored encrypted in Supabase alongside the passphrase wrapper, and recovery-code replacement invalidates the previous code. Security events are encrypted with the DEK in this browser's local storage only.

This implementation supports the existing single vault per account. Separate Main/High-security vaults, device-specific keys, and DEK rotation (for suspected DEK exposure) are not implemented. A passphrase change does not revoke already unlocked sessions; those sessions can continue until they lock, and must use the new passphrase at their next unlock.

### Server-visible metadata

Supabase can observe row IDs, user IDs, `parent_id`, node count, ciphertext sizes, timestamps, ciphertext, IVs, and vault metadata presence. Tree shape, node count, and update times are therefore visible. Page and template plaintext, names, titles, tags, notes, values, and ordering are protected.

### Appearance preferences

The appearance panel provides Editorial, Light, Ocean, Dark, Midnight, and Graphite presets, editable accent/page/surface/text/border color tokens, 90–130% whole-page zoom, compact/comfortable/spacious density, typeface selection, and a high-contrast mode. Light-theme text and muted labels use darker defaults for readability. These preferences are stored locally in the browser and are not uploaded to Supabase.

## Development phases

- `packages/crypto` is framework-free and may be reused by the future CLI.
- Future CLI paths resolve by decrypting titles and walking `parent_id`.
- Plugins and Docker support are roadmap items.

## Import/export

Encrypted page exports use the Vault Tree envelope and retain the existing row format. Plaintext export requires re-entering the secret key and a confirmation warning.

## Tables and linked detail pages

Table columns can be configured as text, email, platform, secret, or page relation. Platform cells start with common services (GitHub, Supabase, AWS, and Vercel); their option list can be customized. A page-relation column can point to an existing page or create a child detail page from the row's platform and email. Creation is explicit to avoid making empty pages while a row is being filled. The new page starts with service URL/account fields where available, and secret values remain masked by default. Page references and table values are part of the encrypted page payload.

## Independent native backend (future migration)
The [Rust backend](backend-rust/README.md) implements versioned account and vault APIs, ownership, revisions, recovery wrappers, encrypted page storage and atomic backup/restore with a durable local database. The current web app remains on Supabase. See the [OpenAPI contract](backend-rust/docs/openapi.json) and [migration plan](backend-rust/docs/MIGRATION.md). No production cutover is implied: real mail, PostgreSQL adapter, frontend integration, secure hosting, isolated staging tests and independent security audit remain requirements.

Full backup recovery in Settings authenticates encrypted pages on the device and can restore copies in a new encrypted folder without replacing current data. The new quality workflow tests the frontend and Rust service using synthetic data and never deploys.
