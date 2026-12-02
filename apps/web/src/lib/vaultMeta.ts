import type { KdfParams, WrappedKey } from "@vault-tree/crypto";
import { supabase } from "./supabase";

export interface VaultMetaRow {
  user_id: string;
  key_revision: number;
  kdf_params: KdfParams;
  wrapped_dek: string;
  dek_iv: string;
  verifier_ciphertext: string;
  verifier_iv: string;
  previous_kdf_params: KdfParams | null;
  previous_wrapped_dek: string | null;
  previous_dek_iv: string | null;
  previous_verifier_ciphertext: string | null;
  previous_verifier_iv: string | null;
  previous_key_valid_until: string | null;
  recovery_kdf_params: KdfParams | null;
  recovery_wrapped_dek: string | null;
  recovery_dek_iv: string | null;
  recovery_verifier_ciphertext: string | null;
  recovery_verifier_iv: string | null;
}

export type VaultMetaUpdate = Partial<Omit<VaultMetaRow, "user_id" | "key_revision">>;

export async function getVaultMeta(userId: string): Promise<VaultMetaRow | null> {
  const { data, error } = await supabase
    .from("vault_meta")
    .select("user_id,key_revision,kdf_params,wrapped_dek,dek_iv,verifier_ciphertext,verifier_iv,previous_kdf_params,previous_wrapped_dek,previous_dek_iv,previous_verifier_ciphertext,previous_verifier_iv,previous_key_valid_until,recovery_kdf_params,recovery_wrapped_dek,recovery_dek_iv,recovery_verifier_ciphertext,recovery_verifier_iv")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as VaultMetaRow | null;
}

export async function updateVaultMeta(
  userId: string,
  meta: VaultMetaRow,
  patch: VaultMetaUpdate,
  options: { requireUnexpiredPreviousKey?: boolean } = {}
): Promise<VaultMetaRow> {
  let query = supabase
    .from("vault_meta")
    .update({ ...patch, key_revision: meta.key_revision + 1 })
    .eq("user_id", userId)
    .eq("key_revision", meta.key_revision);
  if (options.requireUnexpiredPreviousKey) {
    query = query.gt("previous_key_valid_until", new Date().toISOString());
  }
  const { error } = await query.select("user_id").single();
  if (error?.code === "PGRST116") {
    throw new Error("Vault security settings changed in another session. Reload them and retry.");
  }
  if (error) throw error;
  return { ...meta, ...patch, key_revision: meta.key_revision + 1 };
}

export async function createVaultMeta(
  userId: string,
  kdfParams: KdfParams,
  wrapped: WrappedKey,
  verifier: { ciphertext: string; iv: string }
): Promise<void> {
  const { error } = await supabase.from("vault_meta").insert({
    user_id: userId,
    kdf_params: kdfParams,
    wrapped_dek: wrapped.ciphertext,
    dek_iv: wrapped.iv,
    verifier_ciphertext: verifier.ciphertext,
    verifier_iv: verifier.iv
  });
  if (error) throw error;
}
