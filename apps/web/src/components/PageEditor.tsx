import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PagePayload, PageBlock } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode, defaultPayload, updateNode } from "../lib/nodes";
import { blockRegistry, createBlock, type BlockType } from "../blocks/registry";
import { TemplatesMenu } from "./TemplatesMenu";
import { TagsBacklinks } from "./TagsBacklinks";
import { EnvDiff } from "./EnvDiff";
import { ExportImport } from "./ExportImport";

type EditorMode = "write" | "split" | "preview";

function renderInline(text: string): ReactNode[] {
  return text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      try {
        const url = new URL(link[2], window.location.href);
        if (["http:", "https:", "mailto:"].includes(url.protocol)) {
          return <a key={index} href={url.href} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
        }
      } catch {
        return <span key={index}>{part}</span>;
      }
      return <span key={index}>{part}</span>;
    }
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
    return <span key={index}>{part}</span>;
  });
}

export function PageEditor() {
  const selectedId = useTreeStore((state) => state.selectedId);
  const payload = useTreeStore((state) => selectedId ? state.payloads.get(selectedId) : undefined);
  const row = useTreeStore((state) => selectedId ? state.rows.find((item) => item.id === selectedId) : undefined);
  const dek = useVaultStore((state) => state.dek);
  const userId = useVaultStore((state) => state.userId);
  const upsertRow = useTreeStore((state) => state.upsertRow);
  const allRows = useTreeStore((state) => state.rows);
  const allPayloads = useTreeStore((state) => state.payloads);
  const [slashFor, setSlashFor] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [insertMenu, setInsertMenu] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [confirmingBlockId, setConfirmingBlockId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState("");
  const [mode, setMode] = useState<EditorMode>("write");
  const [openToggles, setOpenToggles] = useState<Set<string>>(new Set());
  const [tableError, setTableError] = useState("");
  const revealTimer = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef(false);
  const saveFailed = useRef(false);
  const saveImmediately = useRef(false);
  const pendingSave = useRef<{ dek: CryptoKey; row: NonNullable<typeof row>; payload: PagePayload } | null>(null);
  const saveWaiters = useRef<Array<{ resolve: () => void; reject: (error: Error) => void }>>([]);
  const textareas = useRef(new Map<string, HTMLTextAreaElement>());
  const textSelection = useRef<{ id: string; start: number; end: number } | null>(null);

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    if (revealTimer.current) window.clearTimeout(revealTimer.current);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Editor closed before pending changes could be saved.")));
  }, []);

  useEffect(() => {
    const requestSave = (event: Event) => {
      const request = event as CustomEvent<{ resolve: () => void; reject: (error: Error) => void }>;
      if (!pendingSave.current && !saveInFlight.current) {
        request.detail.resolve();
        return;
      }
      saveWaiters.current.push(request.detail);
      saveNow();
    };
    window.addEventListener("vault-tree:flush-pending-save", requestSave);
    return () => window.removeEventListener("vault-tree:flush-pending-save", requestSave);
  }, []);

  useEffect(() => {
    if (!confirmingBlockId) return;
    const dismissOnOutsidePointer = (event: PointerEvent) => {
      const popover = document.getElementById(`delete-block-confirm-${confirmingBlockId}`);
      if (!(event.target instanceof Node) || !popover?.parentElement?.contains(event.target)) {
        setConfirmingBlockId(null);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmingBlockId(null);
    };
    document.addEventListener("pointerdown", dismissOnOutsidePointer);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOnOutsidePointer);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [confirmingBlockId]);

  function flushSave() {
    if (saveInFlight.current || !pendingSave.current) return;
    const job = pendingSave.current;
    pendingSave.current = null;
    saveInFlight.current = true;
    saveFailed.current = false;
    const currentRow = useTreeStore.getState().rows.find((item) => item.id === job.row.id) ?? job.row;
    void updateNode(job.dek, currentRow, job.payload)
      .then((updated) => {
        const latest = pendingSave.current;
        upsertRow(updated, latest?.row.id === job.row.id ? latest.payload : job.payload);
        if (!latest) {
          setSaveState("saved");
          saveWaiters.current.splice(0).forEach((waiter) => waiter.resolve());
        }
      })
      .catch(() => {
        if (!pendingSave.current) pendingSave.current = job;
        saveFailed.current = true;
        saveImmediately.current = false;
        setSaveState("error");
        saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Pending page changes could not be saved.")));
      })
      .finally(() => {
        saveInFlight.current = false;
        if (pendingSave.current && saveTimer.current === null && !saveFailed.current) {
          const delay = saveImmediately.current ? 0 : 1200;
          saveImmediately.current = false;
          saveTimer.current = window.setTimeout(() => {
            saveTimer.current = null;
            flushSave();
          }, delay);
        } else if (!pendingSave.current) saveImmediately.current = false;
      });
  }

  function setPayload(next: PagePayload) {
    if (!row || !dek) return;
    upsertRow(row, next);
    setSaveState("saving");
    saveFailed.current = false;
    pendingSave.current = { dek, row, payload: next };
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      flushSave();
    }, 1200);
  }

  function saveNow() {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (saveInFlight.current) {
      if (pendingSave.current) saveImmediately.current = true;
      return;
    }
    if (!pendingSave.current) return;
    saveFailed.current = false;
    setSaveState("saving");
    flushSave();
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

  function showGrowl(message: string) {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToastMessage(message);
    toastTimer.current = window.setTimeout(() => {
      setToastMessage("");
      toastTimer.current = null;
    }, 3200);
  }

  function removeBlock(id: string) {
    if (!payload || !payload.blocks.some((block) => block.id === id)) return;
    setPayload({ ...payload, blocks: payload.blocks.filter((block) => block.id !== id) });
    setConfirmingBlockId(null);
    showGrowl("Block deleted");
  }

  function duplicateBlock(id: string) {
    if (!payload) return;
    const index = payload.blocks.findIndex((block) => block.id === id);
    if (index < 0) return;
    const source = payload.blocks[index];
    const copy: PageBlock = {
      ...source,
      id: crypto.randomUUID(),
      data: structuredClone(source.data)
    };
    const blocks = [...payload.blocks];
    blocks.splice(index + 1, 0, copy);
    setPayload({ ...payload, blocks });
  }

  function rememberTextSelection(id: string, element: HTMLTextAreaElement) {
    textSelection.current = {
      id,
      start: element.selectionStart,
      end: element.selectionEnd
    };
  }

  function formatSelectedText(format: "bold" | "italic" | "code" | "link") {
    const selection = textSelection.current;
    if (!selection || !payload) {
      window.alert("Click inside a text block first, then choose the formatting.");
      return;
    }
    const block = payload.blocks.find((item) => item.id === selection.id);
    const data = (block?.data && typeof block.data === "object" ? block.data : {}) as Record<string, unknown>;
    const text = typeof data.text === "string" ? data.text : "";
    const selected = text.slice(selection.start, selection.end);
    const value = selected || (format === "link" ? "link text" : "text");
    const replacement = format === "bold" ? `**${value}**`
      : format === "italic" ? `*${value}*`
        : format === "code" ? `\`${value}\``
          : `[${value}](https://example.com)`;
    const nextText = `${text.slice(0, selection.start)}${replacement}${text.slice(selection.end)}`;
    updateBlock(selection.id, { ...data, text: nextText });
    window.requestAnimationFrame(() => {
      const textarea = textareas.current.get(selection.id);
      if (!textarea) return;
      const start = selection.start + (selected ? 0 : format === "link" ? 1 : format === "code" ? 1 : format === "bold" ? 2 : 1);
      textarea.focus();
      textarea.setSelectionRange(start, start + value.length);
      rememberTextSelection(selection.id, textarea);
    });
  }

  function renderPreviewBlock(block: PageBlock, data: Record<string, unknown>) {
    if (block.type === "divider") return <hr className="block-divider" />;
    if (block.type === "heading") {
      const text = typeof data.text === "string" ? data.text : "";
      const level = data.level === 1 ? 1 : data.level === 3 ? 3 : 2;
      if (level === 1) return <h1 className="preview-heading h1">{text}</h1>;
      if (level === 3) return <h3 className="preview-heading h3">{text}</h3>;
      return <h2 className="preview-heading">{text}</h2>;
    }
    if (block.type === "text") return <div className="markdown-preview">{renderMarkdown(typeof data.text === "string" ? data.text : "")}</div>;
    if (block.type === "quote") return <blockquote className="preview-quote">{renderMarkdown(typeof data.text === "string" ? data.text : "")}</blockquote>;
    if (block.type === "callout") {
      return <div className="preview-callout"><span>{typeof data.icon === "string" ? data.icon : "💡"}</span><div className="markdown-preview">{renderMarkdown(typeof data.text === "string" ? data.text : "")}</div></div>;
    }
    if (block.type === "toggle") {
      return <details className="preview-toggle"><summary>{typeof data.title === "string" ? data.title : "Details"}</summary><div className="markdown-preview">{renderMarkdown(typeof data.text === "string" ? data.text : "")}</div></details>;
    }
    if (block.type === "checklist") {
      return <div className="preview-check"><input type="checkbox" checked={Boolean(data.checked)} readOnly /><span>{typeof data.text === "string" ? data.text : ""}</span></div>;
    }
    if (block.type === "bulleted_list" || block.type === "numbered_list") {
      const items = Array.isArray(data.items) ? data.items.filter((item): item is string => typeof item === "string") : [];
      const List = block.type === "bulleted_list" ? "ul" : "ol";
      return <List className="preview-list">{items.map((item, index) => <li key={index}>{item}</li>)}</List>;
    }
    if (block.type === "math") return <div className="preview-math">{typeof data.expression === "string" ? data.expression || "Enter a formula…" : ""}</div>;
    if (block.type === "page_link") {
      const pageId = typeof data.pageId === "string" ? data.pageId : "";
      const linkedPage = allRows.find((item) => item.id === pageId);
      return linkedPage
        ? <button className="page-relation-link" onClick={() => useTreeStore.getState().setSelected(linkedPage.id)}>{allPayloads.get(linkedPage.id)?.title ?? "Open linked page"} <span>↗</span></button>
        : <span className="preview-placeholder">No page linked</span>;
    }
    if (block.type === "field" || block.type === "url" || block.type === "email" || block.type === "date") {
      const secret = block.type === "field" && Boolean(data.secret) && !revealed;
      const value = typeof data.value === "string" ? data.value : "";
      return <div className="preview-property"><span>{typeof data.label === "string" ? data.label : block.type}</span><strong>{secret && value ? "••••••••" : value || "—"}</strong></div>;
    }
    if (block.type === "code") {
      return <pre className="preview-code"><code>{typeof data.code === "string" ? data.code : ""}</code></pre>;
    }
    if (block.type === "table") {
      const columns = Array.isArray(data.columns) ? data.columns as Array<{ id: string; name: string; secret?: boolean; type?: string }> : [];
      const rows = Array.isArray(data.rows) ? data.rows as Array<{ cells?: Record<string, string> }> : [];
      return <div className="notion-table-wrap"><table className="notion-table"><thead><tr>{columns.map((column) => <th key={column.id}>{column.name}</th>)}</tr></thead><tbody>{rows.map((tableRow, index) => <tr key={index}>{columns.map((column) => {
        const value = tableRow.cells?.[column.id] ?? "";
        if (column.type === "page") {
          const linked = allRows.find((item) => item.id === value);
          return <td key={column.id}>{linked ? <button className="page-relation-link" onClick={() => useTreeStore.getState().setSelected(linked.id)}>{allPayloads.get(linked.id)?.title ?? "Open linked page"} ↗</button> : ""}</td>;
        }
        return <td key={column.id}>{(column.secret || column.type === "secret") && !revealed && value ? "••••••••" : value}</td>;
      })}</tr>)}</tbody></table></div>;
    }
    if (block.type === "kv_table" || block.type === "env_block") {
      const rows = Array.isArray(data.rows) ? data.rows as Array<{ key?: string; value?: string; secret?: boolean }> : [];
      return <div className="preview-properties">{rows.map((row, index) => <div className="preview-property" key={index}><span>{row.key || "Untitled"}</span><strong>{row.secret && !revealed && row.value ? "••••••••" : row.value || "—"}</strong></div>)}</div>;
    }
    return <div className="markdown-preview">{typeof data.label === "string" ? data.label : block.type}</div>;
  }

  function insertBlock(type: BlockType, afterId?: string, initialData?: Record<string, unknown>) {
    if (!payload) return;
    const created = createBlock(type);
    const block = initialData ? { ...created, data: { ...(created.data as Record<string, unknown>), ...initialData } } : created;
    const blocks = [...payload.blocks];
    const index = afterId ? blocks.findIndex((item) => item.id === afterId) + 1 : blocks.length;
    blocks.splice(index < 0 ? blocks.length : index, 0, block);
    const nextBlocks = slashFor
      ? blocks.map((item) => item.id === slashFor && item.type === "text"
        ? { ...item, data: { ...(item.data as Record<string, unknown>), text: String((item.data as Record<string, unknown>).text ?? "").replace(/\/$/, "") } }
        : item)
      : blocks;
    setPayload({ ...payload, blocks: nextBlocks });
    setSlashFor(null);
    setInsertMenu(false);
  }

  const wordCount = useMemo(() => {
    if (!payload) return 0;
    const texts = payload.blocks.flatMap((block) => {
      const data = (typeof block.data === "object" && block.data !== null ? block.data : {}) as Record<string, unknown>;
      if (typeof data.text === "string") return [data.text];
      if (typeof data.title === "string" && typeof data.expression === "string") return [data.title, data.expression];
      if (typeof data.expression === "string") return [data.expression];
      if (Array.isArray(data.items)) return data.items.filter((item): item is string => typeof item === "string");
      return [];
    }).join(" ");
    return texts.trim() ? texts.trim().split(/\s+/).length : 0;
  }, [payload]);

  function addInlineBlock(type: BlockType, data?: Record<string, unknown>) {
    if (!payload) return;
    const created = createBlock(type);
    const block = data ? { ...created, data: { ...(created.data as Record<string, unknown>), ...data } } : created;
    setPayload({ ...payload, blocks: [...payload.blocks, block] });
  }

  function renderMarkdown(text: string): ReactNode {
    return text.split(/\n{2,}/).map((paragraph, index) => {
      if (/^###\s/.test(paragraph)) return <h3 key={index}>{renderInline(paragraph.replace(/^###\s/, ""))}</h3>;
      if (/^##\s/.test(paragraph)) return <h2 key={index}>{renderInline(paragraph.replace(/^##\s/, ""))}</h2>;
      if (/^#\s/.test(paragraph)) return <h1 key={index}>{renderInline(paragraph.replace(/^#\s/, ""))}</h1>;
      if (paragraph.split("\n").every((line) => /^[-*]\s/.test(line))) {
        return <ul key={index}>{paragraph.split("\n").map((line, itemIndex) => <li key={itemIndex}>{renderInline(line.replace(/^[-*]\s/, ""))}</li>)}</ul>;
      }
      if (paragraph.split("\n").every((line) => /^\d+\.\s/.test(line))) {
        return <ol key={index}>{paragraph.split("\n").map((line, itemIndex) => <li key={itemIndex}>{renderInline(line.replace(/^\d+\.\s/, ""))}</li>)}</ol>;
      }
      if (paragraph.startsWith("> ")) return <blockquote key={index}>{renderInline(paragraph.replace(/^>\s?/, ""))}</blockquote>;
      return <p key={index}>{paragraph.split("\n").map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}{renderInline(line)}</span>)}</p>;
    });
  }

  function addTableRow(block: PageBlock, columns: Array<{ id: string; name: string; secret?: boolean }>) {
    const data = block.data as { columns?: unknown[]; rows?: Array<{ id?: string; cells?: Record<string, string> }> };
    updateBlock(block.id, {
      ...data,
      columns,
      rows: [...(data.rows ?? []), { id: crypto.randomUUID(), cells: {} }]
    });
  }

  function makeBlock(type: BlockType, data: Record<string, unknown>): PageBlock {
    const block = createBlock(type);
    return { ...block, data: { ...(block.data as Record<string, unknown>), ...data } };
  }

  async function createDetailPage(
    block: PageBlock,
    rowIndex: number,
    columns: Array<{ id: string; name: string; secret?: boolean; type?: string }>,
    rows: Array<{ id?: string; cells?: Record<string, string> }>
  ) {
    if (!dek || !userId || !selectedId) return;
    setTableError("");
    const tableRow = rows[rowIndex];
    if (!tableRow) return;
    const valueFor = (column: { id: string; name: string; type?: string }) => tableRow.cells?.[column.id]?.trim() ?? "";
    const platform = columns.find((column) => column.type === "platform" || /platform|service|provider/i.test(column.name));
    const email = columns.find((column) => column.type === "email" || /email/i.test(column.name));
    const platformName = platform ? valueFor(platform) : "";
    const emailAddress = email ? valueFor(email) : "";
    const title = [platformName, emailAddress].filter(Boolean).join(" · ") || "Linked details";
    try {
      const pagePayload = defaultPayload(title);
      const serviceKey = platformName.toLowerCase();
      const serviceUrl = serviceKey.includes("github") ? "https://github.com"
        : serviceKey.includes("supabase") ? "https://supabase.com/dashboard"
          : serviceKey === "aws" || serviceKey.includes("amazon") ? "https://console.aws.amazon.com"
            : serviceKey.includes("vercel") ? "https://vercel.com/dashboard"
              : "";
      const accountLabel = serviceKey.includes("github") ? "Username"
        : serviceKey.includes("supabase") ? "Project reference"
          : serviceKey === "aws" || serviceKey.includes("amazon") ? "Account ID"
            : serviceKey.includes("vercel") ? "Team / workspace"
              : "Username / account ID";
      const credentialLabel = serviceKey.includes("github") ? "Personal access token"
        : serviceKey.includes("supabase") ? "Project API key"
          : serviceKey === "aws" || serviceKey.includes("amazon") ? "Secret access key"
            : serviceKey.includes("vercel") ? "Access token"
              : "Password / API key";
      pagePayload.blocks = [
        ...(serviceUrl ? [makeBlock("url", { label: "Service URL", value: serviceUrl })] : []),
        makeBlock("email", { label: "Account email", value: emailAddress }),
        makeBlock("field", { label: accountLabel, value: "", secret: false }),
        makeBlock("field", { label: credentialLabel, value: "", secret: true }),
        makeBlock("text", { text: "" })
      ];
      const newRow = await createNode(dek, userId, selectedId, pagePayload);
      useTreeStore.getState().upsertRow(newRow, pagePayload);
      const pageColumn = columns.find((column) => column.type === "page");
      if (!pageColumn) return;
      const nextRows = rows.map((row, index) => index === rowIndex
        ? { ...row, id: row.id ?? crypto.randomUUID(), cells: { ...row.cells, [pageColumn.id]: newRow.id } }
        : row);
      updateBlock(block.id, { ...(block.data as Record<string, unknown>), columns, rows: nextRows });
    } catch {
      setTableError("Could not create the linked page. Try again.");
    }
  }

  function reorderBlock(sourceId: string, targetId: string) {
    if (!payload) return;
    const blocks = [...payload.blocks];
    const source = blocks.findIndex((block) => block.id === sourceId);
    const target = blocks.findIndex((block) => block.id === targetId);
    if (source < 0 || target < 0) return;
    const [moved] = blocks.splice(source, 1);
    blocks.splice(target, 0, moved);
    setPayload({ ...payload, blocks });
  }

  function renderBlock(block: PageBlock, isLastTextBlock = false) {
    const data = (typeof block.data === "object" && block.data !== null ? block.data : {}) as Record<string, unknown>;
    if (mode === "preview") return renderPreviewBlock(block, data);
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
          placeholder={heading ? "Heading" : isLastTextBlock ? "Write something, or type '/' for blocks" : ""}
          ref={(element) => {
            if (!element) {
              textareas.current.delete(block.id);
              return;
            }
            textareas.current.set(block.id, element);
            element.style.height = "auto";
            element.style.height = `${element.scrollHeight}px`;
          }}
          onSelect={(event) => rememberTextSelection(block.id, event.currentTarget)}
          onClick={(event) => rememberTextSelection(block.id, event.currentTarget)}
          onKeyUp={(event) => rememberTextSelection(block.id, event.currentTarget)}
          onInput={(event) => {
            event.currentTarget.style.height = "auto";
            event.currentTarget.style.height = `${event.currentTarget.scrollHeight}px`;
          }}
          onChange={(event) => {
            updateBlock(block.id, { ...data, text: event.target.value });
            setSlashFor(event.target.value === "/" ? block.id : null);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && ["b", "i"].includes(event.key.toLowerCase())) {
              event.preventDefault();
              rememberTextSelection(block.id, event.currentTarget);
              formatSelectedText(event.key.toLowerCase() === "b" ? "bold" : "italic");
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (value.trim()) insertBlock("text", block.id);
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
    if (block.type === "callout") {
      return (
        <div className="callout-edit">
          <input className="callout-icon" aria-label="Callout icon" value={typeof data.icon === "string" ? data.icon : "💡"} onChange={(event) => updateBlock(block.id, { ...data, icon: event.target.value })} />
          <textarea className="block-text" value={typeof data.text === "string" ? data.text : ""} onChange={(event) => updateBlock(block.id, { ...data, text: event.target.value })} placeholder="Write a callout…" />
        </div>
      );
    }
    if (block.type === "quote") {
      return <textarea className="quote-edit" value={typeof data.text === "string" ? data.text : ""} onChange={(event) => updateBlock(block.id, { ...data, text: event.target.value })} placeholder="Write a quote…" />;
    }
    if (block.type === "toggle") {
      const isOpen = openToggles.has(block.id);
      return (
        <div className="toggle-edit">
          <div className="toggle-title-row">
            <button aria-label={isOpen ? "Collapse toggle" : "Expand toggle"} onClick={() => setOpenToggles((current) => {
              const next = new Set(current);
              isOpen ? next.delete(block.id) : next.add(block.id);
              return next;
            })}>{isOpen ? "▾" : "▸"}</button>
            <input value={typeof data.title === "string" ? data.title : ""} onChange={(event) => updateBlock(block.id, { ...data, title: event.target.value })} />
          </div>
          {isOpen && <textarea className="block-text toggle-body" value={typeof data.text === "string" ? data.text : ""} onChange={(event) => updateBlock(block.id, { ...data, text: event.target.value })} placeholder="Write hidden details…" />}
        </div>
      );
    }
    if (block.type === "bulleted_list" || block.type === "numbered_list") {
      const items = Array.isArray(data.items) ? data.items.filter((item): item is string => typeof item === "string") : [""];
      return (
        <div className={`list-edit ${block.type}`}>
          {items.map((item, index) => (
            <div className="list-edit-item" key={`${block.id}-${index}`}>
              <span>{block.type === "bulleted_list" ? "•" : `${index + 1}.`}</span>
              <input value={item} onChange={(event) => updateBlock(block.id, { ...data, items: items.map((value, itemIndex) => itemIndex === index ? event.target.value : value) })} onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  updateBlock(block.id, { ...data, items: [...items.slice(0, index + 1), "", ...items.slice(index + 1)] });
                }
                if (event.key === "Backspace" && !item && items.length > 1) {
                  event.preventDefault();
                  updateBlock(block.id, { ...data, items: items.filter((_, itemIndex) => itemIndex !== index) });
                }
              }} placeholder="List item" />
            </div>
          ))}
        </div>
      );
    }
    if (block.type === "math") {
      return <textarea className="math-edit" value={typeof data.expression === "string" ? data.expression : ""} onChange={(event) => updateBlock(block.id, { ...data, expression: event.target.value })} placeholder="Enter a math expression…" spellCheck={false} />;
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
      const linkedPage = allRows.find((item) => item.id === linkedId);
      return (
        <div className="field-row">
          <span className="field-label">Linked page</span>
          <select className="field-value" value={linkedId} onChange={(event) => updateBlock(block.id, { ...data, pageId: event.target.value })}>
            <option value="">Choose a page…</option>
            {allRows.filter((item) => item.id !== selectedId).map((item) => <option key={item.id} value={item.id}>{allPayloads.get(item.id)?.title ?? "Untitled"}</option>)}
          </select>
          {linkedPage && <button className="page-relation-link" onClick={() => useTreeStore.getState().setSelected(linkedPage.id)}>Open page ↗</button>}
        </div>
      );
    }
    if (block.type === "table") {
      const columns = Array.isArray(data.columns)
        ? data.columns as Array<{ id: string; name: string; secret?: boolean; type?: string; options?: string[] }>
        : [];
      const rows = Array.isArray(data.rows)
        ? data.rows as Array<{ id?: string; cells?: Record<string, string> }>
        : [];
      const addColumn = () => updateBlock(block.id, {
        ...data,
        columns: [...columns, { id: crypto.randomUUID(), name: `Property ${columns.length + 1}`, secret: false }]
      });
      const updateCell = (rowIndex: number, columnId: string, value: string) => updateBlock(block.id, {
        ...data,
        columns,
        rows: rows.map((item, index) => index === rowIndex
          ? { ...item, id: item.id ?? crypto.randomUUID(), cells: { ...item.cells, [columnId]: value } }
          : item)
      });
      const deleteTableRow = (rowIndex: number) => {
        const tableRow = rows[rowIndex];
        const hasLinkedPage = tableRow && columns.some((column) =>
          column.type === "page" && Boolean(tableRow.cells?.[column.id])
        );
        if (hasLinkedPage && !window.confirm("Remove this row? Its linked detail page will remain in your page tree.")) return;
        updateBlock(block.id, { ...data, columns, rows: rows.filter((_, index) => index !== rowIndex) });
      };
      const typeLabels: Record<string, string> = {
        text: "Text",
        email: "Email",
        platform: "Platform",
        secret: "Secret",
        page: "Page relation"
      };
      return (
        <div className="notion-table-wrap">
          {tableError && <div className="table-action-error" role="alert">{tableError}</div>}
          <table className="notion-table">
            <thead><tr>
              {columns.map((column) => (
                <th key={column.id}>
                  <input aria-label="Column name" value={column.name} onChange={(event) => updateBlock(block.id, {
                    ...data,
                    columns: columns.map((item) => item.id === column.id ? { ...item, name: event.target.value } : item)
                  })} />
                  <select
                    className="column-type"
                    aria-label={`${column.name} property type`}
                    value={column.type ?? (column.secret ? "secret" : "text")}
                    onChange={(event) => updateBlock(block.id, {
                      ...data,
                      columns: columns.map((item) => item.id === column.id
                        ? { ...item, type: event.target.value, secret: event.target.value === "secret" }
                        : item)
                    })}
                  >
                    {Object.entries(typeLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                  </select>
                  {(column.type ?? "text") === "platform" && <button className="column-options" title="Edit platform options" onClick={() => {
                    const current = column.options?.length ? column.options : ["GitHub", "Supabase", "AWS", "Vercel", "Other"];
                    const options = window.prompt("Platform options, separated by commas:", current.join(", "));
                    if (options === null) return;
                    const nextOptions = options.split(",").map((item) => item.trim()).filter(Boolean);
                    updateBlock(block.id, {
                      ...data,
                      columns: columns.map((item) => item.id === column.id ? { ...item, options: nextOptions } : item)
                    });
                  }}>Options</button>}
                  <button className={`column-secret ${column.secret || column.type === "secret" ? "is-secret" : ""}`} title={column.secret || column.type === "secret" ? "Show column values" : "Mask column values"} onClick={() => updateBlock(block.id, {
                    ...data,
                    columns: columns.map((item) => item.id === column.id ? { ...item, secret: !item.secret, type: item.type === "secret" ? "text" : item.type } : item)
                  })}>◆</button>
                </th>
              ))}
              <th className="table-actions"><button onClick={addColumn} title="Add property">＋ Property</button><span>Actions</span></th>
            </tr></thead>
            <tbody>
              {rows.map((tableRow, rowIndex) => (
                <tr key={tableRow.id ?? rowIndex}>
                  {columns.map((column) => {
                    const value = tableRow.cells?.[column.id] ?? "";
                    const cellIsSecret = (column.secret || column.type === "secret") && !revealed;
                    const rowHasIdentity = columns.some((item) =>
                      (item.type === "platform" || item.type === "email" || /platform|service|provider|email/i.test(item.name)) &&
                      Boolean(tableRow.cells?.[item.id]?.trim())
                    );
                    if (column.type === "page") {
                      const linkedPage = allRows.find((item) => item.id === value);
                      const linkedTitle = linkedPage ? allPayloads.get(linkedPage.id)?.title ?? "Open linked page" : "";
                      return <td key={column.id}>
                        <div className="page-relation-cell">
                          {linkedPage && <button className="page-relation-link" onClick={() => useTreeStore.getState().setSelected(linkedPage.id)}>{linkedTitle} <span>↗</span></button>}
                          <select aria-label={`Linked page for row ${rowIndex + 1}`} value={linkedPage ? value : ""} onChange={(event) => updateCell(rowIndex, column.id, event.target.value)}>
                            <option value="">Link a page…</option>
                            {allRows.filter((item) => item.id !== selectedId).map((item) => <option key={item.id} value={item.id}>{allPayloads.get(item.id)?.title ?? "Untitled"}</option>)}
                          </select>
                          {!value && rowHasIdentity && <button className="create-row-page" onClick={() => void createDetailPage(block, rowIndex, columns, rows)}>＋ Create detail page</button>}
                        </div>
                      </td>;
                    }
                    if (column.type === "platform") {
                      const options = column.options?.length ? column.options : ["GitHub", "Supabase", "AWS", "Vercel", "Other"];
                      return <td key={column.id}><select className="table-cell-select" aria-label={`${column.name}, row ${rowIndex + 1}`} value={value} onChange={(event) => updateCell(rowIndex, column.id, event.target.value)}><option value="">Choose…</option>{value && !options.includes(value) && <option value={value}>{value}</option>}{options.map((option) => <option key={option} value={option}>{option}</option>)}</select></td>;
                    }
                    return <td key={column.id}><input
                      type={cellIsSecret ? "password" : column.type === "email" ? "email" : "text"}
                      value={value}
                      aria-label={`${column.name}, row ${rowIndex + 1}`}
                      onChange={(event) => updateCell(rowIndex, column.id, event.target.value)}
                    /></td>;
                  })}
                  <td className="table-actions">
                    <button className="delete-row-button" aria-label={`Delete row ${rowIndex + 1}`} title="Delete row" onClick={() => deleteTableRow(rowIndex)}><span aria-hidden="true">⌫</span> Delete</button>
                  </td>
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
                  <td className="table-actions"><button className="delete-row-button" aria-label={`Delete ${block.type === "env_block" ? "variable" : "key-value"} row ${index + 1}`} onClick={() => updateRows(rows.filter((_, rowIndex) => rowIndex !== index))}><span aria-hidden="true">⌫</span> Delete</button></td>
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

  const lastTextBlockId = [...payload.blocks].reverse().find((block) => block.type === "text")?.id;
  const canSaveNow = saveState === "error" || (saveState === "saving" && (!saveInFlight.current || Boolean(pendingSave.current)));

  return (
    <section
      className={`editor notes-editor font-${payload.font_style ?? "sans"}`}
    >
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
      <div className="note-meta-fields">
        <label className="note-meta-field"><span>SUBJECT / TAGS</span><input value={payload.tags.join(", ")} onChange={(event) => setPayload({ ...payload, tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean) })} placeholder="Add subjects separated by commas" /></label>
        <label className="note-meta-field font-select"><span>FONT STYLE</span><select value={payload.font_style ?? "sans"} onChange={(event) => setPayload({ ...payload, font_style: event.target.value as "sans" | "serif" | "mono" })}><option value="sans">Default Sans-Serif</option><option value="serif">Editorial Serif</option><option value="mono">Reading Mono</option></select></label>
      </div>
      <div className="note-workspace">
        <div className="note-toolbar-row">
          <div className="note-mode-tabs" role="tablist" aria-label="Editor mode">
            {(["write", "split", "preview"] as const).map((view) => <button key={view} role="tab" aria-selected={mode === view} className={mode === view ? "active" : ""} onClick={() => setMode(view)}>{view[0].toUpperCase() + view.slice(1)}</button>)}
          </div>
          <div className="note-toolbar">
            <button onClick={() => addInlineBlock("heading", { level: 1 })}>H1</button>
            <button onClick={() => addInlineBlock("heading", { level: 2 })}>H2</button>
            <span className="toolbar-separator" />
            <button title="Bold selected text (Ctrl/Cmd+B)" onMouseDown={(event) => event.preventDefault()} onClick={() => formatSelectedText("bold")}><strong>B</strong></button>
            <button title="Italic selected text (Ctrl/Cmd+I)" onMouseDown={(event) => event.preventDefault()} onClick={() => formatSelectedText("italic")}><em>I</em></button>
            <button title="Inline code" onMouseDown={(event) => event.preventDefault()} onClick={() => formatSelectedText("code")}>{"</>"}</button>
            <button title="Add link" onMouseDown={(event) => event.preventDefault()} onClick={() => formatSelectedText("link")}>↗ Link</button>
            <span className="toolbar-separator" />
            <button onClick={() => addInlineBlock("bulleted_list")}>• Bullet</button>
            <button onClick={() => addInlineBlock("checklist")}>☑ To-do</button>
            <button className="toolbar-highlight" onClick={() => addInlineBlock("callout")}>✦ Callout</button>
            <button onClick={() => addInlineBlock("toggle")}>▸ Toggle</button>
            <button className="toolbar-math" onClick={() => addInlineBlock("math")}>∑ Math</button>
            <button onClick={() => addInlineBlock("table")}>▦ Table</button>
            <button onClick={() => addInlineBlock("code")}>{"</>"} Code</button>
            <button onClick={() => addInlineBlock("quote")}>❞ Quote</button>
          </div>
          <div className="note-toolbar-hint">Select text to format · Enter adds a block · Shift+Enter adds a line · Type / to insert</div>
        </div>
        <div className={`note-canvas mode-${mode}`}>
          {mode !== "preview" && <div className="blocks note-write-pane">
            {payload.blocks.map((block) => (
                <div
                  key={block.id}
                  className="block"
                  draggable
                  onDragStart={(event) => event.dataTransfer.setData("block-id", block.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => reorderBlock(event.dataTransfer.getData("block-id"), block.id)}
                >
                  <button className="drag-handle" title="Drag block" aria-label="Drag block">⠿</button>
                  {renderBlock(block, block.id === lastTextBlockId)}
                  <div className="block-actions">
                    <button title="Duplicate block" aria-label="Duplicate block" onClick={() => duplicateBlock(block.id)}>⧉</button>
                    <button
                      className="block-remove"
                      title="Delete block"
                      aria-label="Delete block"
                      aria-haspopup="dialog"
                      aria-expanded={confirmingBlockId === block.id}
                      aria-controls={`delete-block-confirm-${block.id}`}
                      onClick={() => setConfirmingBlockId((current) => current === block.id ? null : block.id)}
                    >×</button>
                    {confirmingBlockId === block.id && (
                      <div id={`delete-block-confirm-${block.id}`} className="block-delete-popover" role="dialog" aria-label="Confirm block deletion">
                        <strong>Delete this block?</strong>
                        <div>
                          <button type="button" className="block-delete-cancel" onClick={() => setConfirmingBlockId(null)}>Cancel</button>
                          <button type="button" className="block-delete-confirm" onClick={() => removeBlock(block.id)}>Delete</button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
            ))}
            {payload.blocks.length === 0 && <div className="editor-empty-hint">Start with a heading, note, or table. Your content is encrypted as you edit.</div>}
          </div>}
          {mode !== "write" && <article className="note-preview-pane">
            {payload.blocks.length === 0
              ? <p className="preview-placeholder">Your formatted note preview will appear here.</p>
              : payload.blocks.map((block) => {
                const data = (typeof block.data === "object" && block.data !== null ? block.data : {}) as Record<string, unknown>;
                return <div key={block.id} className="preview-block">{renderPreviewBlock(block, data)}</div>;
              })}
          </article>}
        </div>
        <div className="note-editor-footer">
          <div className="note-footer-left">
            <span>{wordCount} {wordCount === 1 ? "word" : "words"} · encrypted note</span>
          </div>
          <div className="note-save-controls">
            <span className={`save-status ${saveState}`}><i />{saveState === "saving" ? "Saving securely…" : saveState === "error" ? "Save failed" : "All changes saved"}</span>
            <button className="save-now-button" disabled={!canSaveNow} onClick={saveNow}>{saveState === "error" ? "Retry save" : "Save now"}</button>
          </div>
        </div>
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
      <EnvDiff />
      <TagsBacklinks />
      {toastMessage && <div className="growl-toast" role="status" aria-live="polite">{toastMessage}</div>}
    </section>
  );
}
