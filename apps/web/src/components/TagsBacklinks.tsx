import { useMemo, useState } from "react";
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

  const backlinks = tree.selectedId
    ? tree.rows.filter((row) => tree.payloads.get(row.id)?.blocks.some((block) => {
        const data = block.data as {
          pageId?: string;
          columns?: Array<{ id: string; type?: string }>;
          rows?: Array<{ cells?: Record<string, string> }>;
        } | null;
        if (block.type === "page_link") return data?.pageId === tree.selectedId;
        if (block.type !== "table" || !data?.columns || !data.rows) return false;
        const relationColumns = data.columns.filter((column) => column.type === "page");
        return data.rows.some((tableRow) =>
          relationColumns.some((column) => tableRow.cells?.[column.id] === tree.selectedId)
        );
      }))
    : [];

  return (
    <div className="side-panels">
      <section>
        <h3>Tags</h3>
        <div className="tag-list">
          {tags.map((tag) => <button key={tag} className={selectedTag === tag ? "active" : ""} onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}>{tag}</button>)}
        </div>
        {filtered.map((row) => <button className="backlink-row" key={row.id} onClick={() => tree.setSelected(row.id)}>{tree.payloads.get(row.id)?.title}</button>)}
      </section>
      <section>
        <h3>Backlinks</h3>
        {backlinks.map((row) => <button className="backlink-row" key={row.id} onClick={() => tree.setSelected(row.id)}>{tree.payloads.get(row.id)?.title}</button>)}
        {backlinks.length === 0 && <p>No backlinks</p>}
      </section>
    </div>
  );
}
