import { useEffect, useRef, useState } from "react";
import type { PagePayload, PageBlock } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { updateNode } from "../lib/nodes";
import { blockRegistry, createBlock, type BlockType } from "../blocks/registry";
import { TemplatesMenu } from "./TemplatesMenu";
import { TagsBacklinks } from "./TagsBacklinks";
import { EnvDiff } from "./EnvDiff";
import { ExportImport } from "./ExportImport";

export function PageEditor() {
  const selectedId = useTreeStore((state) => state.selectedId);
  const payload = useTreeStore((state) => selectedId ? state.payloads.get(selectedId) : undefined);
  const row = useTreeStore((state) => selectedId ? state.rows.find((item) => item.id === selectedId) : undefined);
  const dek = useVaultStore((state) => state.dek);
  const upsertRow = useTreeStore((state) => state.upsertRow);
  const allRows = useTreeStore((state) => state.rows);
  const allPayloads = useTreeStore((state) => state.payloads);
  const [slashFor, setSlashFor] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [insertMenu, setInsertMenu] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const revealTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    if (revealTimer.current) window.clearTimeout(revealTimer.current);
  }, []);

  function setPayload(next: PagePayload, immediate = false) {
    if (!row || !dek) return;
    upsertRow(row, next);
    setSaveState("saving");
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const save = async () => {
      try {
        const updated = await updateNode(dek, row, next);
        upsertRow(updated, next);
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    };
    if (immediate) void save();
    else saveTimer.current = window.setTimeout(save, 800);
  }

  function revealAll() {
    setRevealed(true);
    if (revealTimer.current) window.clearTimeout(revealTimer.current);
    revealTimer.current = window.setTimeout(() => setRevealed(false), 30_000);
  }

  async function copyValue(value: string) {
    await navigator.clipboard.writeText(value);
    window.setTimeout(() => navigator.clipboard.writeText("").catch(() => undefined), 20_000);
  }

  function updateBlock(id: string, data: unknown) {
    if (!payload) return;
    setPayload({
      ...payload,
      blocks: payload.blocks.map((block) => block.id === id ? { ...block, data } : block)
    });
  }

  function insertBlock(type: BlockType, afterId?: string) {
    if (!payload) return;
    const block = createBlock(type);
    const blocks = [...payload.blocks];
    const index = afterId ? blocks.findIndex((item) => item.id === afterId) + 1 : blocks.length;
    blocks.splice(index < 0 ? blocks.length : index, 0, block);
    const nextBlocks = slashFor
      ? blocks.map((item) => item.id === slashFor && item.type === "text"
        ? { ...item, data: { ...(item.data as Record<string, unknown>), text: String((item.data as Record<string, unknown>).text ?? "").replace(/\/$/, "") } }
        : item)
      : blocks;
    setPayload({ ...payload, blocks: nextBlocks }, true);
    setSlashFor(null);
    setInsertMenu(false);
  }

  function addTableRow(block: PageBlock, columns: Array<{ id: string; name: string; secret?: boolean }>) {
    const data = block.data as { columns?: unknown[]; rows?: Array<{ id?: string; cells?: Record<string, string> }> };
    updateBlock(block.id, {
      ...data,
      columns,
      rows: [...(data.rows ?? []), { id: crypto.randomUUID(), cells: {} }]
    });
  }

  function reorderBlock(sourceId: string, targetId: string) {
    if (!payload) return;
    const blocks = [...payload.blocks];
    const source = blocks.findIndex((block) => block.id === sourceId);
    const target = blocks.findIndex((block) => block.id === targetId);
    if (source < 0 || target < 0) return;
    const [moved] = blocks.splice(source, 1);
    blocks.splice(target, 0, moved);
    setPayload({ ...payload, blocks }, true);
  }

  function renderBlock(block: PageBlock) {
    const data = (typeof block.data === "object" && block.data !== null ? block.data : {}) as Record<string, unknown>;
    if (block.type === "divider") {
      return <hr className="block-divider" />;
    }
    if (block.type === "heading" || block.type === "text") {
      const value = typeof data.text === "string" ? data.text : "";
      const heading = block.type === "heading";
      return (
        <textarea
          className={heading ? "block-heading" : "block-text"}
          value={value}
          placeholder={heading ? "Heading" : "Type '/' for blocks"}
          onChange={(event) => {
            updateBlock(block.id, { ...data, text: event.target.value });
            setSlashFor(event.target.value === "/" ? block.id : null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              insertBlock("text", block.id);
            }
          }}
        />
      );
    }
    if (block.type === "checklist") {
      return (
        <div className="checklist-row">
          <input type="checkbox" checked={Boolean(data.checked)} onChange={(event) => updateBlock(block.id, { ...data, checked: event.target.checked })} />
          <input className="plain-input" value={typeof data.text === "string" ? data.text : ""} onChange={(event) => updateBlock(block.id, { ...data, text: event.target.value })} />
        </div>
      );
    }
    if (block.type === "field") {
      const secret = Boolean(data.secret);
      const value = typeof data.value === "string" ? data.value : "";
      return (
        <div className="field-row">
          <input className="field-label" value={typeof data.label === "string" ? data.label : ""} onChange={(event) => updateBlock(block.id, { ...data, label: event.target.value })} placeholder="Label" />
          <input
            className="field-value"
            type={secret && !revealed ? "password" : "text"}
            value={value}
            onChange={(event) => updateBlock(block.id, { ...data, value: event.target.value })}
            placeholder="Value"
          />
          {secret && <button onClick={() => revealAll()}>{revealed ? "Hide" : "Reveal"}</button>}
          {value && <button onClick={() => void copyValue(value)}>Copy</button>}
        </div>
      );
    }
    if (block.type === "url" || block.type === "email" || block.type === "date") {
      const inputType = block.type === "url" ? "url" : block.type === "email" ? "email" : "date";
      return (
        <div className="field-row">
          <input className="field-label" value={typeof data.label === "string" ? data.label : ""} onChange={(event) => updateBlock(block.id, { ...data, label: event.target.value })} placeholder="Label" />
          <input className="field-value" type={inputType} value={typeof data.value === "string" ? data.value : ""} onChange={(event) => updateBlock(block.id, { ...data, value: event.target.value })} placeholder={block.type === "url" ? "https://" : block.type === "email" ? "name@example.com" : ""} />
        </div>
      );
    }
    if (block.type === "page_link") {
      const linkedId = typeof data.pageId === "string" ? data.pageId : "";
      return (
        <div className="field-row">
          <span className="field-label">Linked page</span>
          <select className="field-value" value={linkedId} onChange={(event) => updateBlock(block.id, { ...data, pageId: event.target.value })}>
            <option value="">Choose a page…</option>
            {allRows.filter((item) => item.id !== selectedId).map((item) => <option key={item.id} value={item.id}>{allPayloads.get(item.id)?.title ?? "Untitled"}</option>)}
          </select>
        </div>
      );
    }
    if (block.type === "table") {
      const columns = Array.isArray(data.columns)
        ? data.columns as Array<{ id: string; name: string; secret?: boolean }>
        : [];
      const rows = Array.isArray(data.rows)
        ? data.rows as Array<{ id?: string; cells?: Record<string, string> }>
        : [];
      const addColumn = () => updateBlock(block.id, {
        ...data,
        columns: [...columns, { id: crypto.randomUUID(), name: `Property ${columns.length + 1}`, secret: false }]
      });
      return (
        <div className="notion-table-wrap">
          <table className="notion-table">
            <thead><tr>
              {columns.map((column) => (
                <th key={column.id}>
                  <input aria-label="Column name" value={column.name} onChange={(event) => updateBlock(block.id, {
                    ...data,
                    columns: columns.map((item) => item.id === column.id ? { ...item, name: event.target.value } : item)
                  })} />
                  <button className={`column-secret ${column.secret ? "is-secret" : ""}`} title={column.secret ? "Show column values" : "Mask column values"} onClick={() => updateBlock(block.id, {
                    ...data,
                    columns: columns.map((item) => item.id === column.id ? { ...item, secret: !item.secret } : item)
                  })}>◆</button>
                </th>
              ))}
              <th className="table-actions"><button onClick={addColumn} title="Add property">＋ Property</button></th>
            </tr></thead>
            <tbody>
              {rows.map((tableRow, rowIndex) => (
                <tr key={tableRow.id ?? rowIndex}>
                  {columns.map((column) => {
                    const value = tableRow.cells?.[column.id] ?? "";
                    return <td key={column.id}><input
                      type={column.secret && !revealed ? "password" : "text"}
                      value={value}
                      aria-label={`${column.name}, row ${rowIndex + 1}`}
                      onChange={(event) => updateBlock(block.id, {
                        ...data,
                        columns,
                        rows: rows.map((item, index) => index === rowIndex
                          ? { ...item, id: item.id ?? crypto.randomUUID(), cells: { ...item.cells, [column.id]: event.target.value } }
                          : item)
                      })}
                    /></td>;
                  })}
                  <td className="table-actions"><button aria-label="Delete row" onClick={() => updateBlock(block.id, { ...data, columns, rows: rows.filter((_, index) => index !== rowIndex) })}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="table-add-row" onClick={() => addTableRow(block, columns)}>＋ New row</button>
        </div>
      );
    }
    if (block.type === "kv_table" || block.type === "env_block") {
      const rows = Array.isArray(data.rows) ? data.rows as Array<{ key?: string; value?: string; secret?: boolean }> : [];
      const updateRows = (nextRows: typeof rows) => updateBlock(block.id, { ...data, rows: nextRows });
      return (
        <div className="notion-table-wrap">
          <table className="notion-table key-value-table">
            <thead><tr><th>{block.type === "env_block" ? "Variable" : "Key"}</th><th>Value</th><th>Secret</th><th /></tr></thead>
            <tbody>
              {rows.map((item, index) => (
                <tr key={`${item.key ?? "row"}-${index}`}>
                  <td><input value={item.key ?? ""} placeholder="KEY" onChange={(event) => updateRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, key: event.target.value } : row))} /></td>
                  <td><input type={item.secret && !revealed ? "password" : "text"} value={item.value ?? ""} placeholder="Value" onChange={(event) => updateRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, value: event.target.value } : row))} /></td>
                  <td><input aria-label="Mark value as secret" type="checkbox" checked={Boolean(item.secret)} onChange={(event) => updateRows(rows.map((row, rowIndex) => rowIndex === index ? { ...row, secret: event.target.checked } : row))} /></td>
                  <td className="table-actions"><button aria-label="Delete row" onClick={() => updateRows(rows.filter((_, rowIndex) => rowIndex !== index))}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="table-add-row" onClick={() => updateRows([...rows, { key: "", value: "", secret: block.type === "env_block" }])}>＋ Add {block.type === "env_block" ? "variable" : "row"}</button>
        </div>
      );
    }
    if (block.type === "code" || block.type === "env_block") {
      const value = typeof data.code === "string" ? data.code : JSON.stringify(data.rows ?? data, null, 2);
      return (
        <textarea
          className="code-block"
          value={value}
          onChange={(event) => updateBlock(block.id, block.type === "code" ? { ...data, code: event.target.value } : { ...data, code: event.target.value })}
          spellCheck={false}
        />
      );
    }
    return (
      <textarea
        className="generic-block"
        value={JSON.stringify(data)}
        onChange={(event) => {
          try { updateBlock(block.id, JSON.parse(event.target.value)); } catch { /* keep JSON draft in registry later */ }
        }}
      />
    );
  }

  if (!selectedId || !payload) {
    return <section className="editor empty-editor"><h1>Select a page</h1></section>;
  }

  return (
    <section className="editor">
      <div className="breadcrumb">Workspace <span>/</span> Pages <span>/</span> {payload.title}</div>
      <div className="page-title-row">
        <button className="icon-button" onClick={() => setPayload({ ...payload, icon: payload.icon ? null : "📄" })}>{payload.icon ?? "＋"}</button>
        <input
          className="page-title"
          value={payload.title}
          onChange={(event) => setPayload({ ...payload, title: event.target.value })}
        />
        <button className="reveal-all" onClick={revealAll}>{revealed ? "Hide secrets" : "Reveal all"}</button>
        <TemplatesMenu />
        <ExportImport />
      </div>
      <div className="page-subtitle">
        <span>A private page in your encrypted workspace</span>
        <span className={`save-status ${saveState}`}><i />{saveState === "saving" ? "Saving securely…" : saveState === "error" ? "Save failed · edit to retry" : "All changes saved"}</span>
      </div>
      <div className="blocks">
        {payload.blocks.map((block) => (
          <div
            key={block.id}
            className="block"
            draggable
            onDragStart={(event) => event.dataTransfer.setData("block-id", block.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => reorderBlock(event.dataTransfer.getData("block-id"), block.id)}
          >
            <button className="drag-handle" title="Drag block">⠿</button>
            {renderBlock(block)}
          </div>
        ))}
      </div>
      <div className="block-insert-wrap">
        <button className="block-insert-button" onClick={() => setInsertMenu((value) => !value)}>＋ Add a block</button>
        <span>Type <kbd>/</kbd> anywhere to insert</span>
        {insertMenu && (
          <div className="block-insert-menu">
            {blockRegistry.map((item) => <button key={item.type} onClick={() => insertBlock(item.type)}><span>{item.icon}</span>{item.label}</button>)}
          </div>
        )}
      </div>
      {slashFor && (
        <div className="slash-menu">
          {blockRegistry.map((item) => (
            <button key={item.type} onClick={() => insertBlock(item.type, slashFor)}>
              <span>{item.icon}</span>{item.label}
            </button>
          ))}
        </div>
      )}
      {payload.blocks.length === 0 && <div className="editor-empty-hint">Start with a note, table, or credential. Everything here is encrypted.</div>}
      <EnvDiff />
      <TagsBacklinks />
    </section>
  );
}
