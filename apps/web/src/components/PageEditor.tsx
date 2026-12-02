import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { pageDocumentSchema, type PagePayload } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode, defaultPayload, updateNode } from "../lib/nodes";
import { documentExtensions } from "./documentExtensions";
import { TemplatesMenu } from "./TemplatesMenu";
import { TagsBacklinks } from "./TagsBacklinks";
import { EnvDiff } from "./EnvDiff";
import { ExportImport } from "./ExportImport";
import { EDITOR_COMMANDS, applyInsertCommand, type InsertKind } from "./editor/commands";
import { SlashMenu, detectSlashCommand, type SlashState } from "./editor/SlashMenu";
import { SelectionToolbar } from "./editor/SelectionToolbar";
import { BlockHandle } from "./editor/BlockHandle";

const ICON_CHOICES = [
  "📄", "📝", "🔐", "🔑", "🛡", "🗝",
  "🐙", "☁", "⚡", "⚙", "🧪", "📦",
  "💡", "📌", "📚", "✅", "🏦", "✉",
  "⑂", "🚀", "🧭", "🌐", "🧩", "★"
];

const COVER_PRESETS: Array<{ label: string; value: string }> = [
  { label: "Terracotta", value: "linear-gradient(135deg, #e36b43 0%, #f1a87e 100%)" },
  { label: "Forest", value: "linear-gradient(135deg, #1e4238 0%, #4b7f64 100%)" },
  { label: "Ocean", value: "linear-gradient(135deg, #154d63 0%, #2a939c 100%)" },
  { label: "Slate", value: "linear-gradient(135deg, #273142 0%, #526d9c 100%)" },
  { label: "Dusk", value: "linear-gradient(135deg, #432c51 0%, #8f5c7e 100%)" },
  { label: "Obsidian", value: "linear-gradient(135deg, #16181d 0%, #343b46 100%)" }
];

const EMPTY_SLASH: SlashState = { open: false, query: "", range: null, coords: null };

