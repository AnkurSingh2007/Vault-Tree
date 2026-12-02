import { pagePayloadSchema, type PagePayload } from "./schemas.js";

export function migratePagePayload(input: unknown): PagePayload {
  const candidate = input as Partial<PagePayload> & { schema_version?: number };
  if (candidate.schema_version === undefined) {
    return pagePayloadSchema.parse({
      title: "",
      icon: null,
      cover_color: null,
      tags: [],
      sort_key: "a0",
      template_id: null,
      blocks: [],
      schema_version: 1,
      ...candidate
    });
  }
  if (candidate.schema_version === 1) return pagePayloadSchema.parse(candidate);
  throw new Error("Unsupported page payload schema version");
}
