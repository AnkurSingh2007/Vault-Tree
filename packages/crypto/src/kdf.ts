import { argon2id } from "hash-wasm";
import { base64ToBytes, bytesToBase64, utf8Bytes } from "./base.js";

export interface KdfParams {
  algorithm: "argon2id";
  salt: string;
  memory: number;
  iterations: number;
  parallelism: number;
  hashLength: number;
}

export const DEFAULT_KDF_PARAMS: Omit<KdfParams, "salt"> = {
  algorithm: "argon2id",
  memory: 65536,
  iterations: 3,
  parallelism: 1,
  hashLength: 32
};

export function createKdfParams(overrides: Partial<Omit<KdfParams, "salt" | "algorithm">> = {}): KdfParams {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { ...DEFAULT_KDF_PARAMS, ...overrides, algorithm: "argon2id", salt: bytesToBase64(salt) };
}

export async function deriveKek(passphrase: string, params: KdfParams): Promise<CryptoKey> {
  if (params.algorithm !== "argon2id") throw new Error("Unsupported KDF algorithm");
  if (!Number.isInteger(params.memory) || params.memory < 65536 || params.memory > 262144
    || !Number.isInteger(params.iterations) || params.iterations < 3 || params.iterations > 10
    || !Number.isInteger(params.parallelism) || params.parallelism < 1 || params.parallelism > 4
    || params.hashLength !== 32) {
    throw new Error("KDF parameters are outside the supported security policy");
  }
  const salt = base64ToBytes(params.salt);
  if (salt.length < 16 || salt.length > 64) throw new Error("Invalid KDF salt");

  const derivedHex = await argon2id({
    password: utf8Bytes(passphrase),
    salt,
    parallelism: params.parallelism,
    iterations: params.iterations,
    memorySize: params.memory,
    hashLength: params.hashLength,
    outputType: "hex"
  });
  const derived = Uint8Array.from(derivedHex.match(/.{2}/g)!.map((byte) => parseInt(byte, 16)));
  try { return await crypto.subtle.importKey("raw", derived, "AES-GCM", false, ["encrypt", "decrypt"]); } finally { derived.fill(0); }
}
