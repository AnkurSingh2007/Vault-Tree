import type { Editor } from "@tiptap/react";

export type InsertKind =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "numbered"
  | "checklist"
  | "toggle"
  | "quote"
  | "callout"
  | "code"
  | "divider"
  | "table"
  | "secret-field"
  | "property"
  | "env"
  | "key-value"
  | "subscriptions"
  | "page-link"
  | "math";

export interface CommandItem {
  kind: InsertKind;
  category: "Basic blocks" | "Vault & secrets" | "Structured";
  label: string;
  description: string;
  badge: string;
  keywords: string[];
  shortcut?: string;
}

export const EDITOR_COMMANDS: CommandItem[] = [
  { kind: "text", category: "Basic blocks", label: "Text", description: "Start writing with plain text", badge: "T", keywords: ["paragraph", "plain", "p"] },
  { kind: "h1", category: "Basic blocks", label: "Heading 1", description: "Big section heading", badge: "H1", keywords: ["title", "h1", "header"], shortcut: "#" },
  { kind: "h2", category: "Basic blocks", label: "Heading 2", description: "Medium section heading", badge: "H2", keywords: ["subtitle", "h2", "header"], shortcut: "##" },
  { kind: "h3", category: "Basic blocks", label: "Heading 3", description: "Small section heading", badge: "H3", keywords: ["h3", "sub"], shortcut: "###" },
  { kind: "bullet", category: "Basic blocks", label: "Bulleted list", description: "Create a simple bulleted list", badge: "•", keywords: ["ul", "list", "bullet"], shortcut: "-" },
  { kind: "numbered", category: "Basic blocks", label: "Numbered list", description: "Create a list with numbering", badge: "1.", keywords: ["ol", "ordered", "number"], shortcut: "1." },
  { kind: "checklist", category: "Basic blocks", label: "To-do list", description: "Track tasks with checkboxes", badge: "☑", keywords: ["todo", "task", "check"], shortcut: "[]" },
  { kind: "toggle", category: "Basic blocks", label: "Toggle list", description: "Collapsible section for nested blocks", badge: "▸", keywords: ["collapse", "accordion", "details"], shortcut: ">>" },
  { kind: "quote", category: "Basic blocks", label: "Quote", description: "Capture a quote or note", badge: "❞", keywords: ["blockquote", "cite"], shortcut: ">" },
  { kind: "callout", category: "Basic blocks", label: "Callout", description: "Highlight important guidance or warnings", badge: "💡", keywords: ["alert", "banner", "tip", "warning"], shortcut: "!>" },
  { kind: "code", category: "Basic blocks", label: "Code block", description: "Syntax-labeled snippet with copy", badge: "</>", keywords: ["snippet", "pre", "code"], shortcut: "```" },
  { kind: "divider", category: "Basic blocks", label: "Divider", description: "Visually divide sections", badge: "—", keywords: ["hr", "line", "separator"], shortcut: "---" },
  { kind: "secret-field", category: "Vault & secrets", label: "Secret field", description: "Masked credential with password generator", badge: "🔐", keywords: ["password", "token", "key", "api"] },
  { kind: "env", category: "Vault & secrets", label: "Environment (.env)", description: "Key-value env vars with raw .env paste", badge: "{}", keywords: ["dotenv", "env", "variables", "secrets"] },
  { kind: "key-value", category: "Vault & secrets", label: "Key / value list", description: "Flexible key/value pairs with secret flags", badge: "≡", keywords: ["kv", "pairs", "config"] },
  { kind: "subscriptions", category: "Vault & secrets", label: "Subscriptions & Gmail scan", description: "Track recurring plans & scan Gmail receipts", badge: "💳", keywords: ["subs", "subscriptions", "gmail", "billing", "renewal", "recurring"] },
  { kind: "property", category: "Vault & secrets", label: "Property field", description: "Typed URL, email, date, or text field", badge: "◈", keywords: ["url", "email", "date", "meta"] },
  { kind: "table", category: "Structured", label: "Table", description: "Add a responsive multi-column table", badge: "⊞", keywords: ["grid", "spreadsheet", "rows"] },
  { kind: "page-link", category: "Structured", label: "Link to page", description: "Reference another encrypted page", badge: "↗", keywords: ["backlink", "mention", "relation"] },
  { kind: "math", category: "Structured", label: "Math / formula", description: "Write an equation or crypto expression", badge: "∑", keywords: ["equation", "latex", "formula"], shortcut: "$$" }
];

export function applyInsertCommand(
  editor: Editor,
  kind: InsertKind,
  replaceRange?: { from: number; to: number }
) {
  let chain = editor.chain().focus();
  if (replaceRange && replaceRange.to >= replaceRange.from) {
    chain = chain.deleteRange(replaceRange);
  }
  switch (kind) {
    case "text": chain.setParagraph().run(); break;
    case "h1": chain.setHeading({ level: 1 }).run(); break;
    case "h2": chain.setHeading({ level: 2 }).run(); break;
    case "h3": chain.setHeading({ level: 3 }).run(); break;
    case "bullet": chain.toggleBulletList().run(); break;
    case "numbered": chain.toggleOrderedList().run(); break;
    case "checklist": chain.toggleTaskList().run(); break;
    case "toggle": chain.insertContent({ type: "toggle", attrs: { title: "", open: true }, content: [{ type: "paragraph" }] }).run(); break;
    case "quote": chain.toggleBlockquote().run(); break;
    case "callout": chain.insertContent({ type: "callout", attrs: { icon: "💡", tone: "neutral" }, content: [{ type: "paragraph" }] }).run(); break;
    case "code": chain.setNode("codeBlock", { language: "plaintext" }).run(); break;
    case "divider": chain.setHorizontalRule().run(); break;
    case "table": chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); break;
    case "secret-field": chain.insertContent({ type: "secretField", attrs: { kind: "secret", label: "", value: "", secret: true } }).run(); break;
    case "property": chain.insertContent({ type: "property", attrs: { kind: "url", label: "", value: "", secret: false } }).run(); break;
    case "env": chain.insertContent({ type: "environmentBlock", attrs: { rows: [{ key: "", value: "", secret: true }], language: "dotenv" } }).run(); break;
    case "key-value": chain.insertContent({ type: "keyValueTable", attrs: { rows: [{ key: "", value: "", secret: false }] } }).run(); break;
    case "subscriptions": chain.insertContent({ type: "subscriptionTable", attrs: { rows: [] } }).run(); break;
    case "page-link": chain.insertContent({ type: "pageLink", attrs: { pageId: "" } }).run(); break;
    case "math": chain.insertContent({ type: "mathBlock", attrs: { expression: "" } }).run(); break;
  }
}
