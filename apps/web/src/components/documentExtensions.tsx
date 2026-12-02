import { Extension, Mark, Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { useState } from "react";
import { useTreeStore } from "../store/tree";

type AttributeMap = Record<string, unknown>;

function jsonAttribute(key: string) {
  return {
    default: [] as unknown[],
    parseHTML: (element: HTMLElement) => {
      try {
        const value = element.getAttribute(`data-${key}`);
        return value ? JSON.parse(value) : [];
      } catch {
        return [];
      }
    },
    renderHTML: (attributes: AttributeMap) => ({ [`data-${key}`]: JSON.stringify(attributes[key] ?? []) })
  };
}

function InlinePropertyView({ node, updateAttributes }: NodeViewProps) {
  const [revealed, setRevealed] = useState(false);
  const label = String(node.attrs.label ?? "");
  const value = String(node.attrs.value ?? "");
  const secret = Boolean(node.attrs.secret);

  return (
    <NodeViewWrapper className="document-property" contentEditable={false}>
      <input aria-label="Field label" value={label} placeholder="Label" onChange={(event) => updateAttributes({ label: event.target.value })} />
      <input
        aria-label="Field value"
        type={secret && !revealed ? "password" : "text"}
        value={value}
        placeholder="Value"
        onChange={(event) => updateAttributes({ value: event.target.value })}
      />
      {secret && <button type="button" onClick={() => setRevealed((current) => !current)}>{revealed ? "Hide" : "Reveal"}</button>}
      {value && <button type="button" onClick={() => void navigator.clipboard.writeText(value)}>Copy</button>}
    </NodeViewWrapper>
  );
}

function RowsNodeView({ node, updateAttributes }: NodeViewProps) {
  const [revealedRows, setRevealedRows] = useState<Set<number>>(new Set());
  const rows = Array.isArray(node.attrs.rows) ? node.attrs.rows as Array<{ key?: string; value?: string; secret?: boolean }> : [];
  const environment = node.type.name === "environmentBlock";

  function updateRow(index: number, patch: Partial<(typeof rows)[number]>) {
    updateAttributes({ rows: rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row) });
  }

  return (
    <NodeViewWrapper className="document-row-node" contentEditable={false}>
      {rows.map((row, index) => (
        <div className="document-row" key={index}>
          <input aria-label={environment ? "Variable name" : "Key"} value={row.key ?? ""} placeholder={environment ? "VARIABLE" : "Key"} onChange={(event) => updateRow(index, { key: event.target.value })} />
          <input aria-label="Value" type={row.secret && !revealedRows.has(index) ? "password" : "text"} value={row.value ?? ""} placeholder="Value" onChange={(event) => updateRow(index, { value: event.target.value })} />
          {row.secret && <button type="button" onClick={() => setRevealedRows((current) => {
            const next = new Set(current);
            next.has(index) ? next.delete(index) : next.add(index);
            return next;
          })}>{revealedRows.has(index) ? "Hide" : "Reveal"}</button>}
          {!environment && <label><input aria-label="Secret value" type="checkbox" checked={Boolean(row.secret)} onChange={(event) => updateRow(index, { secret: event.target.checked })} /> Secret</label>}
          <button type="button" onClick={() => updateAttributes({ rows: rows.filter((_, rowIndex) => rowIndex !== index) })}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => updateAttributes({ rows: [...rows, { key: "", value: "", secret: environment }] })}>
        Add {environment ? "variable" : "row"}
      </button>
    </NodeViewWrapper>
  );
}

function PageLinkView({ node, updateAttributes }: NodeViewProps) {
  const rows = useTreeStore((state) => state.rows);
  const payloads = useTreeStore((state) => state.payloads);
  const pageId = String(node.attrs.pageId ?? "");
  return (
    <NodeViewWrapper className="document-page-link" contentEditable={false}>
      <label>Page reference
        <select value={pageId} onChange={(event) => updateAttributes({ pageId: event.target.value })}>
          <option value="">Choose a page…</option>
          {rows.map((row) => <option key={row.id} value={row.id}>{payloads.get(row.id)?.title ?? "Untitled"}</option>)}
        </select>
      </label>
      {pageId && <button type="button" onClick={() => useTreeStore.getState().setSelected(pageId)}>Open page ↗</button>}
    </NodeViewWrapper>
  );
}

function propertyNode(name: string, attrs: AttributeMap) {
  return Node.create({
    name,
    group: "block",
    atom: true,
    selectable: true,
    addAttributes: () => Object.fromEntries(Object.entries(attrs).map(([key, value]) => [key, {
      default: value,
      parseHTML: (element: HTMLElement) => {
        const attribute = element.getAttribute(`data-${key}`);
        if (attribute === null) return value;
        return typeof value === "boolean" ? attribute === "true" : attribute;
      },
      renderHTML: (attributes: AttributeMap) => ({ [`data-${key}`]: String(attributes[key] ?? value) })
    }])),
    parseHTML: () => [{ tag: `div[data-node-type="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": name })],
    addNodeView: () => ReactNodeViewRenderer(InlinePropertyView)
  });
}

const SecretField = propertyNode("secretField", { label: "", value: "", secret: true });
const Property = propertyNode("property", { kind: "text", label: "", value: "", secret: false });

const EnvironmentBlock = Node.create({
  name: "environmentBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({
    rows: jsonAttribute("rows"),
    language: { default: "dotenv", parseHTML: (element: HTMLElement) => element.getAttribute("data-language") ?? "dotenv", renderHTML: (attributes: AttributeMap) => ({ "data-language": attributes.language }) },
    code: { default: "", parseHTML: (element: HTMLElement) => element.getAttribute("data-code") ?? "", renderHTML: (attributes: AttributeMap) => ({ "data-code": attributes.code }) }
  }),
  parseHTML: () => [{ tag: 'div[data-node-type="environmentBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "environmentBlock" })],
  addNodeView: () => ReactNodeViewRenderer(RowsNodeView)
});

const KeyValueTable = Node.create({
  name: "keyValueTable",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ rows: jsonAttribute("rows") }),
  parseHTML: () => [{ tag: 'div[data-node-type="keyValueTable"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "keyValueTable" })],
  addNodeView: () => ReactNodeViewRenderer(RowsNodeView)
});

const PageLink = Node.create({
  name: "pageLink",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({
    pageId: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-page-id") ?? "",
      renderHTML: (attributes: AttributeMap) => ({ "data-page-id": attributes.pageId })
    }
  }),
  parseHTML: () => [{ tag: 'div[data-node-type="pageLink"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "pageLink" })],
  addNodeView: () => ReactNodeViewRenderer(PageLinkView)
});

const Secret = Mark.create({
  name: "secret",
  inclusive: false,
  parseHTML: () => [{ tag: "span[data-secret-mark]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-secret-mark": "true", class: "secret-mark" }), 0],
  addKeyboardShortcuts() {
    return { "Mod-Shift-s": () => this.editor.commands.toggleMark(this.name) };
  }
});

const TrailingNode = Extension.create({
  name: "trailingNode",
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction: (transactions, _oldState, state) => {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        const last = state.doc.lastChild;
        if (last?.type.name === "paragraph" && last.content.size === 0) return null;
        const paragraph = state.schema.nodes.paragraph;
        if (!paragraph) return null;
        return state.tr.insert(state.doc.content.size, paragraph.create());
      }
    })];
  },
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { state, view } = this.editor;
        const { selection } = state;
        if (!selection.empty || selection.$from.parentOffset !== 0 || !selection.$from.parent.isTextblock) return false;
        const boundary = selection.$from.before();
        const previous = state.doc.resolve(boundary).nodeBefore;
        if (!previous?.isAtom || !["secretField", "property", "environmentBlock", "keyValueTable", "pageLink"].includes(previous.type.name)) return false;
        const from = boundary - previous.nodeSize;
        const transaction = state.tr.delete(from, boundary);
        transaction.setSelection(TextSelection.near(transaction.doc.resolve(from)));
        view.dispatch(transaction);
        return true;
      }
    };
  }
});

const SafePaste = Extension.create({
  name: "safePaste",
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        transformPastedHTML(html) {
          const parsed = new DOMParser().parseFromString(html, "text/html");
          parsed.querySelectorAll("script,style,iframe,object,embed,link,meta,img,svg,video,audio,source").forEach((element) => element.remove());
          parsed.body.querySelectorAll("*").forEach((element) => {
            for (const attribute of [...element.attributes]) {
              const name = attribute.name.toLowerCase();
              if (name.startsWith("on") || name === "style" || name === "src" || name === "srcset") element.removeAttribute(attribute.name);
            }
            if (element instanceof HTMLAnchorElement) {
              const href = element.getAttribute("href");
              if (href) {
                try {
                  const url = new URL(href, window.location.href);
                  if (!["http:", "https:", "mailto:"].includes(url.protocol)) element.removeAttribute("href");
                } catch {
                  element.removeAttribute("href");
                }
              }
            }
          });
          return parsed.body.innerHTML;
        }
      }
    })];
  }
});

export const documentExtensions = [
  StarterKit,
  Placeholder.configure({ placeholder: "Start writing…" }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Link.configure({ openOnClick: false, protocols: ["http", "https", "mailto"] }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  SecretField,
  Property,
  EnvironmentBlock,
  KeyValueTable,
  PageLink,
  TrailingNode,
  SafePaste
];
