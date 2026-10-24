import assert from "node:assert/strict";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { canViewDocument } from "../src/lib/documents/access";
import { createLocalObjectStore } from "../src/lib/documents/local-store";
import { createS3ObjectStore } from "../src/lib/documents/s3-store";
import { buildStorageKey, MAX_DOCUMENT_BYTES, safeDisplayName, sniffContentType, validateUpload } from "../src/lib/documents/validation";
import type { Access } from "../src/lib/access-core";
import type { Share } from "../src/lib/types";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(64).fill(0)]);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0);
const ok = { title: "Blood test", kind: "report", fileName: "report.pdf" };

describe("upload validation", () => {
  it("accepts PDF, PNG and JPEG by their content", () => {
    for (const [file, type, ext] of [[PDF, "application/pdf", "pdf"], [PNG, "image/png", "png"], [JPG, "image/jpeg", "jpg"]] as const) {
      const r = validateUpload({ ...ok, bytes: file });
      assert.ok(r.ok);
      if (r.ok) { assert.equal(r.value.contentType, type); assert.equal(r.value.extension, ext); }
    }
  });
  it("decides the type from the bytes, not the file name", () => {
    const r = validateUpload({ ...ok, fileName: "scan.png", bytes: PDF });
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.value.contentType, "application/pdf");
  });
  it("rejects files that only pretend to be allowed types", () => {
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const exe = bytes(0x4d, 0x5a, 0x90); // MZ
    const zip = bytes(0x50, 0x4b, 0x03, 0x04);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    for (const [name, file] of [["a.pdf", html], ["a.png", exe], ["a.jpg", zip], ["a.png", svg]] as const) {
      const r = validateUpload({ ...ok, fileName: name, bytes: file });
      assert.ok(!r.ok && r.field === "file", name);
    }
  });
  it("rejects empty and oversized files", () => {
    assert.ok(!validateUpload({ ...ok, bytes: new Uint8Array(0) }).ok);
    const big = new Uint8Array(MAX_DOCUMENT_BYTES + 1); big.set(PDF);
    const r = validateUpload({ ...ok, bytes: big });
    assert.ok(!r.ok && /too large/.test(r.error));
    const exactly = new Uint8Array(MAX_DOCUMENT_BYTES); exactly.set(PDF);
    assert.ok(validateUpload({ ...ok, bytes: exactly }).ok);
  });
  it("validates title and kind", () => {
    assert.ok(!validateUpload({ ...ok, title: "   ", bytes: PDF }).ok);
    assert.ok(!validateUpload({ ...ok, title: "x".repeat(101), bytes: PDF }).ok);
    assert.ok(!validateUpload({ ...ok, kind: "malware", bytes: PDF }).ok);
    assert.ok(!validateUpload({ ...ok, title: "a\u0000b", bytes: PDF }).ok);
  });
  it("sniffs nothing from short or random data", () => {
    assert.equal(sniffContentType(new Uint8Array([1, 2])), null);
    assert.equal(sniffContentType(new Uint8Array(0)), null);
  });
});

describe("file names and storage keys", () => {
  it("strips paths and unsafe characters from display names", () => {
    assert.equal(safeDisplayName("../../etc/passwd"), "passwd");
    assert.equal(safeDisplayName("C:\\Users\\me\\scan.pdf"), "scan.pdf");
    assert.equal(safeDisplayName("evil\u202Efdp.exe"), "evilfdp.exe");
    assert.equal(safeDisplayName("a\u0000b<>\".pdf"), "ab.pdf");
    assert.equal(safeDisplayName("..."), "document");
    assert.equal(safeDisplayName("x".repeat(500)).length, 100);
  });
  it("builds storage keys only from server-controlled ids", () => {
    assert.equal(buildStorageKey("11111111-aaaa", "22222222-bbbb", "pdf"), "11111111-aaaa/22222222-bbbb.pdf");
  });
});

