import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { resolveAccess } from "../src/lib/access-core";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import { evaluateInvitation, validateInvite } from "../src/lib/sharing/rules";
import { hashToken, newSecretToken, safeEqual } from "../src/lib/tokens";
import { safeNext } from "../src/lib/auth/next";
import type { Invitation } from "../src/lib/types";

const inv = (over: Partial<Invitation> = {}): Invitation => ({
  id: "i1", patientId: "p", inviteeEmail: "care@example.com", kind: "caregiver", permission: "read",
  alertOnMissed: false, tokenHash: "h", status: "pending", expiresAt: "2026-10-30T00:00:00.000Z",
  createdAt: "2026-10-23T00:00:00.000Z", ...over,
});
const NOW = new Date("2026-10-24T00:00:00.000Z");
const viewer = { email: "Care@Example.com", isProfessional: false };

describe("invite validation", () => {
  it("normalises email and rejects self-invites, bad emails and unknown kinds", () => {
    assert.deepEqual(validateInvite({ email: " Care@Example.com ", kind: "caregiver", permission: "" }, "me@example.com"), {
      ok: true, value: { email: "care@example.com", kind: "caregiver", permission: "read" },
    });
    assert.equal(validateInvite({ email: "ME@example.com", kind: "caregiver", permission: "" }, "me@example.com").ok, false);
    assert.equal(validateInvite({ email: "nope", kind: "caregiver", permission: "" }, "me@example.com").ok, false);
    assert.equal(validateInvite({ email: "a@b.co", kind: "admin", permission: "" }, "me@example.com").ok, false);
  });
  it("never grants a caregiver prescribe permission, however the form is forged", () => {
    const r = validateInvite({ email: "a@b.co", kind: "caregiver", permission: "prescribe" }, "me@example.com");
    assert.ok(r.ok && r.value.permission === "read");
    const p = validateInvite({ email: "a@b.co", kind: "professional", permission: "prescribe" }, "me@example.com");
    assert.ok(p.ok && p.value.permission === "prescribe");
  });
});

describe("invitation evaluation", () => {
  it("accepts a pending, unexpired invitation for the invited address (case-insensitive)", () => {
    assert.deepEqual(evaluateInvitation(inv(), viewer, NOW), { ok: true });
  });
  it("rejects unknown, used, withdrawn, expired and wrong-account invitations", () => {
    const problem = (i: Invitation | null, v = viewer) => {
      const r = evaluateInvitation(i, v, NOW);
      return r.ok ? "ok" : r.problem;
    };
    assert.equal(problem(null), "invalid");
    assert.equal(problem(inv({ status: "accepted" })), "used");
    assert.equal(problem(inv({ status: "revoked" })), "used");
    assert.equal(problem(inv({ expiresAt: "2026-10-23T23:59:59.000Z" })), "expired");
    assert.equal(problem(inv(), { email: "other@example.com", isProfessional: false }), "wrong_account");
  });
  it("requires an activated professional account for professional invitations", () => {
    const i = inv({ kind: "professional" });
    assert.equal((evaluateInvitation(i, viewer, NOW) as { problem: string }).problem, "needs_professional");
    assert.deepEqual(evaluateInvitation(i, { ...viewer, isProfessional: true }, NOW), { ok: true });
  });
});

describe("tokens and redirects", () => {
  it("generates unique high-entropy tokens and stores only a hash", () => {
    const a = newSecretToken();
    assert.notEqual(a, newSecretToken());
    assert.ok(a.length >= 43);
    assert.notEqual(hashToken(a), a);
    assert.equal(hashToken(a), hashToken(a));
    assert.ok(safeEqual("x", "x") && !safeEqual("x", "y") && !safeEqual("x", "xx"));
  });
  it("only follows same-site relative paths after sign-in", () => {
    assert.equal(safeNext("/invite/abc_DEF-1"), "/invite/abc_DEF-1");
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", "", undefined, "/a b"]) {
      assert.equal(safeNext(bad), "/dashboard");
    }
  });
});

describe("access resolution (who may see whose data)", async () => {
  const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-acc-")));
  const mk = async (n: string) => (await repo.createUser({ name: n, email: `${n}@example.com`, passwordHash: "x" })).id;
  const [patient, carer, doc, stranger] = [await mk("pat"), await mk("car"), await mk("doc"), await mk("str")];
  const base = { patientId: patient, status: "active" as const, alertOnMissed: false, createdAt: "t" };
  await repo.upsertShare({ ...base, id: "1", granteeId: carer, kind: "caregiver", permission: "read" });
  await repo.upsertShare({ ...base, id: "2", granteeId: doc, kind: "professional", permission: "prescribe" });
  const prof = { id: doc, professional: { role: "doctor" as const } };

  it("the owner sees their own data", async () => {
    assert.deepEqual(await resolveAccess(repo, { id: patient }, patient), { kind: "self" });
  });
  it("an active caregiver gets read-only access to exactly that patient", async () => {
    const a = await resolveAccess(repo, { id: carer }, patient);
    assert.equal(a?.kind, "caregiver");
    assert.equal(a?.kind === "caregiver" && a.canPrescribe, false);
    assert.equal(await resolveAccess(repo, { id: carer }, stranger), null);
  });
  it("strangers and made-up ids get nothing", async () => {
    assert.equal(await resolveAccess(repo, { id: stranger }, patient), null);
    assert.equal(await resolveAccess(repo, { id: carer }, "not-a-user"), null);
    assert.equal(await resolveAccess(repo, { id: carer }, ""), null);
  });
  it("a professional share only works for an account that was activated as a professional", async () => {
    const a = await resolveAccess(repo, prof, patient);
    assert.ok(a?.kind === "professional" && a.canPrescribe);
    assert.equal(await resolveAccess(repo, { id: doc }, patient), null); // same user, not activated
  });
  it("a caregiver cannot upgrade themselves by claiming to be a professional", async () => {
    assert.equal((await resolveAccess(repo, { id: carer, professional: { role: "doctor" } }, patient))?.kind, "caregiver");
  });
  it("revocation takes effect immediately", async () => {
    await repo.revokeShare(patient, carer, "caregiver", "t");
    assert.equal(await resolveAccess(repo, { id: carer }, patient), null);
    await repo.revokeShare(patient, doc, "professional", "t");
    assert.equal(await resolveAccess(repo, prof, patient), null);
  });
});
