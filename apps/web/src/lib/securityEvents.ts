import { decryptBytes, encryptBytes, type EncryptedEnvelope } from "@vault-tree/crypto";

export interface SecurityEvent {
  action: "passphrase_changed" | "kdf_upgraded" | "recovery_regenerated" | "key_change_reverted";
  createdAt: string;
}

const storageKey = (userId: string) => `vault-tree.security-events:${userId}`;
const envelopeId = (userId: string) => `security-events:${userId}`;

export async function readSecurityEvents(userId: string, dek: CryptoKey): Promise<SecurityEvent[]> {
  const value = localStorage.getItem(storageKey(userId));
  if (!value) return [];
  const envelope = JSON.parse(value) as EncryptedEnvelope;
  const plaintext = await decryptBytes(dek, envelope, envelopeId(userId));
  const events = JSON.parse(new TextDecoder().decode(plaintext)) as SecurityEvent[];
  if (!Array.isArray(events)) throw new Error("Stored security events have an invalid format");
  return events;
}

export async function appendSecurityEvent(userId: string, dek: CryptoKey, event: SecurityEvent): Promise<SecurityEvent[]> {
  const events = [...await readSecurityEvents(userId, dek), event].slice(-100);
  const envelope = await encryptBytes(
    dek,
    new TextEncoder().encode(JSON.stringify(events)),
    envelopeId(userId)
  );
  localStorage.setItem(storageKey(userId), JSON.stringify(envelope));
  return events;
}
