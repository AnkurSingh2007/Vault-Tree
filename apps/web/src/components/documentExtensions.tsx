import {
  Extension,
  InputRule,
  Mark,
  Node,
  markInputRule,
  mergeAttributes,
  textblockTypeInputRule,
  wrappingInputRule
} from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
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
import { useEffect, useState } from "react";
import { useTreeStore } from "../store/tree";
import { SubscriptionBlockView } from "./editor/SubscriptionBlockView";

type AttributeMap = Record<string, unknown>;

export type SlashKeyHandler = (event: KeyboardEvent) => boolean;

export const slashKeyHandlerRef: { current: SlashKeyHandler | null } = { current: null };

function generateStrongSecret(length = 24): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_";
  const random = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(random, (value) => alphabet[value % alphabet.length]).join("");
}

function copyWithFeedback(text: string, onCopied: () => void) {
  if (!text) return;
  void navigator.clipboard.writeText(text).then(onCopied).catch(() => {});
}

function isSafeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (["http:", "https:", "mailto:"].includes(parsed.protocol)) return parsed.href;
    return null;
  } catch {
    return null;
  }
}

function parseDotEnv(raw: string): Array<{ key: string; value: string; secret: boolean }> {
  const rows: Array<{ key: string; value: string; secret: boolean }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = withoutExport.slice(0, eqIndex).trim();
    let value = withoutExport.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    const lowerKey = key.toLowerCase();
    const looksPublic = lowerKey === "port" || lowerKey === "node_env" || lowerKey === "env" || lowerKey.startsWith("public_");
    rows.push({ key, value, secret: !looksPublic });
  }
  return rows;
}

