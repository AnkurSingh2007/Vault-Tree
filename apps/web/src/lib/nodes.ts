import type { PagePayload } from "@vault-tree/crypto";
import { ENVELOPE_VERSION } from "@vault-tree/crypto";
import { workerDecryptPage, workerEncryptPage } from "./cryptoWorker";
import { supabase } from "./supabase";

export interface NodeRow {
  id: string;
  user_id: string;
  parent_id: string | null;
  ciphertext: string;
  iv: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export async function fetchNodes(): Promise<NodeRow[]> {
  const { data, error } = await supabase
    .from("nodes")
    .select("id,user_id,parent_id,ciphertext,iv,version,created_at,updated_at")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as NodeRow[];
}

export async function fetchAllNodesForBackup(): Promise<NodeRow[]> {
  const rows: NodeRow[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("nodes")
      .select("id,user_id,parent_id,ciphertext,iv,version,created_at,updated_at")
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as NodeRow[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function decryptSkeleton(dek: CryptoKey, rows: NodeRow[]): Promise<Map<string, PagePayload>> {
  const entries = await Promise.all(rows.map(async (row) => {
    try {
      const payload = await workerDecryptPage(dek, row.id, {
        ciphertext: row.ciphertext,
        iv: row.iv,
        version: row.version
      });
      return [row.id, payload] as const;
    } catch {
      return [row.id, null] as const;
    }
  }));
  return new Map(entries.filter((entry): entry is readonly [string, PagePayload] => entry[1] !== null));
}

export function defaultPayload(title = "Untitled"): PagePayload {
  return {
    title,
    icon: null,
    cover_color: null,
    tags: [],
    sort_key: "a0",
    template_id: null,
    content: { type: "doc", content: [{ type: "paragraph" }] },
    blocks: [],
    schema_version: 2
  };
}

export async function createNode(
  dek: CryptoKey,
  userId: string,
  parentId: string | null,
  payload: PagePayload
): Promise<NodeRow> {
  const id = crypto.randomUUID();
  payload.sort_key = "a0";
  const envelope = await workerEncryptPage(dek, id, payload);
  const { data, error } = await supabase
    .from("nodes")
    .insert({
      id,
      user_id: userId,
      parent_id: parentId,
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      version: ENVELOPE_VERSION
    })
    .select("id,user_id,parent_id,ciphertext,iv,version,created_at,updated_at")
    .single();
  if (error) throw error;
  return data as NodeRow;
}

export async function updateNode(dek: CryptoKey, row: NodeRow, payload: PagePayload): Promise<NodeRow> {
  const envelope = await workerEncryptPage(dek, row.id, payload);
  const { error } = await supabase
    .from("nodes")
    .update({
      parent_id: row.parent_id,
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      version: ENVELOPE_VERSION
    })
    .eq("id", row.id);
  if (error) throw error;
  return {
    ...row,
    ciphertext: envelope.ciphertext,
    iv: envelope.iv,
    version: ENVELOPE_VERSION,
    updated_at: new Date().toISOString()
  };
}

export async function deleteNodes(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { error } = await supabase.from("nodes").delete().in("id", ids);
  if (error) throw error;
}
