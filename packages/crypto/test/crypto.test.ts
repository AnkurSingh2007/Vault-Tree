import { describe, expect, it } from "vitest";
import {
  createKdfParams,
  deriveKek,
  decryptPage,
  encryptPage,
  generateDek,
  rewrapDek,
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

  it("changes the passphrase wrapper while preserving access to existing encrypted pages", async () => {
    const oldParams = createKdfParams();
    const newParams = createKdfParams();
    expect(newParams.salt).not.toBe(oldParams.salt);
    const oldKek = await deriveKek("old unique test passphrase", oldParams);
    const newKek = await deriveKek("new unique test passphrase", newParams);
    const dek = await generateDek(true);
    const originalWrapped = await wrapDek(oldKek, dek);
    const pages = await Promise.all([
      encryptPage(dek, "existing-row-1", payload),
      encryptPage(dek, "existing-row-2", { ...payload, title: "Supabase" })
    ]);

    const nextWrapped = await rewrapDek(oldKek, originalWrapped, newKek);
    const nextDek = await unwrapDek(newKek, nextWrapped);
    await expect(decryptPage(nextDek, "existing-row-1", pages[0])).resolves.toEqual(payload);
    await expect(decryptPage(nextDek, "existing-row-2", pages[1])).resolves.toEqual({ ...payload, title: "Supabase" });
    await expect(unwrapDek(oldKek, nextWrapped)).rejects.toBeDefined();

    const rollback = await rewrapDek(newKek, nextWrapped, oldKek);
    const restoredDek = await unwrapDek(oldKek, rollback);
    await expect(decryptPage(restoredDek, "existing-row-1", pages[0])).resolves.toEqual(payload);
    await expect(unwrapDek(newKek, rollback)).rejects.toBeDefined();

    const incorrectKek = await deriveKek("not the current key", oldParams);
    await expect(rewrapDek(incorrectKek, originalWrapped, newKek)).rejects.toBeDefined();
    await expect(unwrapDek(oldKek, originalWrapped)).resolves.toBeDefined();
  });

  it("migrates missing schema version and rejects future versions", () => {
    expect(migratePagePayload({ title: "Legacy" }).schema_version).toBe(1);
    expect(() => migratePagePayload({ schema_version: 99 })).toThrow("Unsupported");
  });
});
