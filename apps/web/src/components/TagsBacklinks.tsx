import { useMemo, useState } from "react";
import { collectPageLinks } from "@vault-tree/crypto";
import { useTreeStore } from "../store/tree";

export function TagsBacklinks() {
  const tree = useTreeStore();
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const tags = useMemo(() => {
    const values = new Set<string>();
    tree.payloads.forEach((payload) => payload.tags.forEach((tag) => values.add(tag)));
    return [...values].sort();
  }, [tree.payloads]);

  const filtered = selectedTag
    ? tree.rows.filter((row) => tree.payloads.get(row.id)?.tags.includes(selectedTag) ?? false)
    : [];

  const backlinks = useMemo(() => {
    if (!tree.selectedId) return [];
    const targetId = tree.selectedId;
    return tree.rows.filter((row) => {
      if (row.id === targetId) return false;
      const page = tree.payloads.get(row.id);
      if (!page) return false;
      const hasDocumentLink = collectPageLinks(page.content).includes(targetId);
      const hasLegacyTableLink = page.blocks.some((block) => {
        if (block.type !== "table") return false;
        const data = block.data as {
          columns?: Array<{ id: string; type?: string }>;
          rows?: Array<{ cells?: Record<string, string> }>;
        } | null;
        const relationColumns = data?.columns?.filter((column) => column.type === "page") ?? [];
        return data?.rows?.some((tableRow) =>
          relationColumns.some((column) => tableRow.cells?.[column.id] === targetId)
        ) ?? false;
      });
      return hasDocumentLink || hasLegacyTableLink;
    });
  }, [tree.payloads, tree.rows, tree.selectedId]);

  return (
    <div className="side-panels">
      <section>
        <h3>Tags</h3>
        {tags.length === 0 ? (
          <p>No tags yet</p>
        ) : (
          <div className="tag-list">
            {tags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={selectedTag === tag ? "active" : ""}
                onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
        {filtered.map((row) => {
          const item = tree.payloads.get(row.id);
          return (
            <button className="backlink-row" type="button" key={row.id} onClick={() => tree.setSelected(row.id)}>
              {item?.icon ?? "📄"} {item?.title || "Untitled"}
            </button>
          );
        })}
      </section>
      <section>
        <h3>Backlinks</h3>
        {backlinks.map((row) => {
          const item = tree.payloads.get(row.id);
          return (
            <button className="backlink-row" type="button" key={row.id} onClick={() => tree.setSelected(row.id)}>
              {item?.icon ?? "📄"} {item?.title || "Untitled"}
            </button>
          );
        })}
        {backlinks.length === 0 && <p>No backlinks to this page</p>}
      </section>
    </div>
  );
}
