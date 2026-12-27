import { describe, expect, it } from "vitest";
import {
  createKdfParams,
  deriveKek,
  encryptBytes,
  decryptPage,
  encryptPage,
  generateDek,
  rewrapDek,
  unwrapDek,
  wrapDek,
  createVerifier,
  verifyPassphrase,
  migratePagePayload,
  extractDocumentText,
  extractEnvironmentBlocks,
  extractDocumentFields,
  collectPageLinks
} from "../src/index.js";

const payload = {
  title: "GitHub",
  icon: "🐙",
  cover_color: "#111827",
  tags: ["work"],
  sort_key: "a0",
  template_id: null,
  content: {
    type: "doc" as const,
    content: [
      { type: "paragraph", content: [{ type: "text", text: "hello", marks: [{ type: "secret" }] }] },
      { type: "paragraph" }
    ]
  },
  blocks: [{ id: "a0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "text", data: "hello" }],
  schema_version: 2 as const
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

  it("migrates legacy block types while retaining the original blocks", () => {
    const blocks = [
      { id: "a0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "heading", data: { text: "Title", level: 1 } },
      { id: "b0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "checklist", data: { checked: true, text: "Done" } },
      { id: "c0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "field", data: { label: "Token", value: "private", secret: true } },
      { id: "d0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "env_block", data: { rows: [{ key: "API_KEY", value: "private", secret: true }] } },
      { id: "e0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "kv_table", data: { rows: [{ key: "region", value: "west" }] } },
      { id: "f0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "page_link", data: { pageId: "page-id" } },
      { id: "a1c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "table", data: { columns: [{ id: "key", name: "Key" }], rows: [{ cells: { key: "value" } }] } }
    ];
    const migrated = migratePagePayload({ title: "Legacy", schema_version: 1, blocks });
    expect(migrated.schema_version).toBe(2);
    expect(migrated.blocks).toEqual(blocks);
    expect(migrated.content.content.map((node) => node.type)).toEqual([
      "heading", "taskList", "secretField", "environmentBlock", "keyValueTable", "pageLink", "table", "paragraph"
    ]);
    expect(migrated.content.content[2].attrs).toEqual({ label: "Token", value: "private", secret: true });
    expect(migrated.content.content.at(-1)).toEqual({ type: "paragraph" });
    const multiline = migratePagePayload({
      schema_version: 1,
      blocks: [{ id: "b1c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "text", data: { text: "line one\nline two" } }]
    });
    expect(multiline.content.content[0].content).toEqual([
      { type: "text", text: "line one" },
      { type: "hardBreak" },
      { type: "text", text: "line two" }
    ]);
  });

  it("decrypts an encrypted v1 payload into a v2 document without losing blocks", async () => {
    const dek = await generateDek();
    const legacy = {
      title: "Old page",
      icon: null,
      cover_color: null,
      tags: [],
      sort_key: "a0",
      template_id: null,
      blocks: [{ id: "a0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "text", data: { text: "legacy text" } }],
      schema_version: 1
    };
    const envelope = await encryptBytes(dek, new TextEncoder().encode(JSON.stringify(legacy)), "legacy-row");
    const decrypted = await decryptPage(dek, "legacy-row", envelope);
    expect(decrypted.schema_version).toBe(2);
    expect(decrypted.content.content[0]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "legacy text" }]
    });
    expect(decrypted.blocks).toEqual(legacy.blocks);
  });

  it("migrates missing schema version and rejects future versions", () => {
    expect(migratePagePayload({ title: "Legacy" }).schema_version).toBe(2);
    expect(() => migratePagePayload({ schema_version: 99 })).toThrow("Unsupported");
  });

  it("extracts framework-free text and excludes secret content by default", () => {
    const document = {
      type: "doc" as const,
      content: [
        { type: "paragraph", content: [
          { type: "text", text: "public" },
          { type: "text", text: " marked", marks: [{ type: "secret" }] }
        ] },
        { type: "secretField", attrs: { label: "Token", value: "private", secret: true } },
        { type: "environmentBlock", attrs: { language: "dotenv", rows: [
          { key: "MODE", value: "test", secret: false },
          { key: "API_KEY", value: "private", secret: true }
        ] } }
      ]
    };
    expect(extractDocumentText(document)).toBe("public MODE test API_KEY");
    expect(extractDocumentText(document, true)).toContain("private");
    expect(extractEnvironmentBlocks(document)[0].rows[1]).toEqual({ key: "API_KEY", value: "private", secret: true });
    expect(extractDocumentFields(document)[0]).toEqual({ label: "Token", value: "", secret: true, kind: "secretField" });
    expect(extractDocumentFields(document, true)[0].value).toBe("private");
  });

  it("migrates callout, toggle, and math blocks and collects nested page links", () => {
    const blocks = [
      { id: "a0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "callout", data: { icon: "⚠️", text: "Rotate keys quarterly" } },
      { id: "b0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "toggle", data: { title: "Backup steps", text: "Verify checksum" } },
      { id: "c0c54e3a-e4cf-4be5-b62e-cf5c4bdc63ad", type: "math", data: { expression: "2^256" } }
    ];
    const migrated = migratePagePayload({ title: "Rich", schema_version: 1, blocks });
    expect(migrated.content.content.map((node) => node.type)).toEqual(["callout", "toggle", "mathBlock", "paragraph"]);
    expect(extractDocumentText(migrated.content)).toContain("Rotate keys quarterly");
    expect(extractDocumentText(migrated.content)).toContain("Backup steps");
    expect(extractDocumentText(migrated.content)).toContain("2^256");

    const nestedDoc = {
      type: "doc" as const,
      content: [
        { type: "toggle", attrs: { title: "Links", open: true }, content: [{ type: "pageLink", attrs: { pageId: "p-1" } }] },
        { type: "pageLink", attrs: { pageId: "p-2" } },
        {
          type: "subscriptionTable",
          attrs: {
            rows: [{ service: "GitHub Pro", email: "dev@gmail.com", status: "active", cycle: "monthly", notes: "Team" }]
          }
        }
      ]
    };
    expect(collectPageLinks(nestedDoc)).toEqual(["p-1", "p-2"]);
    expect(extractDocumentText(nestedDoc)).toContain("GitHub Pro");
    expect(extractDocumentText(nestedDoc)).toContain("dev@gmail.com");
  });
});

describe("Vault setup compatibility and KDF safety", () => {
  it("rejects malformed, expensive or downgraded parameters before derivation", async () => {
    const params = createKdfParams();
    for (const overrides of [{ memory: 32768 }, { memory: 999999999 }, { iterations: 1000 }, { parallelism: 0 }, { hashLength: 16 }, { salt: "AA==" }]) {
      await expect(deriveKek("synthetic-only", { ...params, ...overrides })).rejects.toThrow();
    }
  });
  it("validates a randomized verifier by decryption, not deterministic ciphertext comparison", async () => {
    const params = createKdfParams();
    const kek = await deriveKek("Synthetic-only strong master passphrase", params);
    const first = await createVerifier(kek), second = await createVerifier(kek);
    expect(first.ciphertext).not.toEqual(second.ciphertext);
    expect(first.iv).not.toEqual(second.iv);
    expect(await verifyPassphrase(kek, first)).toBe(true);
    expect(await verifyPassphrase(kek, second)).toBe(true);
    expect(await verifyPassphrase(kek, { ...first, iv: second.iv })).toBe(false);
  });
});
