import type { PagePayload } from "@vault-tree/crypto";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../worker/crypto.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
    const handler = pending.get(event.data.id);
    if (!handler) return;
    pending.delete(event.data.id);
    if (event.data.ok) handler.resolve(event.data.result);
    else handler.reject(new Error(event.data.error ?? "Crypto operation failed"));
  };
  return worker;
}

function request<T>(message: Record<string, unknown>): Promise<T> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: (value) => resolve(value as T), reject });
    getWorker().postMessage({ id, ...message });
  });
}

export function workerEncryptPage(key: CryptoKey, rowId: string, payload: PagePayload) {
  return request<{ ciphertext: string; iv: string; version: number }>({
    type: "encrypt-page",
    key,
    rowId,
    payload
  });
}

export function workerDecryptPage(key: CryptoKey, rowId: string, envelope: { ciphertext: string; iv: string; version: number }) {
  return request<PagePayload>({
    type: "decrypt-page",
    key,
    rowId,
    envelope
  });
}

/** End all in-flight cryptographic work at a vault boundary. */
export function resetCryptoWorker() {
  worker?.terminate();
  worker = null;
  for (const { reject } of pending.values()) reject(new Error("Vault locked"));
  pending.clear();
}
