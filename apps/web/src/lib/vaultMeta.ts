import type { KdfParams, WrappedKey } from "@vault-tree/crypto";
import { supabase } from "./supabase";

export interface VaultMetaRow {
  user_id: string;
  kdf_params: KdfParams;
  wrapped_dek: string;
  dek_iv: string;
  verifier_ciphertext: string;
  verifier_iv: string;
}

export async function getVaultMeta(userId: string): Promise<VaultMetaRow | null> {
  const { data, error } = await supabase
    .from("vault_meta")
    .select("user_id,kdf_params,wrapped_dek,dek_iv,verifier_ciphertext,verifier_iv")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as VaultMetaRow | null;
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
