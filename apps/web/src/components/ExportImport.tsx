import { FormEvent, useEffect, useRef, useState } from "react";
import { deriveKek, verifyPassphrase, type DocumentNode, type PagePayload } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode } from "../lib/nodes";
import { getVaultMeta } from "../lib/vaultMeta";
import { workerDecryptPage } from "../lib/cryptoWorker";

function inlineText(nodes: DocumentNode[] | undefined, includeSecrets: boolean): string {
  if (!nodes) return "";
  return nodes.map((node) => {
    if (node.type === "hardBreak") return "\n";
    let text = node.text ?? "";
    const isSecret = node.marks?.some((mark) => mark.type === "secret");
    if (isSecret && !includeSecrets) return "[REDACTED]";
    if (node.marks?.some((mark) => mark.type === "code")) text = `\`${text}\``;
    if (node.marks?.some((mark) => mark.type === "bold")) text = `**${text}**`;
    if (node.marks?.some((mark) => mark.type === "italic")) text = `*${text}*`;
    if (node.marks?.some((mark) => mark.type === "strike")) text = `~~${text}~~`;
    const link = node.marks?.find((mark) => mark.type === "link");
    if (link?.attrs?.href) text = `[${text}](${String(link.attrs.href)})`;
    return text + inlineText(node.content, includeSecrets);
  }).join("");
}

function docToMarkdown(doc: DocumentNode, includeSecrets: boolean, depth = 0): string {
  const indent = "  ".repeat(depth);
  return (doc.content ?? []).map((node) => {
    switch (node.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 2)));
        return `${"#".repeat(level)} ${inlineText(node.content, includeSecrets)}\n`;
      }
      case "paragraph":
        return `${inlineText(node.content, includeSecrets)}\n`;
      case "bulletList":
        return (node.content ?? []).map((item) =>
          `${indent}- ${inlineText(item.content?.[0]?.content, includeSecrets)}`
        ).join("\n") + "\n";
      case "orderedList":
        return (node.content ?? []).map((item, idx) =>
          `${indent}${idx + 1}. ${inlineText(item.content?.[0]?.content, includeSecrets)}`
        ).join("\n") + "\n";
      case "taskList":
        return (node.content ?? []).map((item) =>
          `${indent}- [${item.attrs?.checked ? "x" : " "}] ${inlineText(item.content?.[0]?.content, includeSecrets)}`
        ).join("\n") + "\n";
      case "blockquote":
        return `> ${docToMarkdown({ type: "doc", content: node.content }, includeSecrets).trim().replace(/\n/g, "\n> ")}\n`;
      case "callout":
        return `> ${String(node.attrs?.icon ?? "💡")} ${docToMarkdown({ type: "doc", content: node.content }, includeSecrets).trim().replace(/\n/g, "\n> ")}\n`;
      case "toggle":
        return `<details>\n<summary>${String(node.attrs?.title ?? "Toggle")}</summary>\n\n${docToMarkdown({ type: "doc", content: node.content }, includeSecrets)}\n</details>\n`;
      case "codeBlock": {
        const lang = String(node.attrs?.language ?? "");
        const code = (node.content ?? []).map((c) => c.text ?? "").join("");
        return `\`\`\`${lang}\n${code}\n\`\`\`\n`;
      }
      case "mathBlock":
        return `$$\n${String(node.attrs?.expression ?? "")}\n$$\n`;
      case "horizontalRule":
        return `---\n`;
      case "secretField":
      case "property": {
        const label = String(node.attrs?.label ?? "Field");
        const secret = Boolean(node.attrs?.secret);
        const val = secret && !includeSecrets ? "[REDACTED]" : String(node.attrs?.value ?? "");
        return `- **${label}**: ${val}\n`;
      }
      case "environmentBlock":
      case "keyValueTable": {
        const rows = Array.isArray(node.attrs?.rows) ? node.attrs.rows as Array<{ key?: string; value?: string; secret?: boolean }> : [];
        return rows.map((r) => `${r.key ?? ""}=${r.secret && !includeSecrets ? "[REDACTED]" : (r.value ?? "")}`).join("\n") + "\n";
      }
      default:
        return "";
    }
  }).join("\n");
}

