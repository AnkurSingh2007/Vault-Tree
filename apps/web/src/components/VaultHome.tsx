import { useTreeStore } from "../store/tree";
import { TemplatesMenu } from "./TemplatesMenu";
import { VaultMark } from "./VaultMark";

export function VaultHome({ onCreate, busy, error, saveState, onRetrySave }: { onCreate: () => void; busy: boolean; error: string; saveState: "saved" | "saving" | "error"; onRetrySave: () => void }) {
  const { rows, payloads, recentIds, loadState, setSelected } = useTreeStore();
  const available = rows.filter(row => payloads.has(row.id));
  const favorite = available.filter(row => payloads.get(row.id)?.favorite);
  const recents = [...available].sort((a,b) => b.updated_at.localeCompare(a.updated_at)).slice(0,6);
  const failed = rows.length - available.length;
  const stats = [
    { label:"Encrypted pages", value:available.length, icon:"▤", copy:"Available in this vault" },
    { label:"Favorites", value:favorite.length, icon:"☆", copy:"Pinned for quick access" },
    { label:"Recently opened", value:recentIds.length, icon:"◷", copy:"During this unlock session" },
  ];
  return <section className="vault-home" aria-label="Vault overview">
    <div className="vault-home-hero">
      <div><span className="vault-kicker">PRIVATE LEDGER / INDEX</span><h1>Welcome to your vault.</h1>
      <p>A personal archive for important details, confidential notes and developer credentials.</p>
      <div className="vault-home-actions"><button type="button" className="settings-primary" disabled={busy || loadState !== "ready"} onClick={onCreate}>{busy ? "Creating…" : "＋ New page"}</button><TemplatesMenu /></div>
      </div>
      <div className="vault-home-emblem"><VaultMark /><span>UNLOCKED<br/><small>LOCAL DECRYPTION</small></span></div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {saveState === "error" && <div className="vault-home-state" role="alert">Some page changes are not saved. <button type="button" className="settings-secondary" onClick={onRetrySave}>Retry save</button></div>}
    {saveState === "saving" && <p role="status" className="vault-home-state">Encrypting and saving pending page changes…</p>}
    {loadState === "loading" ? <p role="status" className="vault-home-state">Loading and decrypting your pages…</p> :
      loadState === "error" ? <p role="alert" className="vault-home-state">Unable to load your vault. Retry from the sidebar. No records have been changed.</p> :
      <>
        {failed > 0 && <p className="warning" role="alert">{failed} encrypted page{failed !== 1 ? "s" : ""} could not be decrypted. The original records are unchanged.</p>}
        <div className="vault-stat-grid">{stats.map(stat => <article className="vault-stat" key={stat.label}><span className="vault-stat-symbol" aria-hidden="true">{stat.icon}</span><span>{stat.label}</span><strong>{stat.value}</strong><small>{stat.copy}</small></article>)}</div>
        <div className="vault-home-lower">
          <section className="vault-overview-card"><div className="vault-card-heading"><div><span className="vault-kicker">CONTENTS</span><h2>Recently updated</h2></div><span>{recents.length} {recents.length === 1 ? "page" : "pages"}</span></div>
            {recents.length === 0 ? <div className="vault-empty-list"><span aria-hidden="true">▤</span><h3>Your first page starts here</h3><p>Create a blank page or use a template.</p></div> :
              <ul className="vault-recent-list">{recents.map(row => <li key={row.id}><button type="button" onClick={() => setSelected(row.id)}><span className="vault-page-glyph" aria-hidden="true">{payloads.get(row.id)?.icon || "▤"}</span><span><strong>{payloads.get(row.id)?.title || "Untitled"}</strong><small>{new Date(row.updated_at).toLocaleDateString()}</small></span><span aria-hidden="true">›</span></button></li>)}</ul>}
          </section>
          <section className="vault-overview-card vault-security-card"><VaultMark className="vault-brand-mark"/><span className="vault-kicker">PRIVACY / 01</span><h2>Your vault is unlocked.</h2><p>Page contents are encrypted before syncing. Lock the vault whenever you step away.</p><div className="vault-security-list"><span>✓ Separate master passphrase</span><span>✓ AES-256-GCM page encryption</span><span>✓ Recovery options in Settings</span></div><small>Account and page hierarchy metadata are visible to the server.</small></section>
        </div>
      </>}
  </section>;
}
