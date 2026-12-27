import { base64ToBytes, bytesToBase64, randomBytes, utf8Bytes } from "./base.js";
import { decryptBytes, encryptBytes } from "./envelope.js";

export interface WrappedKey {
  ciphertext: string;
  iv: string;
}

export async function generateDek(extractable = false): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
}

export async function wrapDek(kek: CryptoKey, dek: CryptoKey): Promise<WrappedKey> {
  const raw = await crypto.subtle.exportKey("raw", dek);
  try {
    const iv = randomBytes(12);
    const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, kek, raw);
    return { ciphertext: bytesToBase64(new Uint8Array(encrypted)), iv: bytesToBase64(iv) };
  } finally { new Uint8Array(raw).fill(0); }
}

export async function unwrapDek(kek: CryptoKey, wrapped: WrappedKey): Promise<CryptoKey> {
  const raw = await unwrapDekBytes(kek, wrapped);
  try {
    if (raw.length !== 32) throw new Error("Invalid AES-256 vault key");
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  } finally { raw.fill(0); }
}

export async function unwrapDekBytes(kek: CryptoKey, wrapped: WrappedKey): Promise<Uint8Array> {
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(wrapped.iv) },
    kek,
    base64ToBytes(wrapped.ciphertext)
  );
  return new Uint8Array(raw);
}

export async function rewrapDek(oldKek: CryptoKey, wrapped: WrappedKey, newKek: CryptoKey): Promise<WrappedKey> {
  const raw = await unwrapDekBytes(oldKek, wrapped);
  try {
    const iv = randomBytes(12);
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, newKek, raw);
    return { ciphertext: bytesToBase64(new Uint8Array(ciphertext)), iv: bytesToBase64(iv) };
  } finally {
    raw.fill(0);
  }
}

export async function createVerifier(kek: CryptoKey, rowId = "vault-verifier"): Promise<{ ciphertext: string; iv: string }> {
  const envelope = await encryptBytes(kek, utf8Bytes("vault-tree-verifier-v1"), rowId);
  return { ciphertext: envelope.ciphertext, iv: envelope.iv };
}

export async function verifyPassphrase(kek: CryptoKey, verifier: { ciphertext: string; iv: string }): Promise<boolean> {
  try {
    const plaintext = await decryptBytes(kek, {
      ciphertext: verifier.ciphertext,
      iv: verifier.iv,
      version: 1
    }, "vault-verifier");
    return new TextDecoder().decode(plaintext) === "vault-tree-verifier-v1";
  } catch {
    return false;
  }
}
