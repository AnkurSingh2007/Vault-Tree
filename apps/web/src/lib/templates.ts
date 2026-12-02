import type { PagePayload } from "@vault-tree/crypto";

export const starterTemplates: Array<{ name: string; payload: PagePayload }> = [
  {
    name: "Email identity",
    payload: { title: "Email identity", icon: "✉", cover_color: null, tags: ["email"], sort_key: "a0", template_id: "email", blocks: [{ id: crypto.randomUUID(), type: "field", data: { label: "Email", value: "", secret: false } }], schema_version: 1 }
  },
  {
    name: "Service account",
    payload: { title: "Service account", icon: "🔐", cover_color: null, tags: ["service"], sort_key: "a0", template_id: "service", blocks: [{ id: crypto.randomUUID(), type: "field", data: { label: "Username", value: "", secret: false } }, { id: crypto.randomUUID(), type: "field", data: { label: "Password", value: "", secret: true } }], schema_version: 1 }
  },
  {
    name: "GitHub repo",
    payload: { title: "GitHub repo", icon: "🐙", cover_color: null, tags: ["github", "repo"], sort_key: "a0", template_id: "github", blocks: [{ id: crypto.randomUUID(), type: "url", data: { label: "Repository", value: "" } }], schema_version: 1 }
  },
  {
    name: "Branch",
    payload: { title: "Branch", icon: "⑂", cover_color: null, tags: ["branch"], sort_key: "a0", template_id: "branch", blocks: [{ id: crypto.randomUUID(), type: "env_block", data: { rows: [] } }], schema_version: 1 }
  },
  {
    name: "Env file",
    payload: { title: ".env", icon: "{}", cover_color: null, tags: ["env"], sort_key: "a0", template_id: "env", blocks: [{ id: crypto.randomUUID(), type: "env_block", data: { rows: [] } }], schema_version: 1 }
  },
  {
    name: "Bank account",
    payload: { title: "Bank account", icon: "🏦", cover_color: null, tags: ["bank"], sort_key: "a0", template_id: "bank", blocks: [{ id: crypto.randomUUID(), type: "field", data: { label: "Account", value: "", secret: true } }], schema_version: 1 }
  },
  {
    name: "API credential",
    payload: { title: "API credential", icon: "🔑", cover_color: null, tags: ["api"], sort_key: "a0", template_id: "api", blocks: [{ id: crypto.randomUUID(), type: "field", data: { label: "API key", value: "", secret: true } }], schema_version: 1 }
  },
  {
    name: "Blank page",
    payload: { title: "Untitled", icon: null, cover_color: null, tags: [], sort_key: "a0", template_id: null, blocks: [], schema_version: 1 }
  }
];
