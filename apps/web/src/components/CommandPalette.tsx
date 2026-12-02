import { useEffect, useMemo, useState } from "react";
import { extractDocumentFields, extractDocumentText } from "@vault-tree/crypto";
import { useTreeStore } from "../store/tree";

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const tree = useTreeStore();
  const results = useMemo(() => {
    const needle = query.toLowerCase();
    return tree.rows.filter((row) => {
      const payload = tree.payloads.get(row.id);
      if (!payload) return false;
      const searchable = [
        payload.title,
        ...payload.tags,
        extractDocumentText(payload.content, includeSecrets),
        ...extractDocumentFields(payload.content, includeSecrets).flatMap((field) => [field.label, field.value])
      ].join(" ").toLowerCase();
      return !needle || searchable.includes(needle);
    }).slice(0, 12);
  }, [includeSecrets, query, tree.rows, tree.payloads]);

  useEffect(() => { if (!open) { setQuery(""); setIncludeSecrets(false); } }, [open]);
  if (!open) return null;

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(event) => event.stopPropagation()}>
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles, tags, and field labels..." />
        <label className="search-secrets-toggle"><input type="checkbox" checked={includeSecrets} onChange={(event) => setIncludeSecrets(event.target.checked)} /> Include secret text in search</label>
        <div className="palette-results">
          {results.map((row) => {
            const payload = tree.payloads.get(row.id);
            return (
              <button key={row.id} onClick={() => { tree.setSelected(row.id); onClose(); }}>
                <span>{payload?.icon ?? "📄"}</span>
                <span>{payload?.title ?? "Untitled"}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