export function PageEditor() {
  const selectedId = useTreeStore((state) => state.selectedId);
  const rows = useTreeStore((state) => state.rows);
  const payloads = useTreeStore((state) => state.payloads);
  const payload = selectedId ? payloads.get(selectedId) : undefined;
  const row = selectedId ? rows.find((item) => item.id === selectedId) : undefined;
  const dek = useVaultStore((state) => state.dek);
  const userId = useVaultStore((state) => state.userId);
  const upsertRow = useTreeStore((state) => state.upsertRow);

  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [insertMenu, setInsertMenu] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [toolbarLinkOpen, setToolbarLinkOpen] = useState(false);
  const [toolbarLinkUrl, setToolbarLinkUrl] = useState("");
  const [slashState, setSlashState] = useState<SlashState>(EMPTY_SLASH);
  const [revealed, setRevealed] = useState(false);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [editorTick, setEditorTick] = useState(0);

  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef(false);
  const pendingSave = useRef<{ dek: CryptoKey; row: NonNullable<typeof row>; payload: PagePayload } | null>(null);
  const saveWaiters = useRef<Array<{ resolve: () => void; reject: (error: Error) => void }>>([]);
  const writePaneRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const insertPopoverRef = useRef<HTMLDivElement | null>(null);
  const iconPopoverRef = useRef<HTMLDivElement | null>(null);
  const coverPopoverRef = useRef<HTMLDivElement | null>(null);
  const outlinePopoverRef = useRef<HTMLDivElement | null>(null);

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
    editorProps: {
      attributes: {
        class: "tiptap-document",
        "aria-label": "Page body"
      }
    },
    onUpdate: ({ editor: currentEditor }) => {
      setEditorTick((t) => t + 1);
      if (!selectedId) return;
      const current = useTreeStore.getState().payloads.get(selectedId);
      if (!current) return;
      setPayload({ ...current, content: pageDocumentSchema.parse(currentEditor.getJSON()) });
      setSlashState(detectSlashCommand(currentEditor));
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      setEditorTick((t) => t + 1);
      setSlashState((prev) => (prev.open ? detectSlashCommand(currentEditor) : prev));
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
    setSlashState(EMPTY_SLASH);
    setInsertMenu(false);
    setIconPickerOpen(false);
    setCoverPickerOpen(false);
    setOutlineOpen(false);
    setToolbarLinkOpen(false);
  }, [selectedId]);

  useEffect(() => {
    editor?.setEditable(mode === "write");
  }, [editor, mode]);

  useEffect(() => {
    editor?.view.dom.classList.toggle("secrets-revealed", revealed);
  }, [editor, revealed]);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [payload?.title, selectedId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && !event.shiftKey) {
        event.preventDefault();
        saveNow();
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        setRevealed((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  useEffect(() => {
    if (!insertMenu && !iconPickerOpen && !coverPickerOpen && !outlineOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (insertMenu && !insertPopoverRef.current?.contains(target)) setInsertMenu(false);
      if (iconPickerOpen && !iconPopoverRef.current?.contains(target)) setIconPickerOpen(false);
      if (coverPickerOpen && !coverPopoverRef.current?.contains(target)) setCoverPickerOpen(false);
      if (outlineOpen && !outlinePopoverRef.current?.contains(target)) setOutlineOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setInsertMenu(false);
        setIconPickerOpen(false);
        setCoverPickerOpen(false);
        setOutlineOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [insertMenu, iconPickerOpen, coverPickerOpen, outlineOpen]);

  const breadcrumbChain = useMemo(() => {
    if (!selectedId) return [];
    const byId = new Map(rows.map((item) => [item.id, item]));
    const chain: Array<{ id: string; title: string; icon: string | null }> = [];
    let cursor: string | null = selectedId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = byId.get(cursor);
      const p = payloads.get(cursor);
      if (!node || !p) break;
      chain.unshift({ id: node.id, title: p.title || "Untitled", icon: p.icon });
      cursor = node.parent_id;
    }
    return chain;
  }, [selectedId, rows, payloads]);

  const headings = useMemo(() => {
    if (!editor) return [];
    const list: Array<{ pos: number; level: number; text: string }> = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.textContent.trim()) {
        list.push({
          pos,
          level: Number(node.attrs.level ?? 2),
          text: node.textContent.trim()
        });
      }
    });
    return list;
  }, [editor, editorTick, selectedId]);

  const { wordCount, charCount, readingMinutes } = useMemo(() => {
    const text = payload?.content.content.flatMap((node) => collectText(node)).join(" ") ?? "";
    const normalized = text.trim();
    const words = normalized ? normalized.split(/\s+/).length : 0;
    return {
      wordCount: words,
      charCount: normalized.length,
      readingMinutes: Math.max(1, Math.ceil(words / 200))
    };
  }, [payload]);

  function collectText(node: PagePayload["content"]["content"][number]): string[] {
    if (node.marks?.some((mark) => mark.type === "secret")) return [];
    if (node.type === "secretField") return [String(node.attrs?.label ?? "")];
    if (node.type === "environmentBlock" || node.type === "keyValueTable") {
      const envRows = Array.isArray(node.attrs?.rows)
        ? (node.attrs.rows as Array<{ key?: string; value?: string; secret?: boolean }>)
        : [];
      return envRows.flatMap((item) => [item.key ?? "", item.secret ? "" : item.value ?? ""]);
    }
    if (node.type === "toggle") {
      return [String(node.attrs?.title ?? ""), ...(node.content?.flatMap((child) => collectText(child)) ?? [])];
    }
    return [node.text ?? "", ...(node.content?.flatMap((child) => collectText(child)) ?? [])];
  }

  function insert(kind: InsertKind) {
    if (!editor) return;
    applyInsertCommand(editor, kind);
    setInsertMenu(false);
  }

  function submitToolbarLink(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const trimmed = toolbarLinkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
    } else {
      try {
        const parsed = new URL(trimmed.includes("://") || trimmed.startsWith("mailto:") ? trimmed : `https://${trimmed}`);
        if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
          editor.chain().focus().extendMarkRange("link").setLink({ href: parsed.href }).run();
        }
      } catch {
        // Ignore invalid URL.
      }
    }
    setToolbarLinkOpen(false);
  }

  function copySelection() {
    const selection = editor?.state.selection;
    if (!selection || selection.empty) return;
    void navigator.clipboard.writeText(selection.content().content.textBetween(0, selection.content().content.size, "\n"));
  }

  async function createFirstPage() {
    if (!dek || !userId) return;
    const created = await createNode(dek, userId, null, defaultPayload("Welcome to Vault Tree"));
    const p = defaultPayload("Welcome to Vault Tree");
    upsertRow(created, p);
    useTreeStore.getState().setSelected(created.id);
  }

  if (!selectedId || !payload || !editor) {
    return (
      <section className="editor empty-editor">
        <div className="empty-editor-card">
          <span className="empty-editor-glyph" aria-hidden="true">⌑</span>
          <h1>{rows.length === 0 ? "Your encrypted workspace is ready" : "Select a page to start writing"}</h1>
          <p>
            {rows.length === 0
              ? "Create your first page to organize docs, projects, .env secrets, and structured tables — all encrypted on your device."
              : "Pick a page from the sidebar, press Ctrl/Cmd + K to jump anywhere, or create a new page."}
          </p>
          <div className="empty-editor-actions">
            <button type="button" className="settings-primary" onClick={() => void createFirstPage()}>
              ＋ Create a page
            </button>
            <TemplatesMenu />
          </div>
        </div>
      </section>
    );
  }

  const savePending = saveState === "error" || saveState === "saving";
  const inTable = editor.isActive("table");

  return (
    <section className={`editor notes-editor font-${payload.font_style ?? "sans"}`}>
      {payload.cover_color && (
        <div className="page-cover-banner" style={{ background: payload.cover_color }}>
          <div className="page-cover-actions">
            <button type="button" onClick={() => setCoverPickerOpen((v) => !v)}>Change cover</button>
            <button type="button" onClick={() => setPayload({ ...payload, cover_color: null })}>Remove</button>
          </div>
        </div>
      )}

      <div className="page-top-meta-bar">
        <nav className="breadcrumb" aria-label="Page path">
          <span>Workspace</span>
          {breadcrumbChain.map((item, idx) => (
            <span key={item.id} className="breadcrumb-segment">
              <span aria-hidden="true">/</span>
              {idx === breadcrumbChain.length - 1 ? (
                <strong className="breadcrumb-current">{item.icon ? `${item.icon} ` : ""}{item.title}</strong>
              ) : (
                <button type="button" onClick={() => useTreeStore.getState().setSelected(item.id)}>
                  {item.icon ? `${item.icon} ` : ""}{item.title}
                </button>
              )}
            </span>
          ))}
        </nav>

        <div className="page-header-quick-actions">
          <button
            type="button"
            className={`page-action-pill ${payload.favorite ? "active" : ""}`}
            aria-pressed={Boolean(payload.favorite)}
            title={payload.favorite ? "Remove from Favorites" : "Add to Favorites"}
            onClick={() => setPayload({ ...payload, favorite: !payload.favorite })}
          >
            {payload.favorite ? "★ Starred" : "☆ Star"}
          </button>

          <div className="popover-anchor" ref={coverPopoverRef}>
            <button
              type="button"
              className="page-action-pill"
              aria-expanded={coverPickerOpen}
              onClick={() => setCoverPickerOpen((v) => !v)}
            >
              {payload.cover_color ? "Cover" : "＋ Cover"}
            </button>
            {coverPickerOpen && (
              <div className="cover-picker-popover" role="dialog" aria-label="Choose page cover">
                <div className="cover-swatch-grid">
                  {COVER_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="cover-swatch"
                      title={preset.label}
                      aria-label={`${preset.label} cover`}
                      style={{ background: preset.value }}
                      onClick={() => {
                        setPayload({ ...payload, cover_color: preset.value });
                        setCoverPickerOpen(false);
                      }}
                    />
                  ))}
                </div>
                {payload.cover_color && (
                  <button
                    type="button"
                    className="cover-remove-btn"
                    onClick={() => {
                      setPayload({ ...payload, cover_color: null });
                      setCoverPickerOpen(false);
                    }}
                  >
                    Remove cover
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="popover-anchor" ref={outlinePopoverRef}>
            <button
              type="button"
              className="page-action-pill"
              aria-expanded={outlineOpen}
              onClick={() => setOutlineOpen((v) => !v)}
            >
              Outline ({headings.length})
            </button>
            {outlineOpen && (
              <div className="outline-popover" role="region" aria-label="Document outline">
                <strong>Table of contents</strong>
                {headings.length === 0 ? (
                  <p>Add H1, H2, or H3 headings to build a live outline.</p>
                ) : (
                  <div className="outline-list">
                    {headings.map((h, i) => (
                      <button
                        key={`${h.pos}-${i}`}
                        type="button"
                        className={`outline-item level-${h.level}`}
                        onClick={() => {
                          editor.chain().focus().setTextSelection(h.pos + 1).run();
                          const dom = editor.view.nodeDOM(h.pos);
                          if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: "smooth", block: "center" });
                          setOutlineOpen(false);
                        }}
                      >
                        {h.text}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="page-title-row">
        <div className="popover-anchor" ref={iconPopoverRef}>
          <button
            type="button"
            className="icon-button"
            aria-label="Choose page icon"
            aria-expanded={iconPickerOpen}
            onClick={() => setIconPickerOpen((v) => !v)}
          >
            {payload.icon ?? "＋"}
          </button>
          {iconPickerOpen && (
            <div className="icon-picker-popover" role="dialog" aria-label="Page icon picker">
              <div className="icon-picker-grid">
                {ICON_CHOICES.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      setPayload({ ...payload, icon: emoji });
                      setIconPickerOpen(false);
                    }}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="icon-picker-footer">
                <input
                  type="text"
                  maxLength={8}
                  placeholder="Custom emoji…"
                  aria-label="Custom icon"
                  value={payload.icon ?? ""}
                  onChange={(event) => setPayload({ ...payload, icon: event.target.value || null })}
                />
                {payload.icon && (
                  <button
                    type="button"
                    onClick={() => {
                      setPayload({ ...payload, icon: null });
                      setIconPickerOpen(false);
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <textarea
          ref={titleRef}
          rows={1}
          aria-label="Page title"
          className="page-title"
          placeholder="Untitled"
          value={payload.title}
          onChange={(event) => setPayload({ ...payload, title: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              editor.commands.focus("start");
            }
          }}
        />

        <div className="page-title-controls">
          <button
            type="button"
            className={`reveal-all ${revealed ? "active" : ""}`}
            aria-pressed={revealed}
            title="Toggle secret reveal (Ctrl/Cmd+Shift+R)"
            onClick={() => setRevealed((value) => !value)}
          >
            {revealed ? "Mask secrets" : "Reveal secrets"}
          </button>
          <TemplatesMenu />
          <ExportImport />
        </div>
      </div>

      <div className="note-meta-fields">
        <label className="note-meta-field">
          <span>SUBJECT / TAGS</span>
          <input
            value={payload.tags.join(", ")}
            onChange={(event) =>
              setPayload({
                ...payload,
                tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean)
              })
            }
            placeholder="Add tags separated by commas (e.g. prod, auth, aws)"
          />
        </label>
        <label className="note-meta-field font-select">
          <span>FONT STYLE</span>
          <select
            value={payload.font_style ?? "sans"}
            onChange={(event) => setPayload({ ...payload, font_style: event.target.value as "sans" | "serif" | "mono" })}
          >
            <option value="sans">Default Sans-Serif</option>
            <option value="serif">Editorial Serif</option>
            <option value="mono">Reading Mono</option>
          </select>
        </label>
      </div>

      <div className="note-workspace">
        <div className="note-toolbar-row">
          <div className="note-toolbar-top">
            <div className="note-mode-tabs" role="tablist" aria-label="Editor mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "write"}
                className={mode === "write" ? "active" : ""}
                onClick={() => setMode("write")}
              >
                Write
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "preview"}
                className={mode === "preview" ? "active" : ""}
                onClick={() => setMode("preview")}
              >
                Read
              </button>
            </div>
            <span className="note-toolbar-hint">
              Type <kbd>/</kbd> for blocks · Select text to format · <kbd>Ctrl+Shift+S</kbd> marks secret
            </span>
          </div>

          {mode === "write" && (
            <div className="note-toolbar" role="toolbar" aria-label="Formatting and block tools">
              <button
                type="button"
                className={editor.isActive("heading", { level: 1 }) ? "active" : ""}
                title="Heading 1"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              >
                H1
              </button>
              <button
                type="button"
                className={editor.isActive("heading", { level: 2 }) ? "active" : ""}
                title="Heading 2"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              >
                H2
              </button>
              <button
                type="button"
                className={editor.isActive("heading", { level: 3 }) ? "active" : ""}
                title="Heading 3"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
              >
                H3
              </button>
              <span className="toolbar-separator" />
              <button
                type="button"
                className={editor.isActive("bold") ? "active" : ""}
                title="Bold (Ctrl/Cmd+B)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                <strong>B</strong>
              </button>
              <button
                type="button"
                className={editor.isActive("italic") ? "active" : ""}
                title="Italic (Ctrl/Cmd+I)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                <em>I</em>
              </button>
              <button
                type="button"
                className={editor.isActive("underline") ? "active" : ""}
                title="Underline (Ctrl/Cmd+U)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleMark("underline").run()}
              >
                <u>U</u>
              </button>
              <button
                type="button"
                className={editor.isActive("strike") ? "active" : ""}
                title="Strikethrough"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleStrike().run()}
              >
                <s>S</s>
              </button>
              <button
                type="button"
                className={editor.isActive("code") ? "active" : ""}
                title="Inline code"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleCode().run()}
              >
                {"</>"}
              </button>
              <button
                type="button"
                className={`toolbar-highlight ${editor.isActive("highlight") ? "active" : ""}`}
                title="Highlight (Ctrl/Cmd+Shift+H)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleMark("highlight").run()}
              >
                Highlight
              </button>
              <span className="toolbar-separator" />
              <button
                type="button"
                className={editor.isActive("bulletList") ? "active" : ""}
                title="Bulleted list"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                • List
              </button>
              <button
                type="button"
                className={editor.isActive("orderedList") ? "active" : ""}
                title="Numbered list"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
              >
                1. List
              </button>
              <button
                type="button"
                className={editor.isActive("taskList") ? "active" : ""}
                title="To-do checklist"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
              >
                ☑ Todo
              </button>
              <span className="toolbar-separator" />
              <div className="popover-anchor">
                <button
                  type="button"
                  className={editor.isActive("link") ? "active" : ""}
                  title="Link selected text"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setToolbarLinkUrl(String(editor.getAttributes("link").href ?? ""));
                    setToolbarLinkOpen((v) => !v);
                  }}
                >
                  Link
                </button>
                {toolbarLinkOpen && (
                  <form className="toolbar-link-popover" onSubmit={submitToolbarLink}>
                    <input
                      type="url"
                      placeholder="https://..."
                      aria-label="Link URL"
                      value={toolbarLinkUrl}
                      onChange={(e) => setToolbarLinkUrl(e.target.value)}
                      autoFocus
                    />
                    <button type="submit">Apply</button>
                    <button type="button" onClick={() => setToolbarLinkOpen(false)}>Cancel</button>
                  </form>
                )}
              </div>
              <button
                type="button"
                className={`toolbar-secret ${editor.isActive("secret") ? "active" : ""}`}
                title="Mark selected text secret (Ctrl/Cmd+Shift+S)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleMark("secret").run()}
              >
                🔒 Secret
              </button>
              <button
                type="button"
                title="Copy selected text"
                onMouseDown={(e) => e.preventDefault()}
                onClick={copySelection}
              >
                Copy
              </button>
              <span className="toolbar-separator" />
              <button
                type="button"
                title="Undo (Ctrl/Cmd+Z)"
                disabled={!editor.can().undo()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().undo().run()}
              >
                ↶ Undo
              </button>
              <button
                type="button"
                title="Redo (Ctrl/Cmd+Shift+Z)"
                disabled={!editor.can().redo()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().redo().run()}
              >
                ↷ Redo
              </button>
              <div className="popover-anchor" ref={insertPopoverRef}>
                <button
                  type="button"
                  className="toolbar-insert-btn"
                  aria-expanded={insertMenu}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setInsertMenu((value) => !value)}
                >
                  ＋ Insert
                </button>
                {insertMenu && (
                  <div className="block-insert-menu" role="menu" aria-label="Insert block">
                    {EDITOR_COMMANDS.map((option) => (
                      <button
                        key={option.kind}
                        type="button"
                        role="menuitem"
                        onClick={() => insert(option.kind)}
                      >
                        <span aria-hidden="true">{option.badge}</span>
                        <span>{option.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === "write" && inTable && (
            <div className="table-context-bar" role="toolbar" aria-label="Table controls">
              <span>Table:</span>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().addRowBefore().run()}>
                + Row ↑
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().addRowAfter().run()}>
                + Row ↓
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().deleteRow().run()}>
                - Row
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().addColumnBefore().run()}>
                + Col ←
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().addColumnAfter().run()}>
                + Col →
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().deleteColumn().run()}>
                - Col
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
                Header row
              </button>
              <button type="button" className="danger" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().deleteTable().run()}>
                Delete table
              </button>
            </div>
          )}
        </div>

        <div
          className={`note-canvas mode-${mode}`}
          onClick={(event) => {
            if (mode === "write" && event.target === event.currentTarget) {
              editor.commands.focus("end");
            }
          }}
        >
          <div className="blocks note-write-pane" ref={writePaneRef}>
            <BlockHandle editor={editor} containerRef={writePaneRef} />
            <EditorContent editor={editor} />
          </div>
          <SelectionToolbar editor={editor} />
          <SlashMenu editor={editor} state={slashState} onClose={() => setSlashState(EMPTY_SLASH)} />
        </div>

        <div className="note-editor-footer">
          <div className="note-footer-left">
            <span>
              {wordCount} {wordCount === 1 ? "word" : "words"} · {charCount} chars · {readingMinutes} min read
            </span>
          </div>
          <div className="note-save-controls">
            <span className={`save-status ${saveState}`} role="status">
              <i />
              {saveState === "saving" ? "Saving securely…" : saveState === "error" ? "Save failed" : "All changes saved"}
            </span>
            <button type="button" className="save-now-button" disabled={!savePending} onClick={saveNow}>
              {saveState === "error" ? "Retry save" : "Save now"}
            </button>
          </div>
        </div>
      </div>

      <div className="block-insert-wrap">
        <button
          type="button"
          className="block-insert-button"
          onClick={() => {
            editor.chain().focus("end").insertContent({ type: "paragraph", content: [{ type: "text", text: "/" }] }).run();
          }}
        >
          ＋ Insert block
        </button>
        <span>
          Markdown shortcuts: <kbd>#</kbd> heading, <kbd>[]</kbd> todo, <kbd>&gt;&gt;</kbd> toggle, <kbd>!&gt;</kbd> callout, <kbd>```</kbd> code, <kbd>Ctrl+S</kbd> save
        </span>
      </div>

      <EnvDiff />
      <TagsBacklinks />
    </section>
  );
}
