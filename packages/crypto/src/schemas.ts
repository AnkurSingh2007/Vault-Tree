import { z } from "zod";

export const blockSchema = z.object({
  id: z.string().uuid(),
  type: z.string().min(1),
  data: z.unknown()
});

export const pagePayloadSchema = z.object({
  title: z.string(),
  icon: z.string().nullable(),
  cover_color: z.string().nullable(),
  tags: z.array(z.string()),
  sort_key: z.string(),
  template_id: z.string().nullable(),
  font_style: z.enum(["sans", "serif", "mono"]).optional(),
  blocks: z.array(blockSchema),
  schema_version: z.literal(1)
});

export type PagePayload = z.infer<typeof pagePayloadSchema>;
export type PageBlock = z.infer<typeof blockSchema>;

export const templatePayloadSchema = z.object({
  title_pattern: z.string(),
  preset_blocks: z.array(blockSchema),
  child_structure: z.array(z.unknown()),
  schema_version: z.literal(1)
});

export type TemplatePayload = z.infer<typeof templatePayloadSchema>;
