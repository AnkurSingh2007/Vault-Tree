import { useState, type FormEvent } from "react";
import { BACKUP_MAX_BYTES, prepareBackupRestore, type PreparedBackupRestore } from "@vault-tree/crypto";
import { supabase } from "../lib/supabase";
import { decryptSkeleton, type NodeRow } from "../lib/nodes";
import { useTreeStore } from "../store/tree";
import { useVaultStore } from "../store/vault";

/** Import copies only: no original records or account key configuration are overwritten. */
export function BackupRestore() {
  const vault = useVaultStore();
  const [file, setFile] = useState<File | null>(null);
  const [method, setMethod] = useState<"passphrase"|"recovery">("passphrase");
  const [credential, setCredential] = useState("");
  const [prepared, setPrepared] = useState<PreparedBackupRestore | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const [uncertain, setUncertain] = useState(false);

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (busy || !file || !vault.userId || !vault.dek) return;
    const key = vault.dek, owner = vault.userId;
    const active = () => useVaultStore.getState().dek === key && useVaultStore.getState().userId === owner;
    setPrepared(null); setFailure(""); setStatus(""); setBusy(true); setUncertain(false);
    try {
      if (file.size > BACKUP_MAX_BYTES) throw new Error("Backup exceeds the 8 MiB local recovery limit.");
      const raw = JSON.parse(await file.text()) as unknown;
      const result = await prepareBackupRestore(raw, credential, method, key, owner, active);
      if (active()) { setPrepared(result); setStatus(`${result.count} pages decrypted and authenticated locally. Nothing has been written.`); }
    } catch (error) {
      if (active()) setFailure(error instanceof SyntaxError ? "Invalid backup JSON." : error instanceof Error ? error.message : "Backup verification failed.");
    } finally {setCredential(""); setBusy(false);}
  }

  async function restore() {
    if (busy || !prepared || !vault.userId || !vault.dek || uncertain) return;
    const key = vault.dek, owner = vault.userId;
    const active = () => useVaultStore.getState().dek === key && useVaultStore.getState().userId === owner;
    if (!active() || prepared.rows.some(row=>row.user_id!==owner)) return;
    // New IDs only, all rows in one PostgREST insert: FK/constraint failure rolls back the batch.
    setBusy(true); setFailure(""); setStatus("");
    try {
      const { data, error } = await supabase.from("nodes").insert(prepared.rows).select("id,user_id,parent_id,ciphertext,iv,version,created_at,updated_at");
      if (error) throw error;
      const rows = (data ?? []) as NodeRow[];
      const expected = new Set(prepared.rows.map(row => row.id));
      if (rows.length !== expected.size || rows.some(row=>row.user_id!==owner || !expected.has(row.id))) throw new Error("Incomplete restore response.");
      if (!active()) return;
      const payloads = await decryptSkeleton(key, rows);
      if (!active()) return;
      if (payloads.size !== rows.length) throw new Error("Recovery response could not be authenticated.");
      const tree = useTreeStore.getState();
      rows.forEach(row => tree.upsertRow(row,payloads.get(row.id)!));
      tree.setSelected(prepared.rootId);
      setStatus(`Restored ${prepared.count} pages as a new encrypted folder. Existing pages and keys were unchanged.`);
      setPrepared(null); setFile(null);
    } catch {
      if (active()) {
        setUncertain(true);
        setPrepared(null);
        setFailure("Recovery could not be confirmed. Reload the vault and check for the recovered folder before trying a new restore. Existing records were not overwritten.");
      }
    } finally {setBusy(false);}
  }

  return <section className="settings-card">
    <h2>Verify or recover an encrypted backup</h2>
    <p>Open a previously downloaded full backup using its original secret key or recovery code. All pages are authenticated in this browser. Recovering creates a separate encrypted folder, never overwrites existing records or changes your current vault key. Maximum 250 pages, 8 MiB. Backup hierarchy metadata is not cryptographically authenticated.</p>
    <form onSubmit={verify}>
      <label>Encrypted backup JSON<input aria-label="Encrypted backup JSON" type="file" accept=".json,application/json" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setPrepared(null);setStatus("");setFailure("");setUncertain(false)}} required /></label>
      <label>Backup credential type<select value={method} disabled={busy} onChange={e=>{setMethod(e.target.value as typeof method);setPrepared(null);setStatus("");setCredential("")}}><option value="passphrase">Original secret key</option><option value="recovery">Original recovery code</option></select></label>
      <label>Backup credential<input type="password" value={credential} autoComplete="off" disabled={busy} onChange={e=>setCredential(e.target.value)} required /></label>
      <button type="submit" className="settings-secondary" disabled={busy||!file||!credential}>{busy?"Working…":"Verify encrypted backup"}</button>
    </form>
    {prepared && <div className="security-backup-callout"><span>{prepared.count} authenticated pages from {prepared.sourceCreatedAt.slice(0,10)}. Confirm only if you want to create copies.</span><button type="button" className="settings-primary" disabled={busy||uncertain} onClick={()=>void restore()}>Restore as new folder</button><button type="button" className="settings-secondary" disabled={busy} onClick={()=>{setPrepared(null);setStatus("Verification closed. Nothing was saved.")}}>Cancel</button></div>}
    {status && <p role="status" className="settings-inline-success">{status}</p>}
    {failure && <p role="alert" className="settings-inline-error">{failure}</p>}
  </section>;
}
