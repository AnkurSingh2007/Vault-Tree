import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { pageDocumentSchema, type PagePayload } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { updateNode } from "../lib/nodes";
import { documentExtensions } from "./documentExtensions";
import { TemplatesMenu } from "./TemplatesMenu";
import { TagsBacklinks } from "./TagsBacklinks";
import { EnvDiff } from "./EnvDiff";
import { ExportImport } from "./ExportImport";

type InsertKind = "heading" | "bullet" | "numbered" | "checklist" | "quote" | "code" | "divider" | "secret-field" | "env" | "key-value" | "page-link" | "table";

const insertOptions: Array<{ kind: InsertKind; label: string }> = [
  { kind: "heading", label: "Heading" },
  { kind: "bullet", label: "Bulleted list" },
  { kind: "numbered", label: "Numbered list" },
  { kind: "checklist", label: "Checklist" },
  { kind: "quote", label: "Quote" },
  { kind: "code", label: "Code block" },
  { kind: "divider", label: "Divider" },
  { kind: "secret-field", label: "Secret field" },
  { kind: "env", label: "Environment block" },
  { kind: "key-value", label: "Key/value table" },
  { kind: "page-link", label: "Page link" },
  { kind: "table", label: "Table" }
];

export function PageEditor() {
  const selectedId = useTreeStore((state) => state.selectedId);
  const payload = useTreeStore((state) => selectedId ? state.payloads.get(selectedId) : undefined);
  const row = useTreeStore((state) => selectedId ? state.rows.find((item) => item.id === selectedId) : undefined);
  const dek = useVaultStore((state) => state.dek);
  const upsertRow = useTreeStore((state) => state.upsertRow);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [insertMenu, setInsertMenu] = useState(false);
  const [slashMenu, setSlashMenu] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef(false);
  const pendingSave = useRef<{ dek: CryptoKey; row: NonNullable<typeof row>; payload: PagePayload } | null>(null);
  const saveWaiters = useRef<Array<{ resolve: () => void; reject: (error: Error) => void }>>([]);

  const setPayload = useCallback((next: PagePayload) => {
    if (!row || !dek) return;
    upsertRow(row, next);
    setSaveState("saving");
    pendingSave.current = { dek, row, payload: next };
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushSave, 800);
  }, [dek, row, upsertRow]);

  const editor = useEditor({
    extensions: documentExtensions,
    content: payload?.content ?? { type: "doc", content: [{ type: "paragraph" }] },
    editorProps: { attributes: { class: "tiptap-document", "aria-label": "Page body" } },
    onUpdate: ({ editor: currentEditor }) => {
      if (!selectedId) return;
      const current = useTreeStore.getState().payloads.get(selectedId);
      if (!current) return;
      setPayload({ ...current, content: pageDocumentSchema.parse(currentEditor.getJSON()) });
      const { $from } = currentEditor.state.selection;
      setSlashMenu($from.parent.isTextblock && $from.parent.textContent.endsWith("/"));
    }
  }, [selectedId]);

  function flushSave() {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (saveInFlight.current || !pendingSave.current) return;
    const job = pendingSave.current;
    pendingSave.current = null;
    saveInFlight.current = true;
    const latestRow = useTreeStore.getState().rows.find((item) => item.id === job.row.id) ?? job.row;
    void updateNode(job.dek, latestRow, job.payload)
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
        setSaveState("error");
        saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Pending page changes could not be saved.")));
      })
      .finally(() => {
        saveInFlight.current = false;
        if (pendingSave.current && saveTimer.current === null) saveTimer.current = window.setTimeout(flushSave, 800);
      });
  }

  function saveNow() {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (pendingSave.current) setSaveState("saving");
    flushSave();
  }

  useEffect(() => {
    const requestSave = (event: Event) => {
      const request = event as CustomEvent<{ resolve: () => void; reject: (error: Error) => void }>;
      if (!pendingSave.current && !saveInFlight.current) request.detail.resolve();
      else {
        saveWaiters.current.push(request.detail);
        saveNow();
      }
    };
    window.addEventListener("vault-tree:flush-pending-save", requestSave);
    return () => window.removeEventListener("vault-tree:flush-pending-save", requestSave);
  });

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Editor closed before pending changes could be saved.")));
  }, []);

  useEffect(() => {
    if (pendingSave.current) {
      setSaveState("saving");
      flushSave();
    }
  }, [selectedId]);

  useEffect(() => {
    if (editor && selectedId) editor.commands.focus("end");
  }, [editor, selectedId]);

  useEffect(() => {
    editor?.setEditable(mode === "write");
  }, [editor, mode]);

  useEffect(() => {
    editor?.view.dom.classList.toggle("secrets-revealed", revealed);
  }, [editor, revealed]);

  const wordCount = useMemo(() => {
    const text = payload?.content.content.flatMap((node) => collectText(node)).join(" ") ?? "";
    return text.trim() ? text.trim().split(/\s+/).length : 0;
  }, [payload]);

  function insert(kind: InsertKind) {
    if (!editor) return;
    if (slashMenu) {
      const position = editor.state.selection.from;
      editor.chain().focus().deleteRange({ from: Math.max(0, position - 1), to: position }).run();
    }
    setSlashMenu(false);
    setInsertMenu(false);
    switch (kind) {
      case "heading": editor.chain().focus().setHeading({ level: 2 }).run(); break;
      case "bullet": editor.chain().focus().toggleBulletList().run(); break;
      case "numbered": editor.chain().focus().toggleOrderedList().run(); break;
      case "checklist": editor.chain().focus().toggleTaskList().run(); break;
      case "quote": editor.chain().focus().toggleBlockquote().run(); break;
      case "code": editor.chain().focus().toggleCodeBlock().run(); break;
      case "divider": editor.chain().focus().setHorizontalRule().run(); break;
      case "secret-field": editor.chain().focus().insertContent({ type: "secretField", attrs: { secret: true } }).run(); break;
      case "env": editor.chain().focus().insertContent({ type: "environmentBlock", attrs: { rows: [] } }).run(); break;
      case "key-value": editor.chain().focus().insertContent({ type: "keyValueTable", attrs: { rows: [] } }).run(); break;
      case "page-link": editor.chain().focus().insertContent({ type: "pageLink" }).run(); break;
      case "table": editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run(); break;
    }
  }

  function toggleSecretMark() {
    if (!editor) return;
    editor.chain().focus().toggleMark("secret").run();
  }

  function addLink() {
    const href = window.prompt("Link URL (https:// or mailto:):");
    if (href?.trim()) editor?.chain().focus().setLink({ href: href.trim() }).run();
  }

  function copySelection() {
    const selection = editor?.state.selection;
    if (!selection || selection.empty) return;
    void navigator.clipboard.writeText(selection.content().content.textBetween(0, selection.content().content.size, "\n"));
  }

  function collectText(node: PagePayload["content"]["content"][number]): string[] {
    if (node.marks?.some((mark) => mark.type === "secret")) return [];
    if (node.type === "secretField") return [String(node.attrs?.label ?? "")];
    if (node.type === "environmentBlock" || node.type === "keyValueTable") {
      const rows = Array.isArray(node.attrs?.rows) ? node.attrs.rows as Array<{ key?: string; value?: string; secret?: boolean }> : [];
      return rows.flatMap((item) => [item.key ?? "", item.secret ? "" : item.value ?? ""]);
    }
    return [node.text ?? "", ...(node.content?.flatMap((child) => collectText(child)) ?? [])];
  }

  if (!selectedId || !payload || !editor) {
    return <section className="editor empty-editor"><h1>Select a page</h1></section>;
  }

  const savePending = saveState === "error" || saveState === "saving";
  return (
    <section className={`editor notes-editor font-${payload.font_style ?? "sans"}`}>
      <div className="breadcrumb">Workspace <span>/</span> Pages <span>/</span> {payload.title}</div>
      <div className="page-title-row">
        <button className="icon-button" onClick={() => setPayload({ ...payload, icon: payload.icon ? null : "📄" })}>{payload.icon ?? "＋"}</button>
        <input className="page-title" value={payload.title} onChange={(event) => setPayload({ ...payload, title: event.target.value })} />
        <button className="reveal-all" onClick={() => setRevealed((value) => !value)}>{revealed ? "Mask secrets" : "Reveal secrets"}</button>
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
            {(["write", "preview"] as const).map((view) => <button key={view} role="tab" aria-selected={mode === view} className={mode === view ? "active" : ""} onClick={() => setMode(view)}>{view[0].toUpperCase() + view.slice(1)}</button>)}
          </div>
          <div className="note-toolbar">
            <button title="Bold (Ctrl/Cmd+B)" onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleBold().run()}><strong>B</strong></button>
            <button title="Italic (Ctrl/Cmd+I)" onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></button>
            <button title="Inline code" onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleCode().run()}>{"</>"}</button>
            <button title="Link selected text" onMouseDown={(event) => event.preventDefault()} onClick={addLink}>Link</button>
            <button title="Mark selected text secret (Ctrl/Cmd+Shift+S)" onMouseDown={(event) => event.preventDefault()} onClick={toggleSecretMark}>Secret</button>
            <button onMouseDown={(event) => event.preventDefault()} onClick={copySelection}>Copy selection</button>
            <button onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().undo().run()}>Undo</button>
            <button onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().redo().run()}>Redo</button>
            <button onClick={() => setInsertMenu((value) => !value)}>＋ Insert</button>
          </div>
        </div>
        <div className={`note-canvas mode-${mode}`}>
          <div className="blocks note-write-pane"><EditorContent editor={editor} /></div>
          {insertMenu && <div className="slash-menu">{insertOptions.map((option) => <button key={option.kind} onClick={() => insert(option.kind)}>{option.label}</button>)}</div>}
          {slashMenu && <div className="slash-menu" role="menu">{insertOptions.map((option) => <button key={option.kind} role="menuitem" onClick={() => insert(option.kind)}>{option.label}</button>)}</div>}
        </div>
        <div className="note-editor-footer">
          <div className="note-footer-left"><span>{wordCount} {wordCount === 1 ? "word" : "words"} · encrypted note</span></div>
          <div className="note-save-controls">
            <span className={`save-status ${saveState}`}><i />{saveState === "saving" ? "Saving securely…" : saveState === "error" ? "Save failed" : "All changes saved"}</span>
            <button className="save-now-button" disabled={!savePending} onClick={saveNow}>{saveState === "error" ? "Retry save" : "Save now"}</button>
          </div>
        </div>
      </div>
      <div className="block-insert-wrap">
        <button className="block-insert-button" onClick={() => setInsertMenu((value) => !value)}>＋ Insert document content</button>
        <span>Type <kbd>/</kbd> for optional inserts · Ctrl/Cmd+Shift+S marks text secret</span>
      </div>
      <EnvDiff />
      <TagsBacklinks />
    </section>
  );
}
