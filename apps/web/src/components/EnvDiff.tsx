import { useState } from "react";
import { extractEnvironmentBlocks } from "@vault-tree/crypto";
import { useTreeStore } from "../store/tree";

function envRows(document: Parameters<typeof extractEnvironmentBlocks>[0]): Record<string, string> {
  const blocks = extractEnvironmentBlocks(document);
  const merged: Record<string, string> = {};
  for (const block of blocks) {
    for (const row of block.rows) {
      if (row.key) merged[row.key] = row.value;
    }
  }
  return merged;
}

export function EnvDiff() {
  const tree = useTreeStore();
  const envPages = tree.rows.filter((row) =>
    extractEnvironmentBlocks(tree.payloads.get(row.id)?.content ?? { type: "doc", content: [] }).length > 0
  );
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [expanded, setExpanded] = useState(false);

  if (envPages.length < 2) return null;

  const diff = (left && right) ? (() => {
    const leftPayload = tree.payloads.get(left);
    const rightPayload = tree.payloads.get(right);
    const a = envRows(leftPayload?.content ?? { type: "doc", content: [] });
    const b = envRows(rightPayload?.content ?? { type: "doc", content: [] });
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.map((key) => ({
      key,
      state: !(key in a) ? "added" : !(key in b) ? "removed" : a[key] !== b[key] ? "changed" : "same"
    }));
  })() : [];

  const changes = diff.filter((item) => item.state !== "same");

  return (
    <section className="env-diff">
      <div className="env-diff-header">
        <h3>Environment diff</h3>
        <button type="button" className="env-diff-toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide" : `Compare (${envPages.length} env pages)`}
        </button>
      </div>
      {expanded && (
        <>
          <div className="diff-selects">
            <select aria-label="First environment page" value={left} onChange={(event) => setLeft(event.target.value)}>
              <option value="">Select page A…</option>
              {envPages.map((row) => <option key={row.id} value={row.id}>{tree.payloads.get(row.id)?.title || "Untitled"}</option>)}
            </select>
            <select aria-label="Second environment page" value={right} onChange={(event) => setRight(event.target.value)}>
              <option value="">Select page B…</option>
              {envPages.map((row) => <option key={row.id} value={row.id}>{tree.payloads.get(row.id)?.title || "Untitled"}</option>)}
            </select>
          </div>
          {left && right && changes.length === 0 && (
            <p className="env-diff-empty">No differences between these environment blocks.</p>
          )}
          {changes.map((item) => (
            <div key={item.key} className={`diff-row ${item.state}`}>
              <strong>{item.key}</strong>
              <span>{item.state}</span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
