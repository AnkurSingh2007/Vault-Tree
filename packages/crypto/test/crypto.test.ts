import { describe, expect, it } from "vitest";
import {
  createKdfParams,
  deriveKek,
  decryptPage,
  encryptPage,
  generateDek,
  unwrapDek,
  wrapDek,
  createVerifier,
  verifyPassphrase,
  migratePagePayload
} from "../src/index.js";

const payload = {
  title: "GitHub",
  icon: "🐙",
  cover_color: "#111827",
  tags: ["work"],
  sort_key: "a0",
  template_id: null,
  blocks: [{ id: "a0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "text", data: "hello" }],
  schema_version: 1 as const
};

describe("Vault crypto", () => {
  it("round trips a page payload", async () => {
    const dek = await generateDek();
    const envelope = await encryptPage(dek, "row-1", payload);
    await expect(decryptPage(dek, "row-1", envelope)).resolves.toEqual(payload);
  });

  it("rejects a wrong key", async () => {
    const dek = await generateDek();
    const wrongDek = await generateDek();
    const envelope = await encryptPage(dek, "row-1", payload);
    await expect(decryptPage(wrongDek, "row-1", envelope)).rejects.toBeDefined();
  });

  it("rejects tampered ciphertext", async () => {
    const dek = await generateDek();
    const envelope = await encryptPage(dek, "row-1", payload);
    const tampered = `${envelope.ciphertext.slice(0, -4)}AAAA`;
    await expect(decryptPage(dek, "row-1", { ...envelope, ciphertext: tampered })).rejects.toBeDefined();
  });

  it("rejects AAD mismatches", async () => {
    const dek = await generateDek();
    const envelope = await encryptPage(dek, "row-1", payload);
    await expect(decryptPage(dek, "row-2", envelope)).rejects.toBeDefined();
  });

  it("uses fresh unique IVs", async () => {
    const dek = await generateDek();
    const one = await encryptPage(dek, "row-1", payload);
    const two = await encryptPage(dek, "row-1", payload);
    expect(one.iv).not.toBe(two.iv);
  });

  it("wraps and unwraps the DEK and verifies the passphrase", async () => {
    const params = createKdfParams();
    const kek = await deriveKek("correct horse battery staple", params);
    const dek = await generateDek(true);
    const wrapped = await wrapDek(kek, dek);
    const verifier = await createVerifier(kek);
    const unwrapped = await unwrapDek(kek, wrapped);
    await expect(verifyPassphrase(kek, verifier)).resolves.toBe(true);
    await expect(decryptPage(unwrapped, "row-1", await encryptPage(dek, "row-1", payload))).resolves.toEqual(payload);

    const wrongKek = await deriveKek("wrong passphrase", params);
    await expect(verifyPassphrase(wrongKek, verifier)).resolves.toBe(false);
  });

  it("migrates missing schema version and rejects future versions", () => {
    expect(migratePagePayload({ title: "Legacy" }).schema_version).toBe(1);
    expect(() => migratePagePayload({ schema_version: 99 })).toThrow("Unsupported");
  });
});
