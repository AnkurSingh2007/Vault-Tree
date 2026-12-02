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
  | "table";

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
  { type: "table", label: "Table", icon: "⊞" }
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
  }
}
