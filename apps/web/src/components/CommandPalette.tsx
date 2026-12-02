import { useEffect, useMemo, useState } from "react";
import { useTreeStore } from "../store/tree";

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const tree = useTreeStore();
  const results = useMemo(() => {
    const needle = query.toLowerCase();
    return tree.rows.filter((row) => {
      const payload = tree.payloads.get(row.id);
      if (!payload) return false;
      const searchable = [
        payload.title,
        ...payload.tags,
        ...payload.blocks
          .filter((block) => block.type === "field")
          .map((block) => {
            const data = block.data as { label?: string } | null;
            return data?.label ?? "";
          })
      ].join(" ").toLowerCase();
      return !needle || searchable.includes(needle);
    }).slice(0, 12);
  }, [query, tree.rows, tree.payloads]);

  useEffect(() => { if (!open) setQuery(""); }, [open]);
  if (!open) return null;

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(event) => event.stopPropagation()}>
        <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles, tags, and field labels..." />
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
