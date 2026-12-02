import { useState } from "react";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode } from "../lib/nodes";
import { readSecret } from "../lib/sessionSecret";
import { workerDecryptPage } from "../lib/cryptoWorker";

export function ExportImport() {
  const [open, setOpen] = useState(false);
  const vault = useVaultStore();
  const tree = useTreeStore();

  function download(name: string, value: string) {
    const url = URL.createObjectURL(new Blob([value], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function exportEncrypted() {
    if (!tree.selectedId) return;
    const row = tree.rows.find((item) => item.id === tree.selectedId);
    if (!row) return;
    download(`vault-page-${row.id}.json`, JSON.stringify({
      format: "vault-tree-encrypted-v1",
      row: { ...row, user_id: undefined },
      ciphertext: row.ciphertext,
      iv: row.iv,
      version: row.version
    }));
  }

  function exportPlaintext() {
    if (!tree.selectedId) return;
    const payload = tree.payloads.get(tree.selectedId);
    if (!payload) return;
    const passphrase = window.prompt("Re-enter your secret key to export plaintext:");
    if (!passphrase || passphrase !== readSecret()) {
      window.alert("Secret key did not match");
      return;
    }
    if (!window.confirm("Plaintext export is unencrypted and can expose secrets. Continue?")) return;
    download(`vault-page-${tree.selectedId}.plaintext.json`, JSON.stringify(payload, null, 2));
  }

  async function importEncrypted(file: File) {
    if (!vault.dek || !vault.userId) return;
    const parsed = JSON.parse(await file.text()) as {
      format?: string;
      ciphertext?: string;
      iv?: string;
      version?: number;
      row?: { id?: string };
    };
    if (parsed.format !== "vault-tree-encrypted-v1" || !parsed.ciphertext || !parsed.iv) {
      window.alert("Invalid encrypted Vault Tree export");
      return;
    }
    if (!parsed.row?.id) {
      window.alert("Encrypted export is missing its source row");
      return;
    }
    try {
      const payload = await workerDecryptPage(vault.dek, parsed.row.id, {
        ciphertext: parsed.ciphertext,
        iv: parsed.iv,
        version: parsed.version ?? 1
      });
      const created = await createNode(vault.dek, vault.userId, tree.selectedId, {
        ...payload,
        title: `${payload.title} (imported)`
      });
      tree.upsertRow(created, { ...payload, title: `${payload.title} (imported)` });
      tree.setSelected(created.id);
    } catch {
      window.alert("Could not decrypt this export");
    }
  }

  return (
    <div className="export-control">
      <button onClick={() => setOpen((value) => !value)}>Export / Import</button>
      {open && (
        <div className="export-menu">
          <button onClick={exportEncrypted} disabled={!tree.selectedId}>Encrypted page export</button>
          <button onClick={exportPlaintext} disabled={!tree.selectedId}>Plaintext export...</button>
          <label>
            Import encrypted page
            <input type="file" accept=".json,application/json" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importEncrypted(file);
            }} />
          </label>
        </div>
      )}
    </div>
  );
}
