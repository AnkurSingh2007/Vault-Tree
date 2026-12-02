import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { applyInsertCommand, type InsertKind } from "./commands";

interface BlockHandleProps {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

interface ActiveBlockInfo {
  pos: number;
  nodeSize: number;
  top: number;
  typeName: string;
}

const TURN_BLOCKS: Array<{ kind: InsertKind; label: string }> = [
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

export function BlockHandle({ editor, containerRef }: BlockHandleProps) {
  const [block, setBlock] = useState<ActiveBlockInfo | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [turnOpen, setTurnOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const findBlockAtCoords = (clientY: number) => {
      if (!editor.isEditable || editor.isDestroyed) return;
      const doc = editor.state.doc;
      const containerRect = container.getBoundingClientRect();
      let pos = 0;
      let matched: ActiveBlockInfo | null = null;
      for (let i = 0; i < doc.childCount; i++) {
        const child = doc.child(i);
        const dom = editor.view.nodeDOM(pos);
        if (dom instanceof HTMLElement) {
          const rect = dom.getBoundingClientRect();
          if (clientY >= rect.top - 6 && clientY <= rect.bottom + 6) {
            matched = {
              pos,
              nodeSize: child.nodeSize,
              top: rect.top - containerRect.top,
              typeName: child.type.name
            };
            break;
          }
        }
        pos += child.nodeSize;
      }
      if (matched) setBlock(matched);
    };

    const onMouseMove = (event: MouseEvent) => {
      if (menuOpen) return;
      findBlockAtCoords(event.clientY);
    };

    const onSelectionUpdate = () => {
      if (menuOpen || !editor.isEditable) return;
      try {
        const { $from } = editor.state.selection;
        if ($from.depth < 1) return;
        const pos = $from.before(1);
        const child = editor.state.doc.nodeAt(pos);
        const dom = editor.view.nodeDOM(pos);
        if (child && dom instanceof HTMLElement) {
          const containerRect = container.getBoundingClientRect();
          const rect = dom.getBoundingClientRect();
          setBlock({
            pos,
            nodeSize: child.nodeSize,
            top: rect.top - containerRect.top,
            typeName: child.type.name
          });
        }
      } catch {
        // Ignore transient positions during updates.
      }
    };

    container.addEventListener("mousemove", onMouseMove);
    editor.on("selectionUpdate", onSelectionUpdate);
    return () => {
      container.removeEventListener("mousemove", onMouseMove);
      editor.off("selectionUpdate", onSelectionUpdate);
    };
  }, [editor, containerRef, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
        setTurnOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setTurnOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (!block || !editor.isEditable) return null;

  function insertBelow() {
    if (!block) return;
    const insertPos = block.pos + block.nodeSize;
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, { type: "paragraph", content: [{ type: "text", text: "/" }] })
      .setTextSelection(insertPos + 2)
      .run();
  }

  function moveBlock(direction: -1 | 1) {
    if (!block) return;
    const doc = editor.state.doc;
    const children: Array<{ pos: number; node: ReturnType<typeof doc.child> }> = [];
    let cursor = 0;
    for (let i = 0; i < doc.childCount; i++) {
      const child = doc.child(i);
      children.push({ pos: cursor, node: child });
      cursor += child.nodeSize;
    }
    const idx = children.findIndex((item) => item.pos === block.pos);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= children.length) return;

    const current = children[idx];
    const swap = children[targetIdx];
    const tr = editor.state.tr;
    if (direction === -1) {
      tr.delete(current.pos, current.pos + current.node.nodeSize);
      tr.insert(swap.pos, current.node);
      tr.setSelection(TextSelection.near(tr.doc.resolve(swap.pos + 1)));
    } else {
      const afterSwap = swap.pos + swap.node.nodeSize;
      tr.insert(afterSwap, current.node);
      tr.delete(current.pos, current.pos + current.node.nodeSize);
      tr.setSelection(TextSelection.near(tr.doc.resolve(afterSwap - current.node.nodeSize + 1)));
    }
    editor.view.dispatch(tr);
    setMenuOpen(false);
  }

  function duplicateBlock() {
    if (!block) return;
    const node = editor.state.doc.nodeAt(block.pos);
    if (!node) return;
    const insertPos = block.pos + block.nodeSize;
    const tr = editor.state.tr.insert(insertPos, node.copy(node.content));
    editor.view.dispatch(tr);
    setMenuOpen(false);
  }

  function deleteBlock() {
    if (!block) return;
    const tr = editor.state.tr.delete(block.pos, block.pos + block.nodeSize);
    editor.view.dispatch(tr);
    setMenuOpen(false);
    setBlock(null);
  }

  function copyBlockText() {
    if (!block) return;
    const node = editor.state.doc.nodeAt(block.pos);
    if (node) void navigator.clipboard.writeText(node.textContent);
    setMenuOpen(false);
  }

  function turnBlockInto(kind: InsertKind) {
    if (!block) return;
    editor.chain().focus().setTextSelection(block.pos + 1).run();
    applyInsertCommand(editor, kind);
    setTurnOpen(false);
    setMenuOpen(false);
  }

  return (
    <div
      className="notion-block-gutter"
      style={{ top: Math.max(0, block.top + 2) }}
      contentEditable={false}
    >
      <button
        type="button"
        className="gutter-btn"
        aria-label="Add block below"
        title="Click to insert a block below"
        onMouseDown={(event) => event.preventDefault()}
        onClick={insertBelow}
      >
        ＋
      </button>
      <button
        type="button"
        className="gutter-btn gutter-drag"
        aria-label="Block options"
        aria-expanded={menuOpen}
        title="Block options"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setMenuOpen((v) => !v)}
      >
        ⋮⋮
      </button>

      {menuOpen && (
        <div ref={menuRef} className="notion-block-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => setTurnOpen((v) => !v)}>
            Turn into ▸
          </button>
          {turnOpen && (
            <div className="notion-block-submenu">
              {TURN_BLOCKS.map((item) => (
                <button key={item.kind} type="button" onClick={() => turnBlockInto(item.kind)}>
                  {item.label}
                </button>
              ))}
            </div>
          )}
          <button type="button" role="menuitem" onClick={() => moveBlock(-1)}>Move up</button>
          <button type="button" role="menuitem" onClick={() => moveBlock(1)}>Move down</button>
          <button type="button" role="menuitem" onClick={duplicateBlock}>Duplicate</button>
          <button type="button" role="menuitem" onClick={copyBlockText}>Copy text</button>
          <button type="button" role="menuitem" className="danger" onClick={deleteBlock}>Delete block</button>
        </div>
      )}
    </div>
  );
}
