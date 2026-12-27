import { migratePagePayload, type PagePayload } from "@vault-tree/crypto";

function template(
  title: string,
  icon: string | null,
  tags: string[],
  templateId: string | null,
  blocks: Array<{ type: string; data: unknown }>
): PagePayload {
  return migratePagePayload({
    title,
    icon,
    cover_color: null,
    tags,
    sort_key: "a0",
    template_id: templateId,
    blocks: blocks.map((block) => ({ id: crypto.randomUUID(), ...block })),
    schema_version: 1
  });
}

export const starterTemplates: Array<{ name: string; description: string; payload: PagePayload }> = [
  { name: "Personal record", description: "A compact private record for identity or account details.", payload: template("Personal record", "▤", ["personal"], "personal-record", [
    { type: "kv_table", data: { rows: [{ key: "Name", value: "", secret: true }, { key: "Reference", value: "", secret: true }, { key: "Contact", value: "", secret: true }] } },
    { type: "heading", data: { text: "Notes", level: 2 } }
  ]) },
  { name: "Confidential note", description: "An open notebook page with a protected field.", payload: template("Confidential note", "✳", ["private"], "confidential-note", [
    { type: "heading", data: { text: "Private details", level: 2 } },
    { type: "field", data: { label: "Sensitive detail", value: "", secret: true } }
  ]) },
  { name: "Developer project", description: "Project metadata, a masked environment ledger and notes.", payload: template("Developer project", "{}", ["development"], "developer-project", [
    { type: "kv_table", data: { rows: [{ key: "Repository", value: "", secret: false }, { key: "Environment", value: "", secret: false }] } },
    { type: "heading", data: { text: "Environment variables", level: 2 } },
    { type: "env_block", data: { rows: [] } },
    { type: "heading", data: { text: "Notes", level: 2 } }
  ]) },

  { name: "Email identity", description: "An address field for an account or contact.", payload: template("Email identity", "✉", ["email"], "email", [{ type: "field", data: { label: "Email", value: "", secret: false } }]) },
  { name: "Service account", description: "Username and a masked password field.", payload: template("Service account", "🔐", ["service"], "service", [
    { type: "field", data: { label: "Username", value: "", secret: false } },
    { type: "field", data: { label: "Password", value: "", secret: true } }
  ]) },
  { name: "GitHub repo", description: "A place for your repository URL and notes.", payload: template("GitHub repo", "🐙", ["github", "repo"], "github", [{ type: "url", data: { label: "Repository", value: "" } }]) },
  { name: "Branch", description: "An environment block for branch-specific values.", payload: template("Branch", "⑂", ["branch"], "branch", [{ type: "env_block", data: { rows: [] } }]) },
  { name: ".env", description: "A ready-to-fill environment variable list.", payload: template(".env", "{}", ["env"], "env", [{ type: "env_block", data: { rows: [] } }]) },
  { name: "Bank account", description: "A masked field for a sensitive account value.", payload: template("Bank account", "🏦", ["bank"], "bank", [{ type: "field", data: { label: "Account", value: "", secret: true } }]) },
  { name: "API credential", description: "A masked API key field with an API tag.", payload: template("API credential", "🔑", ["api"], "api", [{ type: "field", data: { label: "API key", value: "", secret: true } }]) },
  {
    name: "Subscriptions",
    description: "Track recurring Gmail & service subscriptions with live spend totals.",
    payload: {
      title: "Subscriptions",
      icon: "💳",
      cover_color: null,
      tags: ["subscriptions", "billing"],
      sort_key: "a0",
      template_id: "subscriptions",
      content: {
        type: "doc",
        content: [
          { type: "subscriptionTable", attrs: { rows: [] } },
          { type: "paragraph" }
        ]
      },
      blocks: [],
      schema_version: 2
    }
  },
  { name: "Blank page", description: "Start with a clean continuous document.", payload: template("Untitled", null, [], null, []) }
];
