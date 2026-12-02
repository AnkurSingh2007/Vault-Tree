import { base64ToBytes, bytesToBase64, randomBytes } from "@vault-tree/crypto";

interface DeviceUnlockRecord {
  version: 1;
  credentialId: string;
  salt: string;
  iv: string;
  ciphertext: string;
}

function storageKey(userId: string): string {
  return `vault-tree.device-unlock.${userId}`;
}

function assertSupported(): void {
  if (!window.isSecureContext || !navigator.credentials || typeof PublicKeyCredential === "undefined") {
    throw new Error("Device unlock requires a supported browser on HTTPS or localhost.");
  }
}

function readRecord(userId: string): DeviceUnlockRecord | null {
  const serialized = localStorage.getItem(storageKey(userId));
  if (!serialized) return null;
  const record = JSON.parse(serialized) as Partial<DeviceUnlockRecord>;
  if (record.version !== 1 || typeof record.credentialId !== "string"
    || typeof record.salt !== "string" || typeof record.iv !== "string"
    || typeof record.ciphertext !== "string") {
    throw new Error("Stored device unlock data is invalid. Use your vault secret key instead.");
  }
  return record as DeviceUnlockRecord;
}

export function hasDeviceUnlock(userId: string): boolean {
  return readRecord(userId) !== null;
}

async function deriveDeviceKey(output: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", output, "HKDF", false, ["deriveKey"]);
  try {
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("vault-tree-device-unlock-v1") },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  } finally {
    output.fill(0);
  }
}

function prfOutput(credential: PublicKeyCredential): Uint8Array | null {
  const result = credential.getClientExtensionResults().prf?.results?.first;
  if (!result) return null;
  return result instanceof ArrayBuffer
    ? new Uint8Array(result)
    : new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
}

async function evaluatePrf(credentialId: string, salt: Uint8Array): Promise<Uint8Array> {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32).buffer as ArrayBuffer,
      allowCredentials: [{ type: "public-key", id: base64ToBytes(credentialId).buffer as ArrayBuffer }],
      userVerification: "required",
      timeout: 60_000,
      extensions: { prf: { eval: { first: salt.buffer as ArrayBuffer } } }
    }
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("Device verification was cancelled.");
  if (bytesToBase64(new Uint8Array(credential.rawId)) !== credentialId) {
    throw new Error("The selected device credential does not match this vault.");
  }
  const output = prfOutput(credential);
  if (!output) throw new Error("This authenticator does not support secure device unlock. Use your vault secret key.");
  return output;
}

export async function registerDeviceUnlock(userId: string, rawDek: Uint8Array): Promise<void> {
  assertSupported();
  const salt = randomBytes(32);
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32).buffer as ArrayBuffer,
      rp: { name: "Vault Tree", id: window.location.hostname },
      user: {
        id: new TextEncoder().encode(userId).buffer as ArrayBuffer,
        name: userId,
        displayName: "Vault Tree"
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "discouraged",
        userVerification: "required"
      },
      timeout: 60_000,
      attestation: "none",
      extensions: { prf: { eval: { first: salt.buffer as ArrayBuffer } } }
    }
  });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("Device credential creation was cancelled.");

  const credentialId = bytesToBase64(new Uint8Array(credential.rawId));
  const output = prfOutput(credential) ?? await evaluatePrf(credentialId, salt);
  const key = await deriveDeviceKey(output, salt);
  const iv = randomBytes(12);
  const additionalData = new TextEncoder().encode(`vault-tree-device-unlock:v1:${userId}`);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, rawDek);
  const record: DeviceUnlockRecord = {
    version: 1,
    credentialId,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext))
  };
  localStorage.setItem(storageKey(userId), JSON.stringify(record));
}

export async function unlockWithDevice(userId: string): Promise<CryptoKey> {
  assertSupported();
  const record = readRecord(userId);
  if (!record) throw new Error("Device unlock is not configured. Use your vault secret key.");
  const salt = base64ToBytes(record.salt);
  const output = await evaluatePrf(record.credentialId, salt);
  const key = await deriveDeviceKey(output, salt);
  const additionalData = new TextEncoder().encode(`vault-tree-device-unlock:v1:${userId}`);
  let rawDek: Uint8Array;
  try {
    rawDek = new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(record.iv), additionalData },
      key,
      base64ToBytes(record.ciphertext)
    ));
  } catch {
    throw new Error("Device verification failed. Use your vault secret key or recovery code.");
  }
  try {
    return await crypto.subtle.importKey("raw", rawDek, "AES-GCM", false, ["encrypt", "decrypt"]);
  } finally {
    rawDek.fill(0);
  }
}

export function removeDeviceUnlock(userId: string): void {
  localStorage.removeItem(storageKey(userId));
}
