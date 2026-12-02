export type BlockType =
  | "text"
  | "heading"
  | "divider"
  | "checklist"
  | "field"
  | "url"
  | "email"
  | "date"
  | "kv_table"
  | "env_block"
  | "code"
  | "page_link"
  | "table"
  | "callout"
  | "quote"
  | "toggle"
  | "math"
  | "bulleted_list"
  | "numbered_list";

export const blockRegistry: Array<{ type: BlockType; label: string; icon: string }> = [
  { type: "text", label: "Text", icon: "¶" },
  { type: "heading", label: "Heading", icon: "H" },
  { type: "divider", label: "Divider", icon: "—" },
  { type: "checklist", label: "Checklist", icon: "☑" },
  { type: "field", label: "Secret field", icon: "⌨" },
  { type: "url", label: "URL", icon: "↗" },
  { type: "email", label: "Email", icon: "@@" },
  { type: "date", label: "Date", icon: "▣" },
  { type: "kv_table", label: "Key/value table", icon: "≡" },
  { type: "env_block", label: "Environment", icon: "{}" },
  { type: "code", label: "Code", icon: "</>" },
  { type: "page_link", label: "Page link", icon: "↪" },
  { type: "table", label: "Table", icon: "⊞" },
  { type: "callout", label: "Callout", icon: "✦" },
  { type: "toggle", label: "Toggle", icon: "▸" },
  { type: "quote", label: "Quote", icon: "❞" },
  { type: "math", label: "Math", icon: "∑" },
  { type: "bulleted_list", label: "Bulleted list", icon: "•" },
  { type: "numbered_list", label: "Numbered list", icon: "1." }
];

export function createBlock(type: BlockType): { id: string; type: BlockType; data: unknown } {
  const id = crypto.randomUUID();
  switch (type) {
    case "text": return { id, type, data: { text: "" } };
    case "heading": return { id, type, data: { text: "", level: 2 } };
    case "divider": return { id, type, data: {} };
    case "checklist": return { id, type, data: { checked: false, text: "" } };
    case "field": return { id, type, data: { label: "", value: "", secret: true } };
    case "url": return { id, type, data: { label: "", value: "" } };
    case "email": return { id, type, data: { label: "", value: "" } };
    case "date": return { id, type, data: { label: "", value: "" } };
    case "kv_table": return { id, type, data: { rows: [] } };
    case "env_block": return { id, type, data: { rows: [], language: "dotenv" } };
    case "code": return { id, type, data: { language: "", code: "" } };
    case "page_link": return { id, type, data: { pageId: "" } };
    case "table": return {
      id,
      type,
      data: {
        columns: [
          { id: crypto.randomUUID(), name: "Name", secret: false },
          { id: crypto.randomUUID(), name: "Value", secret: false }
        ],
        rows: []
      }
    };
    case "callout": return { id, type, data: { icon: "💡", text: "" } };
    case "quote": return { id, type, data: { text: "" } };
    case "toggle": return { id, type, data: { title: "Toggle heading", text: "" } };
    case "math": return { id, type, data: { expression: "" } };
    case "bulleted_list": return { id, type, data: { items: [""] } };
    case "numbered_list": return { id, type, data: { items: [""] } };
  }
}
