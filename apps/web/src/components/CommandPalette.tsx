import { useEffect, useMemo, useRef, useState } from "react";
import { extractDocumentFields, extractDocumentText } from "@vault-tree/crypto";
import { useTreeStore } from "../store/tree";
import { useVaultStore } from "../store/vault";
import { createNode, defaultPayload } from "../lib/nodes";

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const tree = useTreeStore();
  const dek = useVaultStore((state) => state.dek);
  const userId = useVaultStore((state) => state.userId);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tree.rows
      .map((row) => {
        const payload = tree.payloads.get(row.id);
        if (!payload) return null;
        const bodyText = extractDocumentText(payload.content, includeSecrets);
        const fieldText = extractDocumentFields(payload.content, includeSecrets)
          .flatMap((field) => [field.label, field.value])
          .join(" ");
        const searchable = [payload.title, ...payload.tags, bodyText, fieldText].join(" ").toLowerCase();
        if (needle && !searchable.includes(needle)) return null;
        const parentTitle = row.parent_id ? tree.payloads.get(row.parent_id)?.title : undefined;
        return {
          row,
          payload,
          parentTitle,
          snippet: bodyText.slice(0, 90)
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .slice(0, 14);
  }, [includeSecrets, query, tree.rows, tree.payloads]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setIncludeSecrets(false);
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results.length]);

  async function createFromQuery() {
    const title = query.trim();
    if (!title || !dek || !userId) return;
    const p = defaultPayload(title);
    const created = await createNode(dek, userId, null, p);
    tree.upsertRow(created, p);
    tree.setSelected(created.id);
    onClose();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const total = results.length + (query.trim() ? 1 : 0);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (total > 0) setActiveIndex((prev) => (prev + 1) % total);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (total > 0) setActiveIndex((prev) => (prev - 1 + total) % total);
    } else if (event.key === "Enter") {
      if (activeIndex < results.length) {
        event.preventDefault();
        tree.setSelected(results[activeIndex].row.id);
        onClose();
      } else if (query.trim()) {
        event.preventDefault();
        void createFromQuery();
      }
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="palette-dialog"
      aria-label="Quick find pages"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div className="palette" onKeyDown={handleKeyDown}>
        <div className="palette-input-row">
          <span aria-hidden="true">⌕</span>
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search titles, tags, notes, or type to create…"
            aria-label="Search vault pages"
            autoFocus
          />
          <button type="button" className="palette-close" aria-label="Close quick find" onClick={onClose}>
            Esc
          </button>
        </div>

        <label className="search-secrets-toggle">
          <input
            type="checkbox"
            checked={includeSecrets}
            onChange={(event) => setIncludeSecrets(event.target.checked)}
          />
          Include secret text in search
        </label>

        <div className="palette-results" role="listbox" aria-label="Matching pages">
          {results.map((item, idx) => (
            <button
              key={item.row.id}
              type="button"
              role="option"
              aria-selected={activeIndex === idx}
              className={activeIndex === idx ? "active" : ""}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => {
                tree.setSelected(item.row.id);
                onClose();
              }}
            >
              <span className="palette-item-icon" aria-hidden="true">{item.payload.icon ?? "📄"}</span>
              <span className="palette-item-copy">
                <strong>{item.payload.title || "Untitled"}</strong>
                {(item.parentTitle || item.snippet) && (
                  <small>
                    {item.parentTitle ? `in ${item.parentTitle}` : ""}
                    {item.parentTitle && item.snippet ? " · " : ""}
                    {item.snippet}
                  </small>
                )}
              </span>
              {item.payload.tags.length > 0 && (
                <span className="palette-item-tags">#{item.payload.tags[0]}</span>
              )}
            </button>
          ))}
          {query.trim() && (
            <button
              type="button"
              role="option"
              aria-selected={activeIndex === results.length}
              className={`palette-create-option ${activeIndex === results.length ? "active" : ""}`}
              onMouseEnter={() => setActiveIndex(results.length)}
              onClick={() => void createFromQuery()}
            >
              <span className="palette-item-icon" aria-hidden="true">＋</span>
              <span>Create page &ldquo;{query.trim()}&rdquo;</span>
            </button>
          )}
          {results.length === 0 && !query.trim() && (
            <p className="palette-empty">No pages in your vault yet.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
