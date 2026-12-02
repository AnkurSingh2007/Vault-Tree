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

export const starterTemplates: Array<{ name: string; payload: PagePayload }> = [
  { name: "Email identity", payload: template("Email identity", "✉", ["email"], "email", [{ type: "field", data: { label: "Email", value: "", secret: false } }]) },
  { name: "Service account", payload: template("Service account", "🔐", ["service"], "service", [
    { type: "field", data: { label: "Username", value: "", secret: false } },
    { type: "field", data: { label: "Password", value: "", secret: true } }
  ]) },
  { name: "GitHub repo", payload: template("GitHub repo", "🐙", ["github", "repo"], "github", [{ type: "url", data: { label: "Repository", value: "" } }]) },
  { name: "Branch", payload: template("Branch", "⑂", ["branch"], "branch", [{ type: "env_block", data: { rows: [] } }]) },
  { name: ".env", payload: template(".env", "{}", ["env"], "env", [{ type: "env_block", data: { rows: [] } }]) },
  { name: "Bank account", payload: template("Bank account", "🏦", ["bank"], "bank", [{ type: "field", data: { label: "Account", value: "", secret: true } }]) },
  { name: "API credential", payload: template("API credential", "🔑", ["api"], "api", [{ type: "field", data: { label: "API key", value: "", secret: true } }]) },
  { name: "Blank page", payload: template("Untitled", null, [], null, []) }
];
