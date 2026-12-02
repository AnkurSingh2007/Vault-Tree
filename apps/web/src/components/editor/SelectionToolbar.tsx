import { FormEvent, useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";
import { applyInsertCommand, type InsertKind } from "./commands";

interface SelectionToolbarProps {
  editor: Editor;
}

const TURN_INTO_OPTIONS: Array<{ kind: InsertKind; label: string }> = [
  { kind: "text", label: "Text" },
  { kind: "h1", label: "Heading 1" },
  { kind: "h2", label: "Heading 2" },
  { kind: "h3", label: "Heading 3" },
  { kind: "bullet", label: "Bulleted list" },
  { kind: "numbered", label: "Numbered list" },
  { kind: "checklist", label: "To-do list" },
  { kind: "quote", label: "Quote" },
  { kind: "code", label: "Code block" }
];

export function SelectionToolbar({ editor }: SelectionToolbarProps) {
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [turnOpen, setTurnOpen] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    const updatePosition = () => {
      setTick((t) => t + 1);
      const { state, view } = editor;
      const { selection } = state;
      if (
        !editor.isEditable
        || selection.empty
        || editor.isActive("codeBlock")
        || "node" in selection
      ) {
        setCoords(null);
        setLinkOpen(false);
        setTurnOpen(false);
        return;
      }

      const start = view.coordsAtPos(selection.from);
      const end = view.coordsAtPos(selection.to);
      const centerX = (start.left + end.right) / 2;
      const barWidth = Math.min(410, window.innerWidth - 20);
      const left = Math.max(10, Math.min(centerX - barWidth / 2, window.innerWidth - barWidth - 10));
      const top = Math.max(58, Math.min(start.top, end.top) - 48);
      setCoords({ left, top });
    };

    editor.on("selectionUpdate", updatePosition);
    editor.on("transaction", updatePosition);
    window.addEventListener("resize", updatePosition);
    return () => {
      editor.off("selectionUpdate", updatePosition);
      editor.off("transaction", updatePosition);
      window.removeEventListener("resize", updatePosition);
    };
  }, [editor]);

  if (!coords) return null;

  function applyLink(event: FormEvent) {
    event.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
    } else {
      try {
        const parsed = new URL(trimmed.includes("://") || trimmed.startsWith("mailto:") ? trimmed : `https://${trimmed}`);
        if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
          editor.chain().focus().extendMarkRange("link").setLink({ href: parsed.href }).run();
        }
      } catch {
        // Ignore malformed URL.
      }
    }
    setLinkOpen(false);
  }

  return (
    <div
      className="notion-bubble-menu"
      role="toolbar"
      aria-label="Text formatting"
      style={{ left: coords.left, top: coords.top }}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
    >
      <div className="notion-bubble-turn">
        <button
          type="button"
          className="notion-bubble-turn-btn"
          aria-expanded={turnOpen}
          onClick={() => { setTurnOpen((v) => !v); setLinkOpen(false); }}
        >
          Turn into ▾
        </button>
        {turnOpen && (
          <div className="notion-bubble-dropdown" role="menu">
            {TURN_INTO_OPTIONS.map((opt) => (
              <button
                key={opt.kind}
                type="button"
                role="menuitem"
                onClick={() => {
                  applyInsertCommand(editor, opt.kind);
                  setTurnOpen(false);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <span className="notion-bubble-sep" />

      <button
        type="button"
        className={editor.isActive("bold") ? "active" : ""}
        aria-pressed={editor.isActive("bold")}
        title="Bold (Ctrl/Cmd+B)"
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <strong>B</strong>
      </button>
      <button
        type="button"
        className={editor.isActive("italic") ? "active" : ""}
        aria-pressed={editor.isActive("italic")}
        title="Italic (Ctrl/Cmd+I)"
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <em>I</em>
      </button>
      <button
        type="button"
        className={editor.isActive("underline") ? "active" : ""}
        aria-pressed={editor.isActive("underline")}
        title="Underline (Ctrl/Cmd+U)"
        onClick={() => editor.chain().focus().toggleMark("underline").run()}
      >
        <u>U</u>
      </button>
      <button
        type="button"
        className={editor.isActive("strike") ? "active" : ""}
        aria-pressed={editor.isActive("strike")}
        title="Strikethrough"
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <s>S</s>
      </button>
      <button
        type="button"
        className={editor.isActive("code") ? "active" : ""}
        aria-pressed={editor.isActive("code")}
        title="Inline code"
        onClick={() => editor.chain().focus().toggleCode().run()}
      >
        {"</>"}
      </button>
      <button
        type="button"
        className={editor.isActive("highlight") ? "active" : ""}
        aria-pressed={editor.isActive("highlight")}
        title="Highlight (Ctrl/Cmd+Shift+H)"
        onClick={() => editor.chain().focus().toggleMark("highlight").run()}
      >
        <mark className="bubble-hl-preview">H</mark>
      </button>
      <button
        type="button"
        className={editor.isActive("link") ? "active" : ""}
        aria-pressed={editor.isActive("link")}
        title="Add or edit link"
        onClick={() => {
          const existing = String(editor.getAttributes("link").href ?? "");
          setLinkUrl(existing);
          setLinkOpen((v) => !v);
          setTurnOpen(false);
        }}
      >
        🔗
      </button>
      <button
        type="button"
        className={`bubble-secret-btn ${editor.isActive("secret") ? "active" : ""}`}
        aria-pressed={editor.isActive("secret")}
        title="Mark selected text secret (Ctrl/Cmd+Shift+S)"
        onClick={() => editor.chain().focus().toggleMark("secret").run()}
      >
        🔒 Secret
      </button>

      {linkOpen && (
        <form className="notion-link-popover" onSubmit={applyLink}>
          <input
            type="url"
            placeholder="https://example.com"
            aria-label="Link URL"
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
            autoFocus
          />
          <button type="submit">Apply</button>
          {editor.isActive("link") && (
            <button
              type="button"
              onClick={() => {
                editor.chain().focus().unsetLink().run();
                setLinkOpen(false);
              }}
            >
              Unlink
            </button>
          )}
        </form>
      )}
    </div>
  );
}
