import { useState } from "react";
import { useTreeStore } from "../store/tree";

function envRows(block: unknown): Record<string, string> {
  const data = block as { rows?: Array<{ key: string; value: string }> };
  return Object.fromEntries((data.rows ?? []).map((row) => [row.key, row.value]));
}

export function EnvDiff() {
  const tree = useTreeStore();
  const envPages = tree.rows.filter((row) =>
    tree.payloads.get(row.id)?.blocks.some((block) => block.type === "env_block")
  );
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");

  const diff = (left && right) ? (() => {
    const leftPayload = tree.payloads.get(left);
    const rightPayload = tree.payloads.get(right);
    const leftBlock = leftPayload?.blocks.find((block) => block.type === "env_block")?.data;
    const rightBlock = rightPayload?.blocks.find((block) => block.type === "env_block")?.data;
    const a = envRows(leftBlock);
    const b = envRows(rightBlock);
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
