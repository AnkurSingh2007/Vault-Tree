import { useState } from "react";
import { extractEnvironmentBlocks } from "@vault-tree/crypto";
import { useTreeStore } from "../store/tree";

function envRows(document: Parameters<typeof extractEnvironmentBlocks>[0]): Record<string, string> {
  const first = extractEnvironmentBlocks(document)[0];
  return Object.fromEntries((first?.rows ?? []).map((row) => [row.key, row.value]));
}

export function EnvDiff() {
  const tree = useTreeStore();
  const envPages = tree.rows.filter((row) =>
    extractEnvironmentBlocks(tree.payloads.get(row.id)?.content ?? { type: "doc", content: [] }).length > 0
  );
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");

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

  return (
    <section className="env-diff">
      <h3>Environment diff</h3>
      <div className="diff-selects">
        <select value={left} onChange={(event) => setLeft(event.target.value)}><option value="">Select A</option>{envPages.map((row) => <option key={row.id} value={row.id}>{tree.payloads.get(row.id)?.title}</option>)}</select>
        <select value={right} onChange={(event) => setRight(event.target.value)}><option value="">Select B</option>{envPages.map((row) => <option key={row.id} value={row.id}>{tree.payloads.get(row.id)?.title}</option>)}</select>
      </div>
      {diff.filter((item) => item.state !== "same").map((item) => <div key={item.key} className={`diff-row ${item.state}`}><strong>{item.key}</strong><span>{item.state}</span></div>)}
    </section>
  );
}
