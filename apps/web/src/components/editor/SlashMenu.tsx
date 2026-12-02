import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { slashKeyHandlerRef } from "../documentExtensions";
import { applyInsertCommand, EDITOR_COMMANDS, type CommandItem, type InsertKind } from "./commands";

export interface SlashState {
  open: boolean;
  query: string;
  range: { from: number; to: number } | null;
  coords: { left: number; top: number; bottom: number } | null;
}

interface SlashMenuProps {
  editor: Editor;
  state: SlashState;
  onClose: () => void;
}

export function SlashMenu({ editor, state, onClose }: SlashMenuProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = state.query.trim().toLowerCase();
    if (!q) return EDITOR_COMMANDS;
    return EDITOR_COMMANDS.filter((item) =>
      item.label.toLowerCase().includes(q)
      || item.description.toLowerCase().includes(q)
      || item.keywords.some((kw) => kw.includes(q))
    );
  }, [state.query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [state.query, state.open]);

  function pick(item: CommandItem) {
    applyInsertCommand(editor, item.kind, state.range ?? undefined);
    onClose();
  }

  useEffect(() => {
    if (!state.open) {
      slashKeyHandlerRef.current = null;
      return;
    }

    slashKeyHandlerRef.current = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        if (filtered.length === 0) return false;
        event.preventDefault();
        pick(filtered[Math.min(selectedIndex, filtered.length - 1)]);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return true;
      }
      return false;
    };

    return () => {
      slashKeyHandlerRef.current = null;
    };
  }, [state.open, filtered, selectedIndex, editor, state.range]);

  useEffect(() => {
    if (!state.open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [state.open, onClose]);

  useEffect(() => {
    const active = menuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!state.open || !state.coords) return null;

  const menuWidth = Math.min(310, window.innerWidth - 24);
  const estimatedHeight = 320;
  const placeAbove = state.coords.bottom + estimatedHeight > window.innerHeight - 16 && state.coords.top > estimatedHeight;
  const left = Math.max(12, Math.min(state.coords.left, window.innerWidth - menuWidth - 12));
  const top = placeAbove
    ? Math.max(12, state.coords.top - estimatedHeight - 6)
    : Math.min(window.innerHeight - 160, state.coords.bottom + 6);

  const grouped = new Map<CommandItem["category"], Array<{ item: CommandItem; flatIndex: number }>>();
  filtered.forEach((item, idx) => {
    grouped.set(item.category, [...(grouped.get(item.category) ?? []), { item, flatIndex: idx }]);
  });

  return (
    <div
      ref={menuRef}
      className="notion-slash-menu"
      role="listbox"
      aria-label="Insert block"
      style={{ left, top, width: menuWidth }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {filtered.length === 0 ? (
        <div className="notion-slash-empty">No blocks match &ldquo;{state.query}&rdquo;</div>
      ) : (
        Array.from(grouped.entries()).map(([category, items]) => (
          <div key={category} className="notion-slash-group">
            <div className="notion-slash-heading">{category}</div>
            {items.map(({ item, flatIndex }) => {
              const active = flatIndex === selectedIndex;
              return (
                <button
                  key={item.kind}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`notion-slash-item ${active ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIndex(flatIndex)}
                  onClick={() => pick(item)}
                >
                  <span className="notion-slash-badge" aria-hidden="true">{item.badge}</span>
                  <span className="notion-slash-copy">
                    <strong>{item.label}</strong>
                    <small>{item.description}</small>
                  </span>
                  {item.shortcut && <kbd>{item.shortcut}</kbd>}
                </button>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}

export function detectSlashCommand(editor: Editor): SlashState {
  const { selection } = editor.state;
  if (!selection.empty || editor.isActive("codeBlock")) {
    return { open: false, query: "", range: null, coords: null };
  }
  const { $from } = selection;
  if (!$from.parent.isTextblock) {
    return { open: false, query: "", range: null, coords: null };
  }
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
  const match = textBefore.match(/(?:^|\s)\/([a-z0-9_-]*)$/i);
  if (!match) {
    return { open: false, query: "", range: null, coords: null };
  }
  const slashOffsetInMatch = match[0].lastIndexOf("/");
  const from = selection.from - (match[0].length - slashOffsetInMatch);
  const to = selection.from;
  const coords = editor.view.coordsAtPos(from);
  return {
    open: true,
    query: match[1] ?? "",
    range: { from, to },
    coords: { left: coords.left, top: coords.top, bottom: coords.bottom }
  };
}

export function insertFromToolbar(editor: Editor, kind: InsertKind) {
  applyInsertCommand(editor, kind);
}
