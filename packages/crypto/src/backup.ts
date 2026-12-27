import { z } from "zod";
import { deriveKek, type KdfParams } from "./kdf.js";
import { verifyPassphrase, unwrapDek } from "./vault.js";
import { decryptPage, encryptPage, ENVELOPE_VERSION } from "./envelope.js";
import type { DocumentNode, PagePayload } from "./schemas.js";

export const BACKUP_MAX_BYTES = 8 * 1024 * 1024;
export const BACKUP_MAX_PAGES = 250;
const uuid = z.string().uuid();
const scalar = z.string().min(1);
const kdf = z.object({ algorithm: z.literal("argon2id"), salt: scalar, memory: z.number(), iterations: z.number(), parallelism: z.number(), hashLength: z.number() });
const backupSchema = z.object({
  format: z.literal("vault-tree-encrypted-backup-v1"),
  created_at: z.string().datetime({ offset: true }),
  vault_meta: z.object({
    user_id: uuid,
    kdf_params: kdf, wrapped_dek: scalar, dek_iv: scalar,
    verifier_ciphertext: scalar, verifier_iv: scalar,
    recovery_kdf_params: kdf.nullable().optional(), recovery_wrapped_dek: scalar.nullable().optional(), recovery_dek_iv: scalar.nullable().optional(),
    recovery_verifier_ciphertext: scalar.nullable().optional(), recovery_verifier_iv: scalar.nullable().optional()
  }),
  nodes: z.array(z.object({ id: uuid, user_id: uuid, parent_id: uuid.nullable(), ciphertext: scalar, iv: scalar, version: z.literal(ENVELOPE_VERSION) })).max(BACKUP_MAX_PAGES)
});
type Backup = z.infer<typeof backupSchema>;
export type RestoreRow = { id: string; user_id: string; parent_id: string | null; ciphertext: string; iv: string; version: number };
export interface PreparedBackupRestore { rootId: string; sourceCreatedAt: string; rows: RestoreRow[]; count: number }

/** Validate the container and graph before performing any expensive key derivation. */
export function validateBackup(input: unknown): Backup {
  const parsed = backupSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid or unsupported encrypted backup (maximum 250 pages).");
  const backup = parsed.data;
  const nodes = new Map<string, Backup["nodes"][number]>();
  for (const node of backup.nodes) {
    if (node.user_id !== backup.vault_meta.user_id || nodes.has(node.id)) throw new Error("Backup contains inconsistent owners or duplicate page IDs.");
    nodes.set(node.id, node);
  }
  for (const node of backup.nodes) {
    const seen = new Set<string>([node.id]);
    let parent = node.parent_id;
    while (parent) {
      if (seen.has(parent)) throw new Error("Backup page hierarchy contains a cycle.");
      const row = nodes.get(parent);
      if (!row) throw new Error("Backup has a missing parent page.");
      seen.add(parent);
      parent = row.parent_id;
    }
  }
  return backup;
}

function remapDocument(node: DocumentNode, ids: Map<string, string>): DocumentNode {
  const attrs = node.type === "pageLink" && typeof node.attrs?.pageId === "string"
    ? { ...node.attrs, pageId: ids.get(node.attrs.pageId) ?? "" } : node.attrs;
  return { ...node, ...(attrs ? { attrs } : {}), ...(node.content ? { content: node.content.map(child => remapDocument(child, ids)) } : {}) };
}

function remapPayload(payload: PagePayload, ids: Map<string, string>): PagePayload {
  // Keep legacy content present, but remap known structured page links; never change arbitrary text.
  const blocks = payload.blocks.map(block => {
    if (block.type !== "page_link" || !block.data || typeof block.data !== "object" || !("pageId" in block.data)) return block;
    const data = block.data as {pageId: unknown};
    return { ...block, data: { ...data, pageId: typeof data.pageId === "string" ? ids.get(data.pageId) ?? "" : "" } };
  });
  return { ...payload, blocks, content: { type: "doc", content: payload.content.content.map(node => remapDocument(node, ids)) } };
}

/**
 * Offline recovery: authenticate the backup, decrypt & validate EVERY page, and
 * re-encrypt each page with new IDs under the destination's existing data key.
 * No DB changes, no plaintext output, and no trust in the backup's source owner.
 */
export async function prepareBackupRestore(input: unknown, credential: string, method: "passphrase" | "recovery", destinationKey: CryptoKey, destinationUser: string, active: () => boolean = () => true): Promise<PreparedBackupRestore> {
  const backup = validateBackup(input);
  if (!uuid.safeParse(destinationUser).success || !credential) throw new Error("Provide a valid recovery credential and unlock the destination vault.");
  const meta = backup.vault_meta;
  const wrapper = method === "recovery"
    ? { params:meta.recovery_kdf_params, ciphertext:meta.recovery_wrapped_dek, iv:meta.recovery_dek_iv, verifier:meta.recovery_verifier_ciphertext, verifierIv:meta.recovery_verifier_iv }
    : { params:meta.kdf_params, ciphertext:meta.wrapped_dek, iv:meta.dek_iv, verifier:meta.verifier_ciphertext, verifierIv:meta.verifier_iv };
  if (!wrapper.params || !wrapper.ciphertext || !wrapper.iv || !wrapper.verifier || !wrapper.verifierIv) throw new Error("This backup does not contain the selected recovery method.");
  const secret = method === "recovery" ? credential.replace(/[\s-]/g, "").toUpperCase() : credential;
  const kek = await deriveKek(secret, wrapper.params as KdfParams);
  if (!active()) throw new Error("Vault locked; recovery cancelled.");
  if (!await verifyPassphrase(kek, {ciphertext:wrapper.verifier, iv:wrapper.verifierIv})) throw new Error("The backup credential is incorrect.");
  const sourceKey = await unwrapDek(kek, {ciphertext:wrapper.ciphertext, iv:wrapper.iv});
  const ids = new Map(backup.nodes.map(row => [row.id, crypto.randomUUID()]));
  const rootId = crypto.randomUUID();
  const root: PagePayload = { title:"Recovered backup — "+backup.created_at.slice(0,10), icon:"📁", cover_color:null, tags:["recovered"], sort_key:"a0", template_id:null, content:{type:"doc",content:[{type:"paragraph"}]}, blocks:[], schema_version:2 };
  const rows: RestoreRow[] = [{ id:rootId, user_id:destinationUser, parent_id:null, ...await encryptPage(destinationKey, rootId, root) }];
  for (const row of backup.nodes) {
    if (!active()) throw new Error("Vault locked; recovery cancelled.");
    let payload: PagePayload;
    try { payload = await decryptPage(sourceKey, row.id, row); }
    catch { throw new Error("A page failed backup authentication. No copies were saved."); }
    const id = ids.get(row.id)!;
    rows.push({id,user_id:destinationUser,parent_id:row.parent_id ? ids.get(row.parent_id)! : rootId,...await encryptPage(destinationKey,id,remapPayload(payload,ids))});
  }
  if (!active()) throw new Error("Vault locked; recovery cancelled.");
  return {rootId, sourceCreatedAt:backup.created_at, rows, count:backup.nodes.length};
}