describe("local object store", () => {
  it("stores, reads and deletes by key, and deleting twice is fine", async () => {
    const store = createLocalObjectStore(await mkdtemp(path.join(tmpdir(), "medcloud-obj-")));
    const key = "11111111-aaaa/22222222-bbbb.pdf";
    assert.equal(await store.get(key), null);
    await store.put(key, PDF, "application/pdf");
    assert.deepEqual(await store.get(key), PDF);
    await store.delete(key);
    await store.delete(key);
    assert.equal(await store.get(key), null);
  });
  it("refuses path traversal and malformed keys", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "medcloud-obj-"));
    const store = createLocalObjectStore(path.join(dir, "objects"));
    for (const bad of ["../escape.pdf", "../../etc/passwd", "/etc/passwd", "a/../../b.pdf", "x\\y/z.pdf", "11111111/22222222.exe", "", "11111111-aaaa/22222222-bbbb.pdf/../../x.pdf"]) {
      await assert.rejects(store.put(bad, PDF, "application/pdf"), /Invalid storage key/, bad);
      await assert.rejects(store.get(bad), /Invalid storage key/, bad);
      await assert.rejects(store.delete(bad), /Invalid storage key/, bad);
    }
    assert.deepEqual(await readdir(dir), []); // nothing was written outside, nothing was created
  });
  it("never overwrites an existing object", async () => {
    const store = createLocalObjectStore(await mkdtemp(path.join(tmpdir(), "medcloud-obj-")));
    const key = "11111111-aaaa/22222222-bbbb.png";
    await store.put(key, PNG, "image/png");
    await assert.rejects(store.put(key, JPG, "image/jpeg"));
    assert.deepEqual(await store.get(key), PNG);
  });
});

describe("S3 object store (fake client; real AWS not tested)", () => {
  type Call = { name: string; input: Record<string, unknown> };
  const make = (respond?: (c: Call) => unknown) => {
    const calls: Call[] = [];
    const store = createS3ObjectStore({
      bucket: "b", region: "us-east-1",
      send: async (cmd) => {
        const c = { name: (cmd as object).constructor.name, input: (cmd as { input: Record<string, unknown> }).input };
        calls.push(c);
        return respond?.(c);
      },
    });
    return { store, calls };
  };
  const key = "11111111-aaaa/22222222-bbbb.pdf";
  it("writes encrypted, private objects and never sets a public ACL", async () => {
    const { store, calls } = make();
    await store.put(key, PDF, "application/pdf");
    assert.equal(calls[0].name, "PutObjectCommand");
    assert.equal(calls[0].input.ServerSideEncryption, "AES256");
    assert.equal(calls[0].input.ACL, undefined);
    assert.equal(calls[0].input.Bucket, "b");
    assert.equal(calls[0].input.Key, key);
  });
  it("reads bytes, maps NoSuchKey to null, and deletes", async () => {
    const { store } = make((c) => c.name === "GetObjectCommand" ? { Body: { transformToByteArray: async () => PDF } } : undefined);
    assert.deepEqual(await store.get(key), PDF);
    const missing = make(() => { throw Object.assign(new Error("x"), { name: "NoSuchKey" }); });
    assert.equal(await missing.store.get(key), null);
    const del = make();
    await del.store.delete(key);
    assert.equal(del.calls[0].name, "DeleteObjectCommand");
  });
  it("propagates other errors and rejects bad keys before calling AWS", async () => {
    const boom = make(() => { throw Object.assign(new Error("denied"), { name: "AccessDenied" }); });
    await assert.rejects(boom.store.get(key), /denied/);
    const { store, calls } = make();
    await assert.rejects(store.get("../x"), /Invalid storage key/);
    assert.equal(calls.length, 0);
  });
});

describe("who may open a document", () => {
  const share = (kind: Share["kind"]): Share => ({ id: "s", patientId: "p", granteeId: "g", kind, permission: "read", alertOnMissed: false, status: "active", createdAt: "" });
  const cases: [string, Access | null][] = [
    ["a caregiver", { kind: "caregiver", share: share("caregiver"), canPrescribe: false }],
    ["a professional", { kind: "professional", share: share("professional"), canPrescribe: true }],
  ];
  it("always lets the owner in", () => {
    assert.ok(canViewDocument({ kind: "self" }, { sharedWithCareTeam: false }));
  });
  it("lets the care team in only for documents the owner shared", () => {
    for (const [label, access] of cases) {
      assert.equal(canViewDocument(access, { sharedWithCareTeam: false }), false, `${label}, private`);
      assert.equal(canViewDocument(access, { sharedWithCareTeam: true }), true, `${label}, shared`);
    }
  });
  it("lets strangers in never", () => {
    assert.equal(canViewDocument(null, { sharedWithCareTeam: true }), false);
  });
});