function formatDotEnv(rows: Array<{ key?: string; value?: string }>): string {
  return rows
    .filter((row) => (row.key ?? "").trim().length > 0)
    .map((row) => {
      const value = row.value ?? "";
      const needsQuotes = /[\s#"']/.test(value);
      return `${row.key ?? ""}=${needsQuotes ? JSON.stringify(value) : value}`;
    })
    .join("\n");
}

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

function InlinePropertyView({ node, updateAttributes, editor }: NodeViewProps) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const label = String(node.attrs.label ?? "");
  const value = String(node.attrs.value ?? "");
  const secret = Boolean(node.attrs.secret);
  const kind = String(node.attrs.kind ?? (secret ? "secret" : "text"));
  const safeHref = kind === "url" ? isSafeExternalUrl(value) : null;
  useEffect(() => {
    const dom = editor.view.dom;
    const change = (event: Event) => setRevealed(Boolean((event as CustomEvent<boolean>).detail));
    dom.addEventListener("vault:reveal", change);
    return () => dom.removeEventListener("vault:reveal", change);
  }, [editor]);

  function triggerCopied() {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <NodeViewWrapper className="document-property" contentEditable={false}>
      <select
        aria-label="Field type"
        className="document-property-kind"
        value={kind}
        onChange={(event) => {
          const nextKind = event.target.value;
          updateAttributes({ kind: nextKind, secret: nextKind === "secret" });
        }}
      >
        <option value="secret">Secret</option>
        <option value="text">Text</option>
        <option value="url">URL</option>
        <option value="email">Email</option>
        <option value="date">Date</option>
      </select>
      <input
        aria-label="Field label"
        value={label}
        placeholder="Label"
        onChange={(event) => updateAttributes({ label: event.target.value })}
      />
      {secret && !revealed ? (
        <button className="ledger-mask" type="button" aria-label="Reveal field to edit" onClick={() => setRevealed(true)}>
          <span aria-hidden="true">{value ? "••••••••" : "—"}</span><small>{value ? "Protected" : "Set value"}</small>
        </button>
      ) : <input
        aria-label="Field value"
        autoComplete="off"
        spellCheck={false}
        type={kind === "date" ? "date" : kind === "email" ? "email" : "text"}
        value={value}
        placeholder={kind === "url" ? "https://..." : kind === "email" ? "name@domain.com" : "Value"}
        onChange={(event) => updateAttributes({ value: event.target.value })}
      />}
      <div className="document-property-actions">
        {secret && (
          <button
            type="button"
            title="Generate strong random secret"
            onClick={() => updateAttributes({ value: generateStrongSecret() })}
          >
            Generate
          </button>
        )}
        {secret && (
          <button type="button" onClick={() => setRevealed((current) => !current)}>
            {revealed ? "Hide" : "Reveal"}
          </button>
        )}
        {safeHref && (
          <a className="document-property-open" href={safeHref} target="_blank" rel="noopener noreferrer">
            Open ↗
          </a>
        )}
        {value && (
          <button type="button" onClick={() => copyWithFeedback(value, triggerCopied)}>
            {copied ? "Copied!" : "Copy"}
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

function RowsNodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const [revealedRows, setRevealedRows] = useState<Set<number>>(new Set());

  const [rawMode, setRawMode] = useState(false);
  const [rawDraft, setRawDraft] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const rows = Array.isArray(node.attrs.rows)
    ? (node.attrs.rows as Array<{ key?: string; value?: string; secret?: boolean }>)
    : [];
  const environment = node.type.name === "environmentBlock";
  const allRevealed = rows.some(row => row.secret) && rows.every((row, index) => !row.secret || revealedRows.has(index));
  useEffect(() => {
    const dom = editor.view.dom;
    const change = (event: Event) => {
      setRevealedRows(Boolean((event as CustomEvent<boolean>).detail) ? new Set(rows.map((_, index) => index)) : new Set());
      setRawMode(false);
      setRawDraft("");
    };
    dom.addEventListener("vault:reveal", change);
    return () => dom.removeEventListener("vault:reveal", change);
  }, [editor, rows]);

  function updateRow(index: number, patch: Partial<(typeof rows)[number]>) {
    updateAttributes({ rows: rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)) });
  }

  function markCopied(key: string) {
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1500);
  }

  function enterRawMode() {
    setRawDraft(formatDotEnv(rows));
    setRawMode(true);
  }

  function applyRawEnv() {
    updateAttributes({ rows: parseDotEnv(rawDraft) });
    setRawMode(false);
    setRawDraft("");
    setRevealedRows(new Set());
  }

  return (
    <NodeViewWrapper className={`document-row-node ${environment ? "ledger-environment" : "ledger-pairs"}`} contentEditable={false}>
      <div className="document-row-header">
        <div className="ledger-heading">
          <span className="ledger-block-glyph" aria-hidden="true">{environment ? "{}" : "≡"}</span>
          <div><strong>{environment ? "Environment" : "Key / value"}</strong>
          <span className="document-row-badge">{environment ? ".env" : "Private record"} · {rows.length} {rows.length === 1 ? "entry" : "entries"}</span></div>
        </div>
        <div className="document-row-header-actions">
          {environment && (
            <button type="button" onClick={() => (rawMode ? applyRawEnv() : enterRawMode())}>
              {rawMode ? "Apply .env" : "Paste / Raw .env"}
            </button>
          )}
          {rawMode && (
            <button type="button" onClick={() => { setRawMode(false); setRawDraft(""); }}>
              Cancel
            </button>
          )}
          {rows.some((r) => r.secret) && !rawMode && (
            <button type="button" onClick={() => setRevealedRows(allRevealed ? new Set() : new Set(rows.map((_, index) => index)))}>
              {allRevealed ? "Hide all" : "Reveal all"}
            </button>
          )}
          {rows.length > 0 && (
            <button
              type="button"
              onClick={() => copyWithFeedback(formatDotEnv(rows), () => markCopied("all"))}
            >
              {copiedKey === "all" ? "Copied!" : environment ? "Copy .env" : "Copy all"}
            </button>
          )}
        </div>
      </div>

      {rawMode ? (
        <div className="document-raw-env">
          <textarea
            aria-label="Raw .env content"
            rows={Math.max(4, Math.min(14, rawDraft.split("\n").length + 1))}
            value={rawDraft}
            placeholder={"EXAMPLE_NAME=value\nEXAMPLE_TOKEN=your-value"}
            onChange={(event) => setRawDraft(event.target.value)}
          />
          <small>Paste lines in KEY=VALUE format. Comments (#) and export prefixes are handled automatically.</small>
        </div>
      ) : (
        <>
          {rows.length > 0 && <div className="ledger-column-head" aria-hidden="true"><span>{environment ? "VARIABLE" : "FIELD"}</span><span>VALUE</span><span>CONTROLS</span></div>}
          {rows.map((row, index) => {
            const isRevealed = revealedRows.has(index);
            return (
              <div className="document-row" key={index}>
                <input
                  aria-label={environment ? "Variable name" : "Key"}
                  value={row.key ?? ""}
                  placeholder={environment ? "VARIABLE_NAME" : "Key"}
                  onChange={(event) => updateRow(index, { key: event.target.value })}
                />
                {row.secret && !isRevealed ? (
                  <button type="button" className="ledger-mask" aria-label={`Reveal value for ${row.key || "entry " + (index + 1)}`} onClick={() => setRevealedRows(current => new Set([...current, index]))}>
                    <span aria-hidden="true">{row.value ? "••••••••" : "—"}</span><small>{row.value ? "Protected" : "Set value"}</small>
                  </button>
                ) : <input
                  aria-label="Value"
                  autoComplete="off"
                  spellCheck={false}
                  type="text"
                  value={row.value ?? ""}
                  placeholder="Value"
                  onChange={(event) => updateRow(index, { value: event.target.value })}
                />}
                <div className="ledger-row-actions">
                {row.secret && (
                  <button
                    type="button"
                    aria-pressed={isRevealed}
                    onClick={() =>
                      setRevealedRows((current) => {
                        const next = new Set(current);
                        if (next.has(index)) next.delete(index);
                        else next.add(index);
                        return next;
                      })
                    }
                  >
                    {isRevealed ? "Hide" : "Reveal"}
                  </button>
                )}
                {row.value && (
                  <button type="button" onClick={() => copyWithFeedback(row.value ?? "", () => markCopied(`row-${index}`))}>
                    {copiedKey === `row-${index}` ? "Copied!" : "Copy"}
                  </button>
                )}
                <label>
                  <input
                    aria-label="Secret value"
                    type="checkbox"
                    checked={Boolean(row.secret)}
                    onChange={(event) => { setRevealedRows(current => { const next = new Set(current); next.delete(index); return next; }); updateRow(index, { secret: event.target.checked }); }}
                  />
                  Secret
                </label>
                <button
                  type="button"
                  aria-label="Remove entry"
                  onClick={() => { setRevealedRows(new Set()); updateAttributes({ rows: rows.filter((_, rowIndex) => rowIndex !== index) }); }}
                >
                  ×
                </button>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            className="document-row-add"
            onClick={() => updateAttributes({ rows: [...rows, { key: "", value: "", secret: environment }] })}
          >
            ＋ Add {environment ? "variable" : "row"}
          </button>
        </>
      )}
    </NodeViewWrapper>
  );
}

function PageLinkView({ node, updateAttributes }: NodeViewProps) {
  const rows = useTreeStore((state) => state.rows);
  const payloads = useTreeStore((state) => state.payloads);
  const pageId = String(node.attrs.pageId ?? "");
  const linkedPayload = pageId ? payloads.get(pageId) : undefined;

  return (
    <NodeViewWrapper className="document-page-link" contentEditable={false}>
      <div className="document-page-link-row">
        <span className="document-page-link-icon" aria-hidden="true">{linkedPayload?.icon ?? "↗"}</span>
        <select
          aria-label="Linked page"
          value={pageId}
          onChange={(event) => updateAttributes({ pageId: event.target.value })}
        >
          <option value="">Link to a vault page…</option>
          {rows.map((row) => {
            const p = payloads.get(row.id);
            return (
              <option key={row.id} value={row.id}>
                {p?.icon ? `${p.icon} ` : ""}{p?.title || "Untitled"}
              </option>
            );
          })}
        </select>
        {pageId && linkedPayload && (
          <button type="button" onClick={() => useTreeStore.getState().setSelected(pageId)}>
            Open page ↗
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

const CALLOUT_ICONS = ["💡", "⚠️", "🔐", "📌", "✅", "🚨"];
const CALLOUT_TONES = ["neutral", "info", "warn", "danger", "success"] as const;

function CalloutView({ node, updateAttributes }: NodeViewProps) {
  const icon = String(node.attrs.icon ?? "💡");
  const tone = String(node.attrs.tone ?? "neutral");

  function cycleIcon() {
    const idx = CALLOUT_ICONS.indexOf(icon);
    updateAttributes({ icon: CALLOUT_ICONS[(idx + 1) % CALLOUT_ICONS.length] });
  }

  return (
    <NodeViewWrapper className={`document-callout tone-${tone}`}>
      <div className="document-callout-rail" contentEditable={false}>
        <button type="button" className="document-callout-icon" title="Change callout icon" onClick={cycleIcon}>
          {icon}
        </button>
        <select
          aria-label="Callout tone"
          className="document-callout-tone"
          value={tone}
          onChange={(event) => updateAttributes({ tone: event.target.value })}
        >
          {CALLOUT_TONES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>
      <NodeViewContent className="document-callout-body" />
    </NodeViewWrapper>
  );
}

function ToggleView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const title = String(node.attrs.title ?? "");
  const open = node.attrs.open !== false;

  return (
    <NodeViewWrapper className={`document-toggle ${open ? "is-open" : ""}`}>
      <div className="document-toggle-header" contentEditable={false}>
        <button
          type="button"
          className="document-toggle-arrow"
          aria-expanded={open}
          aria-label={open ? "Collapse toggle" : "Expand toggle"}
          onClick={() => updateAttributes({ open: !open })}
        >
          {open ? "▾" : "▸"}
        </button>
        <input
          className="document-toggle-title"
          value={title}
          placeholder="Toggle heading…"
          onChange={(event) => updateAttributes({ title: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (!open) updateAttributes({ open: true });
              const pos = typeof getPos === "function" ? getPos() : null;
              if (typeof pos === "number") {
                editor.chain().focus(pos + 2).run();
              }
            }
          }}
        />
      </div>
      <div className="document-toggle-body" hidden={!open}>
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

function MathBlockView({ node, updateAttributes }: NodeViewProps) {
  const [editing, setEditing] = useState(!String(node.attrs.expression ?? ""));
  const [copied, setCopied] = useState(false);
  const expression = String(node.attrs.expression ?? "");

  return (
    <NodeViewWrapper className="document-math" contentEditable={false}>
      <div className="document-math-header">
        <span>∑ Math / Formula</span>
        <div>
          <button type="button" onClick={() => setEditing((v) => !v)}>
            {editing ? "Done" : "Edit"}
          </button>
          {expression && (
            <button
              type="button"
              onClick={() => copyWithFeedback(expression, () => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              })}
            >
              {copied ? "Copied!" : "Copy"}
            </button>
          )}
        </div>
      </div>
      {editing ? (
        <textarea
          aria-label="Math expression"
          className="document-math-input"
          rows={2}
          value={expression}
          placeholder="E = mc^2 or AES-256-GCM(key, iv, plaintext)"
          onChange={(event) => updateAttributes({ expression: event.target.value })}
        />
      ) : (
        <div className="document-math-preview" onClick={() => setEditing(true)}>
          {expression || "Click to enter expression…"}
        </div>
      )}
    </NodeViewWrapper>
  );
}

const CODE_LANGUAGES = [
  "plaintext",
  "dotenv",
  "typescript",
  "javascript",
  "json",
  "bash",
  "sql",
  "python",
  "yaml",
  "markdown",
  "html",
  "css"
];

function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  const language = String(node.attrs.language ?? "plaintext") || "plaintext";

  return (
    <NodeViewWrapper className="document-code-block">
      <div className="document-code-header" contentEditable={false}>
        <select
          aria-label="Code language"
          value={CODE_LANGUAGES.includes(language) ? language : "plaintext"}
          onChange={(event) => updateAttributes({ language: event.target.value })}
        >
          {CODE_LANGUAGES.map((lang) => (
            <option key={lang} value={lang}>{lang}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => copyWithFeedback(node.textContent, () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })}
        >
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <pre>
        <code>
          <NodeViewContent />
        </code>
      </pre>
    </NodeViewWrapper>
  );
}

function propertyNode(name: string, attrs: AttributeMap) {
  return Node.create({
    name,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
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

const SecretField = propertyNode("secretField", { kind: "secret", label: "", value: "", secret: true });
const Property = propertyNode("property", { kind: "text", label: "", value: "", secret: false });

const EnvironmentBlock = Node.create({
  name: "environmentBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    rows: jsonAttribute("rows"),
    language: {
      default: "dotenv",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-language") ?? "dotenv",
      renderHTML: (attributes: AttributeMap) => ({ "data-language": attributes.language })
    },
    code: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-code") ?? "",
      renderHTML: (attributes: AttributeMap) => ({ "data-code": attributes.code })
    }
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
  draggable: true,
  addAttributes: () => ({ rows: jsonAttribute("rows") }),
  parseHTML: () => [{ tag: 'div[data-node-type="keyValueTable"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "keyValueTable" })],
  addNodeView: () => ReactNodeViewRenderer(RowsNodeView)
});

const SubscriptionTable = Node.create({
  name: "subscriptionTable",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ rows: jsonAttribute("rows") }),
  parseHTML: () => [{ tag: 'div[data-node-type="subscriptionTable"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "subscriptionTable" })],
  addNodeView: () => ReactNodeViewRenderer(SubscriptionBlockView)
});

const PageLink = Node.create({
  name: "pageLink",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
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

const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => ({
    icon: {
      default: "💡",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-icon") ?? "💡",
      renderHTML: (attributes: AttributeMap) => ({ "data-icon": attributes.icon })
    },
    tone: {
      default: "neutral",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-tone") ?? "neutral",
      renderHTML: (attributes: AttributeMap) => ({ "data-tone": attributes.tone })
    }
  }),
  parseHTML: () => [{ tag: 'div[data-node-type="callout"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "callout" }), 0],
  addInputRules() {
    return [wrappingInputRule({ find: /^!>\s$/, type: this.type })];
  },
  addNodeView: () => ReactNodeViewRenderer(CalloutView)
});

const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => ({
    title: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-title") ?? "",
      renderHTML: (attributes: AttributeMap) => ({ "data-title": attributes.title })
    },
    open: {
      default: true,
      parseHTML: (element: HTMLElement) => element.getAttribute("data-open") !== "false",
      renderHTML: (attributes: AttributeMap) => ({ "data-open": String(attributes.open ?? true) })
    }
  }),
  parseHTML: () => [{ tag: 'div[data-node-type="toggle"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "toggle" }), 0],
  addInputRules() {
    return [wrappingInputRule({ find: /^>>\s$/, type: this.type })];
  },
  addNodeView: () => ReactNodeViewRenderer(ToggleView)
});

const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    expression: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-expression") ?? "",
      renderHTML: (attributes: AttributeMap) => ({ "data-expression": attributes.expression })
    }
  }),
  parseHTML: () => [{ tag: 'div[data-node-type="mathBlock"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-node-type": "mathBlock" })],
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ state, range }) => {
          const { tr } = state;
          tr.replaceWith(range.from, range.to, this.type.create({ expression: "" }));
        }
      })
    ];
  },
  addNodeView: () => ReactNodeViewRenderer(MathBlockView)
});

const EnhancedCodeBlock = Node.create({
  name: "codeBlock",
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,
  addAttributes: () => ({
    language: {
      default: "plaintext",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-language") ?? "plaintext",
      renderHTML: (attributes: AttributeMap) => ({ "data-language": attributes.language })
    }
  }),
  parseHTML: () => [{ tag: "pre", preserveWhitespace: "full" }],
  renderHTML: ({ HTMLAttributes }) => ["pre", mergeAttributes(HTMLAttributes), ["code", 0]],
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (!this.editor.isActive("codeBlock")) return false;
        return this.editor.commands.insertContent("  ");
      },
      "Mod-Enter": () => {
        if (!this.editor.isActive("codeBlock")) return false;
        return this.editor.commands.exitCode();
      },
      Backspace: () => {
        const { state } = this.editor;
        const { selection } = state;
        if (!selection.empty || selection.$from.parent.type.name !== "codeBlock") return false;
        if (selection.$from.parentOffset !== 0 || selection.$from.parent.textContent.length > 0) return false;
        return this.editor.commands.setNode("paragraph");
      }
    };
  },
  addInputRules() {
    return [
      textblockTypeInputRule({
        find: /^```([a-z0-9_-]*)\s$/,
        type: this.type,
        getAttributes: (match) => ({ language: match[1] || "plaintext" })
      })
    ];
  },
  addNodeView: () => ReactNodeViewRenderer(CodeBlockView)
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

const Highlight = Mark.create({
  name: "highlight",
  inclusive: false,
  parseHTML: () => [{ tag: "mark" }],
  renderHTML: ({ HTMLAttributes }) => ["mark", mergeAttributes(HTMLAttributes, { class: "editor-highlight" }), 0],
  addKeyboardShortcuts() {
    return { "Mod-Shift-h": () => this.editor.commands.toggleMark(this.name) };
  },
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)==([^=]+)==$/, type: this.type })];
  }
});

const Underline = Mark.create({
  name: "underline",
  parseHTML: () => [{ tag: "u" }],
  renderHTML: ({ HTMLAttributes }) => ["u", mergeAttributes(HTMLAttributes), 0],
  addKeyboardShortcuts() {
    return { "Mod-u": () => this.editor.commands.toggleMark(this.name) };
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
        if (boundary <= 0) return false;
        const previous = state.doc.resolve(boundary).nodeBefore;
        if (!previous?.isAtom || !["secretField", "property", "environmentBlock", "keyValueTable", "subscriptionTable", "pageLink", "mathBlock"].includes(previous.type.name)) {
          return false;
        }
        const from = boundary - previous.nodeSize;
        const transaction = state.tr.delete(from, boundary);
        transaction.setSelection(TextSelection.near(transaction.doc.resolve(from)));
        view.dispatch(transaction);
        return true;
      }
    };
  }
});

const SlashKeyBridge = Extension.create({
  name: "slashKeyBridge",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleKeyDown: (_view, event) => {
            if (slashKeyHandlerRef.current) {
              return slashKeyHandlerRef.current(event);
            }
            return false;
          }
        }
      })
    ];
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
              if (name.startsWith("on") || name === "style" || name === "src" || name === "srcset") {
                element.removeAttribute(attribute.name);
              }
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
  StarterKit.configure({
    codeBlock: false,
    dropcursor: { color: "var(--ui-accent)", width: 2 },
    heading: { levels: [1, 2, 3] }
  }),
  EnhancedCodeBlock,
  Placeholder.configure({
    includeChildren: true,
    placeholder: ({ node }) => {
      if (node.type.name === "heading") {
        const level = Number(node.attrs.level ?? 2);
        return `Heading ${level}`;
      }
      if (node.type.name === "blockquote") return "Quote…";
      if (node.type.name === "codeBlock") return "Write or paste code…";
      return "Type '/' for commands, or start writing…";
    }
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Link.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    protocols: ["http", "https", "mailto"]
  }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  Secret,
  Highlight,
  Underline,
  SecretField,
  Property,
  EnvironmentBlock,
  KeyValueTable,
  SubscriptionTable,
  PageLink,
  Callout,
  Toggle,
  MathBlock,
  SlashKeyBridge,
  TrailingNode,
  SafePaste
];
