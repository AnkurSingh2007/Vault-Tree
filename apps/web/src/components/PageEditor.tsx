import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { pageDocumentSchema, type PagePayload } from "@vault-tree/crypto";
import { useVaultStore } from "../store/vault";
import { useTreeStore } from "../store/tree";
import { createNode, defaultPayload, updateNode } from "../lib/nodes";
import { documentExtensions } from "./documentExtensions";
import { TemplatesMenu } from "./TemplatesMenu";
import { VaultHome } from "./VaultHome";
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

const STARTER_CHIPS: Array<{ kind: InsertKind; icon: string; label: string }> = [
  { kind: "subscriptions", icon: "💳", label: "Subscriptions (Gmail)" },
  { kind: "secret-field", icon: "🔐", label: "Secret field" },
  { kind: "env", icon: "{}", label: ".env block" },
  { kind: "key-value", icon: "≡", label: "Key / value" },
  { kind: "table", icon: "⊞", label: "Table" },
  { kind: "callout", icon: "💡", label: "Callout" },
  { kind: "toggle", icon: "▸", label: "Toggle" }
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

  const [creatingPage, setCreatingPage] = useState(false);
  const [createError, setCreateError] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [showFormatBar, setShowFormatBar] = useState(true);
  const [fullWidth, setFullWidth] = useState(() => localStorage.getItem("vault-tree.page-width") !== "centered");
  const [insertMenu, setInsertMenu] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [toolbarLinkOpen, setToolbarLinkOpen] = useState(false);
  const [toolbarLinkUrl, setToolbarLinkUrl] = useState("");
  const [slashState, setSlashState] = useState<SlashState>(EMPTY_SLASH);
  const [revealed, setRevealed] = useState(false);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [editorTick, setEditorTick] = useState(0);

  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef(false);
  const pendingSaves = useRef(new Map<string, { dek: CryptoKey; row: NonNullable<typeof row>; payload: PagePayload }>());
  const saveWaiters = useRef<Array<{ resolve: () => void; reject: (error: Error) => void }>>([]);
  const writePaneRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const insertPopoverRef = useRef<HTMLDivElement | null>(null);
  const iconPopoverRef = useRef<HTMLDivElement | null>(null);
  const coverPopoverRef = useRef<HTMLDivElement | null>(null);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);

  const setPayload = useCallback((next: PagePayload) => {
    if (!row || !dek || useVaultStore.getState().dek !== dek) return;
    upsertRow(row, next);
    setSaveState("saving");
    pendingSaves.current.set(row.id, { dek, row, payload: next });
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushSave, 800);
  }, [dek, row, upsertRow]);

  const editor = useEditor({
    injectCSS: false,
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
    if (saveInFlight.current || pendingSaves.current.size === 0) return;
    const job = pendingSaves.current.values().next().value;
    if (!job) return;
    if (useVaultStore.getState().dek !== job.dek) {
      pendingSaves.current.clear();
      saveWaiters.current.splice(0).forEach(waiter => waiter.reject(new Error("Vault locked before pending changes synced.")));
      return;
    }
    let failed = false;
    pendingSaves.current.delete(job.row.id);
    saveInFlight.current = true;
    const latestRow = useTreeStore.getState().rows.find((item) => item.id === job.row.id) ?? job.row;
    void updateNode(job.dek, latestRow, job.payload)
      .then((updated) => {
        if (useVaultStore.getState().dek !== job.dek) return;
        const latest = pendingSaves.current.get(job.row.id);
        upsertRow(updated, latest?.payload ?? job.payload);
        if (pendingSaves.current.size === 0) {
          setSaveState("saved");
          saveWaiters.current.splice(0).forEach((waiter) => waiter.resolve());
        }
      })
      .catch(() => {
        if (useVaultStore.getState().dek !== job.dek) return;
        failed = true;
        // Do not replace a more recent edit for this page or lose another page's pending save.
        if (!pendingSaves.current.has(job.row.id)) pendingSaves.current.set(job.row.id, job);
        setSaveState("error");
        saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Pending page changes could not be saved.")));
      })
      .finally(() => {
        saveInFlight.current = false;
        if (!failed && pendingSaves.current.size > 0 && saveTimer.current === null && useVaultStore.getState().dek === job.dek)
          saveTimer.current = window.setTimeout(flushSave, 0);
      });
  }

  function saveNow() {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (pendingSaves.current.size > 0) setSaveState("saving");
    flushSave();
  }

  useEffect(() => {
    const requestSave = (event: Event) => {
      const request = event as CustomEvent<{ resolve: () => void; reject: (error: Error) => void }>;
      if (pendingSaves.current.size === 0 && !saveInFlight.current) request.detail.resolve();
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
    pendingSaves.current.clear();
    saveWaiters.current.splice(0).forEach((waiter) => waiter.reject(new Error("Editor closed before pending changes could be saved.")));
  }, []);

  useEffect(() => {
    if (pendingSaves.current.size > 0) {
      setSaveState("saving");
      flushSave();
    }
    setRevealed(false);
    setSlashState(EMPTY_SLASH);
    setInsertMenu(false);
    setIconPickerOpen(false);
    setCoverPickerOpen(false);
    setPageMenuOpen(false);
    setAddingTag(false);
    setToolbarLinkOpen(false);
  }, [selectedId]);

  useEffect(() => {
    editor?.setEditable(mode === "write");
  }, [editor, mode]);

  useEffect(() => {
    const dom = editor?.view.dom;
    dom?.classList.toggle("secrets-revealed", revealed);
    dom?.dispatchEvent(new CustomEvent("vault:reveal", { detail: revealed }));
  }, [editor, revealed]);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [payload?.title, selectedId, fullWidth]);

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
    if (!insertMenu && !iconPickerOpen && !coverPickerOpen && !pageMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (insertMenu && !insertPopoverRef.current?.contains(target)) setInsertMenu(false);
      if (iconPickerOpen && !iconPopoverRef.current?.contains(target)) setIconPickerOpen(false);
      if (coverPickerOpen && !coverPopoverRef.current?.contains(target)) setCoverPickerOpen(false);
      if (pageMenuOpen && !pageMenuRef.current?.contains(target)) setPageMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setInsertMenu(false);
        setIconPickerOpen(false);
        setCoverPickerOpen(false);
        setPageMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [insertMenu, iconPickerOpen, coverPickerOpen, pageMenuOpen]);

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

  const { wordCount, isBlankDocument } = useMemo(() => {
    const content = payload?.content.content ?? [];
    const text = content.flatMap((node) => collectText(node)).join(" ");
    const normalized = text.trim();
    const words = normalized ? normalized.split(/\s+/).length : 0;
    const onlyEmptyParagraph = content.length <= 1 && content.every((n) => n.type === "paragraph" && (!n.content || n.content.length === 0));
    return { wordCount: words, isBlankDocument: onlyEmptyParagraph };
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

  function addTag(event: FormEvent) {
    event.preventDefault();
    if (!payload) return;
    const cleaned = tagDraft.trim().replace(/^#/, "");
    if (cleaned && !payload.tags.includes(cleaned)) {
      setPayload({ ...payload, tags: [...payload.tags, cleaned] });
    }
    setTagDraft("");
    setAddingTag(false);
  }

  function removeTag(tag: string) {
    if (!payload) return;
    setPayload({ ...payload, tags: payload.tags.filter((item) => item !== tag) });
  }

  function toggleFullWidth() {
    setFullWidth((prev) => {
      const next = !prev;
      localStorage.setItem("vault-tree.page-width", next ? "full" : "centered");
      return next;
    });
  }

  async function createFirstPage() {
    if (!dek || !userId || creatingPage) return;
    setCreatingPage(true);
    setCreateError("");
    try {
      const initial = defaultPayload("Untitled");
      const created = await createNode(dek, userId, null, initial);
      if (useVaultStore.getState().dek !== dek) return;
      upsertRow(created, initial);
      useTreeStore.getState().setSelected(created.id);
    } catch {
      setCreateError("Could not create the page. Check your connection and try again.");
    } finally { setCreatingPage(false); }
  }

  if (!selectedId || !payload || !editor) {
    return <VaultHome onCreate={() => void createFirstPage()} busy={creatingPage} error={createError} saveState={saveState} onRetrySave={saveNow} />;
  }

  const savePending = saveState === "error" || saveState === "saving";
  const inTable = editor.isActive("table");

  return (
    <section className={`editor notes-editor ${fullWidth ? "is-full-width" : "is-centered"} font-${payload.font_style ?? "sans"}`}>
      {/* Compact single-row Page Header Bar */}
      <div className="page-bar">
        <nav className="breadcrumb" aria-label="Page path">
          <span className="breadcrumb-root">Private ledger</span>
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

        <div className="page-bar-actions">
          <button
            type="button"
            className={`save-pill ${saveState}`}
            disabled={!savePending}
            onClick={saveNow}
            title={saveState === "error" ? "Click to retry saving" : "All edits encrypted and synced"}
          >
            <i />
            <span>{saveState === "saving" ? "Saving…" : saveState === "error" ? "Retry save" : `Saved · ${wordCount}w`}</span>
          </button>

          <button
            type="button"
            className={`vault-reveal-pill ${revealed ? "revealed" : ""}`}
            aria-pressed={revealed}
            title="Reveal or mask all secrets on this page (Ctrl/Cmd+Shift+R)"
            onClick={() => setRevealed((value) => !value)}
          >
            {revealed ? "🔓 Mask page" : "🔒 Reveal page"}
          </button>

          <button
            type="button"
            className={`page-icon-pill ${payload.favorite ? "active" : ""}`}
            aria-pressed={Boolean(payload.favorite)}
            aria-label={payload.favorite ? "Remove from Favorites" : "Add to Favorites"}
            title={payload.favorite ? "Starred" : "Star page"}
            onClick={() => setPayload({ ...payload, favorite: !payload.favorite })}
          >
            {payload.favorite ? "★" : "☆"}
          </button>

          <button
            type="button"
            className={`page-icon-pill ${showFormatBar ? "active" : ""}`}
            aria-pressed={showFormatBar}
            title="Toggle formatting bar"
            onClick={() => setShowFormatBar((v) => !v)}
          >
            Aa
          </button>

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

          <div className="popover-anchor" ref={pageMenuRef}>
            <button
              type="button"
              className="page-icon-pill"
              aria-label="Page options, templates, and export"
              aria-expanded={pageMenuOpen}
              onClick={() => setPageMenuOpen((v) => !v)}
            >
              ⋯
            </button>
            {pageMenuOpen && (
              <div className="page-options-popover" role="dialog" aria-label="Page options">
                <div className="page-options-section">
                  <span className="page-options-label">Typography</span>
                  <div className="page-options-segmented">
                    {(["sans", "serif", "mono"] as const).map((font) => (
                      <button
                        key={font}
                        type="button"
                        className={(payload.font_style ?? "sans") === font ? "active" : ""}
                        onClick={() => setPayload({ ...payload, font_style: font })}
                      >
                        {font === "sans" ? "Sans" : font === "serif" ? "Serif" : "Mono"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="page-options-section">
                  <label className="page-options-switch">
                    <span>Full width page</span>
                    <input type="checkbox" checked={fullWidth} onChange={toggleFullWidth} />
                  </label>
                </div>

                <div className="page-options-section">
                  <span className="page-options-label">Outline ({headings.length})</span>
                  {headings.length === 0 ? (
                    <p className="page-options-muted">Add headings to navigate long pages.</p>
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
                            setPageMenuOpen(false);
                          }}
                        >
                          {h.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="page-options-actions">
                  <TemplatesMenu />
                  <ExportImport />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Full-bleed Notion Cover Banner */}
      {payload.cover_color && (
        <div className="page-cover-banner" style={{ background: payload.cover_color }}>
          <div className="page-cover-actions">
            <button type="button" onClick={() => setCoverPickerOpen((v) => !v)}>Change cover</button>
            <button type="button" onClick={() => setPayload({ ...payload, cover_color: null })}>Remove</button>
          </div>
        </div>
      )}

      {/* Calm Document Container */}
      <div className="page-sheet">
        <div className="ledger-folio"><span>VAULT TREE <i/> PRIVATE RECORD</span><span className="ledger-seal" aria-hidden="true" /></div>
        {/* Page properties */}
        <div className="page-hover-strip">
          {!payload.icon && (
            <button type="button" className="ghost-chip" onClick={() => setIconPickerOpen(true)}>
              ☺ Add icon
            </button>
          )}
          <div className="popover-anchor" ref={coverPopoverRef}>
            {!payload.cover_color && (
              <button type="button" className="ghost-chip" onClick={() => setCoverPickerOpen((v) => !v)}>
                ◫ Add cover
              </button>
            )}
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
          {!addingTag && (
            <button type="button" className="ghost-chip" onClick={() => setAddingTag(true)}>
              # Add tag
            </button>
          )}
        </div>

        <div className="page-title-row">
          {(payload.icon || iconPickerOpen) && (
            <div className="popover-anchor" ref={iconPopoverRef}>
              <button
                type="button"
                className="icon-button"
                aria-label="Choose page icon"
                aria-expanded={iconPickerOpen}
                onClick={() => setIconPickerOpen((v) => !v)}
              >
                {payload.icon ?? "📄"}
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
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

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
        </div>

        {(payload.tags.length > 0 || addingTag) && (
          <div className="inline-tags-row">
            {payload.tags.map((tag) => (
              <span key={tag} className="inline-tag-chip">
                #{tag}
                <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => removeTag(tag)}>×</button>
              </span>
            ))}
            {addingTag && (
              <form onSubmit={addTag} className="inline-tag-form">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onBlur={() => {
                    if (!tagDraft.trim()) setAddingTag(false);
                  }}
                  placeholder="Tag name…"
                  aria-label="New tag name"
                  autoFocus
                />
                <button type="submit">Add</button>
              </form>
            )}
          </div>
        )}

        {/* Single-row collapsible formatting strip (horizontally scrollable on mobile) */}
        {mode === "write" && showFormatBar && (
          <div className="notion-format-strip">
            <div className="note-toolbar" role="toolbar" aria-label="Formatting tools">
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
                className={editor.isActive("highlight") ? "active" : ""}
                title="Highlight (Ctrl/Cmd+Shift+H)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleMark("highlight").run()}
              >
                <mark className="bubble-hl-preview">H</mark>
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
                1.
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
                  🔗
                </button>
                {toolbarLinkOpen && (
                  <form className="toolbar-link-popover" onSubmit={submitToolbarLink}>
                    <input
                      type="url"
                      placeholder="https://..."
                      aria-label="Link URL"
                      value={toolbarLinkUrl}
                      onChange={(event) => setToolbarLinkUrl(event.target.value)}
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
              <span className="toolbar-separator" />
              <button
                type="button"
                title="Undo"
                disabled={!editor.can().undo()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().undo().run()}
              >
                ↶
              </button>
              <button
                type="button"
                title="Redo"
                disabled={!editor.can().redo()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().redo().run()}
              >
                ↷
              </button>
              <div className="popover-anchor" ref={insertPopoverRef}>
                <button
                  type="button"
                  className="toolbar-insert-btn"
                  aria-expanded={insertMenu}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setInsertMenu((value) => !value)}
                >
                  ＋ Block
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

            {inTable && (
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
                  Header
                </button>
                <button type="button" className="danger" onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().deleteTable().run()}>
                  Delete
                </button>
              </div>
            )}
          </div>
        )}

        {/* Seamless Notion Canvas */}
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

        {/* High-trust Vault quick-insert strip when starting a blank page */}
        {mode === "write" && isBlankDocument && (
          <div className="vault-starter-strip">
            <div className="vault-starter-assurance">
              <span aria-hidden="true">🛡</span>
              <span>
                End-to-end encrypted in your browser with AES-256-GCM before syncing. Type <kbd>/</kbd> anywhere or start with:
              </span>
            </div>
            <div className="vault-starter-chips">
              {STARTER_CHIPS.map((chip) => (
                <button key={chip.kind} type="button" onClick={() => insert(chip.kind)}>
                  <span aria-hidden="true">{chip.icon}</span> {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <details className="page-connections-details">
          <summary>Connections, tags &amp; environment diff</summary>
          <EnvDiff />
          <TagsBacklinks />
        </details>
      </div>
    </section>
  );
}
