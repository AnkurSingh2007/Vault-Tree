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
    ? tree.rows.filter((row) => tree.payloads.get(row.id)?.blocks.some((block) =>
        block.type === "page_link" &&
        (block.data as { pageId?: string } | null)?.pageId === tree.selectedId
      ))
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
