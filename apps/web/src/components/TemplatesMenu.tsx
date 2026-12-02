import { useState } from "react";
import { starterTemplates } from "../lib/templates";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode } from "../lib/nodes";

export function TemplatesMenu() {
  const [open, setOpen] = useState(false);
  const vault = useVaultStore();
  const tree = useTreeStore();
  const selectedId = tree.selectedId;

  async function createFrom(name: string) {
    if (!vault.dek || !vault.userId) return;
    const template = starterTemplates.find((item) => item.name === name);
    if (!template) return;
    const row = await createNode(vault.dek, vault.userId, selectedId, {
      ...template.payload,
      title: template.payload.title,
      blocks: template.payload.blocks.map((block) => ({ ...block, id: crypto.randomUUID() }))
    });
    tree.upsertRow(row, { ...template.payload, blocks: template.payload.blocks.map((block) => ({ ...block, id: crypto.randomUUID() })) });
    tree.setSelected(row.id);
    setOpen(false);
  }

  async function saveCurrent() {
    if (!vault.dek || !vault.userId || !selectedId) return;
    const payload = tree.payloads.get(selectedId);
    if (!payload) return;
    await createNode(vault.dek, vault.userId, null, {
      ...payload,
      title: `Template: ${payload.title}`,
      template_id: crypto.randomUUID()
    });
    setOpen(false);
  }

  return (
    <div className="templates-control">
      <button onClick={() => setOpen((value) => !value)}>Templates</button>
      {open && (
        <div className="templates-menu">
          {starterTemplates.map((template) => (
            <button key={template.name} onClick={() => void createFrom(template.name)}>{template.name}</button>
          ))}
          <hr />
          <button onClick={() => void saveCurrent()} disabled={!selectedId}>Save current as template</button>
        </div>
      )}
    </div>
  );
}
