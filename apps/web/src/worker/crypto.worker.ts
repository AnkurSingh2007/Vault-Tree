import { decryptPage, encryptPage, type PagePayload } from "@vault-tree/crypto";

interface Request {
  id: number;
  type: "encrypt-page" | "decrypt-page";
  key: CryptoKey;
  rowId: string;
  payload?: PagePayload;
  envelope?: { ciphertext: string; iv: string; version: number };
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    if (request.type === "encrypt-page" && request.payload) {
      const result = await encryptPage(request.key, request.rowId, request.payload);
      self.postMessage({ id: request.id, ok: true, result });
    } else if (request.type === "decrypt-page" && request.envelope) {
      const result = await decryptPage(request.key, request.rowId, request.envelope);
      self.postMessage({ id: request.id, ok: true, result });
    } else {
      throw new Error("Invalid crypto worker request");
    }
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : "Crypto operation failed" });
  }
};