function payloadToMarkdown(payload: PagePayload, includeSecrets: boolean): string {
  const tags = payload.tags.length ? `\nTags: ${payload.tags.map((t) => `#${t}`).join(" ")}\n` : "";
  return `# ${payload.icon ? `${payload.icon} ` : ""}${payload.title || "Untitled"}${tags}\n${docToMarkdown(payload.content, includeSecrets)}`;
}

export function ExportImport() {
  const [open, setOpen] = useState(false);
  const [plaintextDialogMode, setPlaintextDialogMode] = useState<"json" | "markdown" | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [includeSecretsInMd, setIncludeSecretsInMd] = useState(false);
  const [confirmedExposure, setConfirmedExposure] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const vault = useVaultStore();
  const tree = useTreeStore();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (plaintextDialogMode && !dialog.open) {
      dialog.showModal();
    } else if (!plaintextDialogMode && dialog.open) {
      dialog.close();
    }
  }, [plaintextDialogMode]);

  function download(name: string, value: string, mime = "application/json") {
    const url = URL.createObjectURL(new Blob([value], { type: mime }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    setOpen(false);
    setFeedback({ kind: "success", text: "Encrypted page exported." });
  }

  function openPlaintextModal(kind: "json" | "markdown") {
    setOpen(false);
    setPassphrase("");
    setConfirmedExposure(false);
    setIncludeSecretsInMd(false);
    setFeedback(null);
    setPlaintextDialogMode(kind);
  }

  async function submitPlaintextExport(event: FormEvent) {
    event.preventDefault();
    if (exportBusy || !tree.selectedId || !plaintextDialogMode || !vault.userId || !vault.dek) return;
    if (!confirmedExposure) {
      setFeedback({ kind: "error", text: "Confirm that you understand plaintext exports are unencrypted." });
      return;
    }
    const pageId = tree.selectedId, userId = vault.userId, dek = vault.dek, mode = plaintextDialogMode;
    setExportBusy(true);
    try {
      const meta = await getVaultMeta(userId);
      if (!meta) throw new Error("Vault configuration unavailable.");
      const kek = await deriveKek(passphrase, meta.kdf_params);
      if (!await verifyPassphrase(kek, { ciphertext: meta.verifier_ciphertext, iv: meta.verifier_iv })) {
        throw new Error("Incorrect vault master passphrase.");
      }
      const current = useVaultStore.getState();
      if (!current.unlocked || current.userId !== userId || current.dek !== dek || !dialogRef.current?.open || useTreeStore.getState().selectedId !== pageId) return;
      const payload = useTreeStore.getState().payloads.get(pageId);
      if (!payload) return;
      const safeTitle = (payload.title || "untitled").toLowerCase().replace(/[^a-z0-9-_]+/g, "-").replace(/^-|-$/g, "") || "page";
      if (mode === "json") download(`${safeTitle}.plaintext.json`, JSON.stringify(payload, null, 2));
      else download(`${safeTitle}.md`, payloadToMarkdown(payload, includeSecretsInMd), "text/markdown;charset=utf-8");
      setPlaintextDialogMode(null);
      setFeedback({ kind: "success", text: "Plaintext export downloaded." });
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "Could not verify vault key." });
    } finally {
      setPassphrase("");
      setExportBusy(false);
    }
  }

  async function importEncrypted(file: File) {
    if (!vault.dek || !vault.userId) return;
    setFeedback(null);
    try {
      const parsed = JSON.parse(await file.text()) as {
        format?: string;
        ciphertext?: string;
        iv?: string;
        version?: number;
        row?: { id?: string };
      };
      if (parsed.format !== "vault-tree-encrypted-v1" || !parsed.ciphertext || !parsed.iv) {
        setFeedback({ kind: "error", text: "Invalid encrypted Vault Tree export file." });
        return;
      }
      if (!parsed.row?.id) {
        setFeedback({ kind: "error", text: "Encrypted export is missing its source row ID." });
        return;
      }
      const payload = await workerDecryptPage(vault.dek, parsed.row.id, {
        ciphertext: parsed.ciphertext,
        iv: parsed.iv,
        version: parsed.version ?? 1
      });
      const importedPayload = { ...payload, title: `${payload.title} (imported)` };
      const created = await createNode(vault.dek, vault.userId, tree.selectedId, importedPayload);
      tree.upsertRow(created, importedPayload);
      tree.setSelected(created.id);
      setOpen(false);
      setFeedback({ kind: "success", text: "Imported encrypted page." });
    } catch {
      setFeedback({ kind: "error", text: "Could not decrypt this export with your current vault key." });
    }
  }

  const requiresPassphrase = true;

  return (
    <div className="export-control" ref={menuRef}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Export / Import
      </button>
      {open && (
        <div className="export-menu" role="menu" aria-label="Export and import page">
          <button type="button" role="menuitem" onClick={exportEncrypted} disabled={!tree.selectedId}>
            Encrypted JSON export
          </button>
          <button type="button" role="menuitem" onClick={() => openPlaintextModal("markdown")} disabled={!tree.selectedId}>
            Export as Markdown (.md)…
          </button>
          <button type="button" role="menuitem" onClick={() => openPlaintextModal("json")} disabled={!tree.selectedId}>
            Plaintext JSON export…
          </button>
          <label className="export-import-label">
            Import encrypted page
            <input
              type="file"
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importEncrypted(file);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {feedback && (
            <p className={`export-feedback ${feedback.kind}`} role="status">
              {feedback.text}
            </p>
          )}
        </div>
      )}

      <dialog
        ref={dialogRef}
        className="vt-dialog"
        aria-labelledby="export-dialog-title"
        onClose={() => { setPlaintextDialogMode(null); setPassphrase(""); }}
        onClick={(event) => {
          if (event.target === dialogRef.current) setPlaintextDialogMode(null);
        }}
      >
        <form className="vt-dialog-body" onSubmit={submitPlaintextExport}>
          <h1 id="export-dialog-title">
            {plaintextDialogMode === "json" ? "Plaintext JSON export" : "Export page as Markdown"}
          </h1>
          <p className="vt-dialog-subtitle">
            {plaintextDialogMode === "json"
              ? "This creates an unencrypted JSON copy of the current page, including secret fields."
              : "Secrets are redacted by default unless you choose to include them below."}
          </p>

          {plaintextDialogMode === "markdown" && (
            <label className="settings-check">
              <input
                type="checkbox"
                checked={includeSecretsInMd}
                onChange={(event) => setIncludeSecretsInMd(event.target.checked)}
              />
              Include secret values in Markdown
            </label>
          )}

          {requiresPassphrase && (
            <>
              <label className="vt-dialog-field">
                Re-enter vault secret key
                <input
                  type="password"
                  autoComplete="current-password"
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  required
                  autoFocus
                />
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={confirmedExposure}
                  onChange={(event) => setConfirmedExposure(event.target.checked)}
                />
                I understand this unencrypted file can expose secrets if shared or stored insecurely.
              </label>
            </>
          )}

          {feedback?.kind === "error" && (
            <p className="settings-inline-error" role="alert">{feedback.text}</p>
          )}

          <div className="vt-dialog-actions">
            <button type="button" className="settings-secondary" onClick={() => setPlaintextDialogMode(null)}>
              Cancel
            </button>
            <button type="submit" className="settings-primary" disabled={exportBusy}>
              {exportBusy ? "Verifying…" : `Download ${plaintextDialogMode === "json" ? "JSON" : "Markdown"}`}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
