import { pagePayloadSchema, type DocumentNode, type PageBlock, type PagePayload } from "./schemas.js";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function paragraph(value: string): DocumentNode {
  const lines = value.split(/\r?\n/);
  const content = lines.flatMap((line, index) => [
    ...(line ? [{ type: "text", text: line } as DocumentNode] : []),
    ...(index < lines.length - 1 ? [{ type: "hardBreak" } as DocumentNode] : [])
  ]);
  return { type: "paragraph", content };
}

function blockToNode(block: PageBlock): DocumentNode[] {
  const data = record(block.data);
  const value = text(data.text) || text(block.data);
  switch (block.type) {
    case "heading":
      return [{ type: "heading", attrs: { level: data.level === 1 || data.level === 3 ? data.level : 2 }, content: paragraph(value).content }];
    case "divider":
      return [{ type: "horizontalRule" }];
    case "checklist":
      return [{
        type: "taskList",
        content: [{
          type: "taskItem",
          attrs: { checked: Boolean(data.checked) },
          content: [paragraph(value)]
        }]
      }];
    case "bulleted_list":
    case "numbered_list": {
      const items = Array.isArray(data.items) ? data.items.filter((item): item is string => typeof item === "string") : [];
      return [{
        type: block.type === "bulleted_list" ? "bulletList" : "orderedList",
        content: (items.length ? items : [""]).map((item) => ({ type: "listItem", content: [paragraph(item)] }))
      }];
    }
    case "quote":
      return [{ type: "blockquote", content: [paragraph(value)] }];
    case "code": {
      const code = text(data.code) || value;
      return [{ type: "codeBlock", attrs: { language: text(data.language) || null }, content: code ? [{ type: "text", text: code }] : [] }];
    }
    case "field":
      return [{ type: "secretField", attrs: { label: text(data.label), value: text(data.value), secret: data.secret !== false } }];
    case "env_block":
      return [{ type: "environmentBlock", attrs: { rows: Array.isArray(data.rows) ? data.rows : [], language: text(data.language) || "dotenv", code: text(data.code) } }];
    case "kv_table":
      return [{ type: "keyValueTable", attrs: { rows: Array.isArray(data.rows) ? data.rows : [] } }];
    case "page_link":
      return [{ type: "pageLink", attrs: { pageId: text(data.pageId) } }];
    case "table": {
      const columns = Array.isArray(data.columns) ? data.columns.map(record) : [];
      const rows = Array.isArray(data.rows) ? data.rows.map(record) : [];
      const header = {
        type: "tableRow",
        content: columns.map((column) => ({ type: "tableHeader", content: [paragraph(text(column.name))] }))
      };
      const body = rows.map((row) => {
        const cells = record(row.cells);
        return {
          type: "tableRow",
          content: columns.map((column) => ({
            type: "tableCell",
            content: [{
              type: "paragraph",
              content: cells[text(column.id)]
                ? [{
                  type: "text",
                  text: text(cells[text(column.id)]),
                  ...((column.secret || column.type === "secret") ? { marks: [{ type: "secret" }] } : {})
                }]
                : []
            }]
          }))
        };
      });
      return [{ type: "table", content: [header, ...body] }];
    }
    case "text":
      return [paragraph(value || text(data.value))];
    case "url":
    case "email":
    case "date":
      return [{ type: "property", attrs: { kind: block.type, label: text(data.label), value: text(data.value), secret: false } }];
    case "callout":
      return [{
        type: "callout",
        attrs: { icon: text(data.icon) || "💡", tone: text(data.tone) || "neutral" },
        content: [paragraph(value)]
      }];
    case "toggle":
      return [{
        type: "toggle",
        attrs: { title: text(data.title) || "Toggle heading", open: false },
        content: [paragraph(text(data.text))]
      }];
    case "math":
      return [{ type: "mathBlock", attrs: { expression: text(data.expression) || value } }];
    default:
      return [paragraph(value || text(data.title) || text(data.expression) || block.type)];
  }
}

export function documentFromBlocks(blocks: PageBlock[]): DocumentNode {
  const content = blocks.flatMap(blockToNode);
  if (!content.length || content.at(-1)?.type !== "paragraph") content.push({ type: "paragraph" });
  return { type: "doc", content };
}

export function migratePagePayload(input: unknown): PagePayload {
  const candidate = record(input);
  if (candidate.schema_version === 2) {
    const parsed = pagePayloadSchema.parse(candidate);
    const content = [...parsed.content.content];
    if (content.at(-1)?.type !== "paragraph" || content.at(-1)?.content?.length) content.push({ type: "paragraph" });
    return pagePayloadSchema.parse({ ...parsed, content: { ...parsed.content, content } });
  }
  if (candidate.schema_version !== undefined && candidate.schema_version !== 1) {
    throw new Error("Unsupported page payload schema version");
  }

  const legacyBlocks = Array.isArray(candidate.blocks) ? candidate.blocks : [];
  const blocks = legacyBlocks as PageBlock[];
  return pagePayloadSchema.parse({
    title: "",
    icon: null,
    cover_color: null,
    tags: [],
    sort_key: "a0",
    template_id: null,
    ...candidate,
    content: candidate.content ?? documentFromBlocks(blocks),
    blocks,
    schema_version: 2
  });
}
