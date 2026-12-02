import { base64ToBytes, bytesToBase64, randomBytes, utf8Bytes } from "./base.js";
import { pagePayloadSchema, templatePayloadSchema, type PagePayload, type TemplatePayload } from "./schemas.js";
import { migratePagePayload } from "./migrate.js";

export const ENVELOPE_VERSION = 1;

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  version: number;
}

export async function encryptBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
  rowId: string,
  version = ENVELOPE_VERSION
): Promise<EncryptedEnvelope> {
  const iv = randomBytes(12);
  const aad = utf8Bytes(`vault-tree:v${version}:row:${rowId}`);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    plaintext
  );
  return { ciphertext: bytesToBase64(new Uint8Array(encrypted)), iv: bytesToBase64(iv), version };
}

export async function decryptBytes(
  key: CryptoKey,
  envelope: EncryptedEnvelope,
  rowId: string
): Promise<Uint8Array> {
  if (envelope.version !== ENVELOPE_VERSION) throw new Error("Unsupported envelope version");
  const aad = utf8Bytes(`vault-tree:v${envelope.version}:row:${rowId}`);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(envelope.iv), additionalData: aad },
    key,
    base64ToBytes(envelope.ciphertext)
  );
  return new Uint8Array(decrypted);
}

export async function encryptPage(key: CryptoKey, rowId: string, payload: PagePayload): Promise<EncryptedEnvelope> {
  const valid = pagePayloadSchema.parse(payload);
  return encryptBytes(key, utf8Bytes(JSON.stringify(valid)), rowId);
}

export async function decryptPage(key: CryptoKey, rowId: string, envelope: EncryptedEnvelope): Promise<PagePayload> {
  const plaintext = await decryptBytes(key, envelope, rowId);
  return migratePagePayload(JSON.parse(new TextDecoder().decode(plaintext)));
}

export async function encryptTemplate(key: CryptoKey, rowId: string, payload: TemplatePayload): Promise<EncryptedEnvelope> {
  return encryptBytes(key, utf8Bytes(JSON.stringify(templatePayloadSchema.parse(payload))), rowId);
}

export async function decryptTemplate(key: CryptoKey, rowId: string, envelope: EncryptedEnvelope): Promise<TemplatePayload> {
  const plaintext = await decryptBytes(key, envelope, rowId);
  return templatePayloadSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
}
