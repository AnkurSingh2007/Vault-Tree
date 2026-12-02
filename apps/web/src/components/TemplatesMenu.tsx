import { useEffect, useMemo, useRef, useState } from "react";
import { starterTemplates } from "../lib/templates";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode } from "../lib/nodes";

export function TemplatesMenu() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const vault = useVaultStore();
  const tree = useTreeStore();
  const selectedId = tree.selectedId;

  const savedTemplates = useMemo(() => tree.rows.flatMap((row) => {
    const payload = tree.payloads.get(row.id);
    return payload?.template_id && payload.title.startsWith("Template:")
      ? [{ id: row.id, name: payload.title.replace(/^Template:\s*/, ""), payload }]
      : [];
  }), [tree.payloads, tree.rows]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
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

  async function createFrom(id: string) {
    if (!vault.dek || !vault.userId || busy) return;
    const starter = starterTemplates.find((item) => item.name === id);
    const saved = id.startsWith("saved:") ? savedTemplates.find((item) => item.id === id.slice(6)) : undefined;
    const source = starter?.payload ?? saved?.payload;
    if (!source) return;
    setBusy(true);
    setError("");
    try {
      const payload = structuredClone(source);
      payload.title = starter?.payload.title ?? saved?.name ?? source.title;
      payload.template_id = null;
      payload.blocks = payload.blocks.map((block) => ({ ...block, id: crypto.randomUUID() }));
      const row = await createNode(vault.dek, vault.userId, selectedId, payload);
      tree.upsertRow(row, payload);
      tree.setSelected(row.id);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a page from this template.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrent() {
    if (!vault.dek || !vault.userId || !selectedId || busy) return;
    const payload = tree.payloads.get(selectedId);
    if (!payload) return;
    setBusy(true);
    setError("");
    try {
      const templatePayload = structuredClone(payload);
      templatePayload.title = `Template: ${payload.title}`;
      templatePayload.template_id = `user-template:${crypto.randomUUID()}`;
      const row = await createNode(vault.dek, vault.userId, null, templatePayload);
      tree.upsertRow(row, templatePayload);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this page as a template.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="templates-control" ref={containerRef}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Templates
      </button>
      {open && (
        <div className="templates-menu" role="menu" aria-label="Page templates">
          <strong className="templates-menu-heading">Starter templates</strong>
          {starterTemplates.map((template) => (
            <button key={template.name} type="button" role="menuitem" disabled={busy} onClick={() => void createFrom(template.name)}>
              <strong>{template.name}</strong><small>{template.description}</small>
            </button>
          ))}
          {savedTemplates.length > 0 && (
            <>
              <hr />
              <strong className="templates-menu-heading">Saved templates</strong>
              {savedTemplates.map((template) => (
                <button key={template.id} type="button" role="menuitem" disabled={busy} onClick={() => void createFrom(`saved:${template.id}`)}>
                  <strong>{template.name}</strong><small>Your encrypted page template</small>
                </button>
              ))}
            </>
          )}
          {error && <p className="templates-menu-error" role="alert">{error}</p>}
          <hr />
          <button type="button" role="menuitem" disabled={!selectedId || busy} onClick={() => void saveCurrent()}>
            <strong>{busy ? "Working…" : "Save current as template"}</strong>
            <small>Saved encrypted in your page tree.</small>
          </button>
        </div>
      )}
    </div>
  );
}
