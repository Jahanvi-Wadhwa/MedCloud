// Regression tests for security-review finding M2: sign-up throttling, email verification and
// invitation emails that carry no private information in the subject.
import assert from "node:assert/strict";
import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SignJWT } from "jose";
import {
  createVerificationToken,
  mayUseEmailFeatures,
  readVerificationToken,
  requiresVerifiedEmail,
} from "../src/lib/auth/email-verification";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import { MAX_PER_RECIPIENT_PER_DAY, runReminders } from "../src/lib/reminders/run";
import { buildInvitationEmail, INVITATION_SUBJECT } from "../src/lib/sharing/rules";
import type { EmailMessage, Notifier } from "../src/lib/notify/types";

const SECRET = "s".repeat(40);
const OTHER = "t".repeat(40);
const read = (f: string) => readFile(path.join(process.cwd(), f), "utf8");

describe("sign-up throttling wiring", () => {
  it("the sign-up action throttles before an account is created (behaviour: tests/signup-limit.test.ts)", async () => {
    const src = await read("src/lib/auth/actions.ts");
    const signUp = src.slice(src.indexOf("export async function signUp"), src.indexOf("export async function signIn"));
    assert.ok(signUp.indexOf("allowSignUp(") > 0);
    assert.ok(signUp.indexOf("allowSignUp(") < signUp.indexOf("createUser("));
  });
});

describe("email verification tokens", () => {
  it("round-trips and normalises the address", async () => {
    const t = await createVerificationToken(SECRET, "user-1", "  Pat@Example.COM ");
    assert.deepEqual(await readVerificationToken(SECRET, t), { userId: "user-1", email: "pat@example.com" });
  });

  it("rejects a token signed with another secret, a tampered token and garbage", async () => {
    const t = await createVerificationToken(SECRET, "user-1", "pat@example.com");
    assert.equal(await readVerificationToken(OTHER, t), null);
    assert.equal(await readVerificationToken(SECRET, t.slice(0, -2) + "xx"), null);
    assert.equal(await readVerificationToken(SECRET, "not-a-token"), null);
    assert.equal(await readVerificationToken(SECRET, ""), null);
  });

  it("rejects an expired token", async () => {
    // Same key derivation, signed in the past, to prove expiry is enforced.
    const { createHmac } = await import("node:crypto");
    const key = new Uint8Array(createHmac("sha256", SECRET).update("medcloud:email-verification:v1").digest());
    const past = Math.floor(Date.now() / 1000) - 3 * 24 * 3600;
    const expired = await new SignJWT({ email: "pat@example.com" })
      .setProtectedHeader({ alg: "HS256", typ: "mc-verify" })
      .setSubject("user-1")
      .setAudience("medcloud:verify-email")
      .setIssuedAt(past)
      .setExpirationTime(past + 3600)
      .sign(key);
    assert.equal(await readVerificationToken(SECRET, expired), null);
  });

  it("a session cookie is not a verification token, and the reverse", async () => {
    const session = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("user-1").setIssuedAt().setExpirationTime("7d").sign(new TextEncoder().encode(SECRET));
    assert.equal(await readVerificationToken(SECRET, session), null);
    // A verification token must not verify as a session (different key and no session shape).
    const { jwtVerify } = await import("jose");
    const v = await createVerificationToken(SECRET, "user-1", "pat@example.com");
    await assert.rejects(jwtVerify(v, new TextEncoder().encode(SECRET), { algorithms: ["HS256"] }));
  });

  it("is not sent, and nothing is marked verified, when no real email channel exists (source guard)", async () => {
    const mail = await read("src/lib/auth/verification-mail.ts");
    assert.match(mail, /if \(!notifier\.delivers\) return false;/);
    const sign = await read("src/lib/auth/actions.ts");
    assert.doesNotMatch(sign, /emailVerifiedAt/); // sign-up and sign-in never set it
    const act = await read("src/lib/auth/verification-actions.ts");
    // Marking verified happens only after the signed token matches the signed-in user and address.
    assert.match(act, /claim\.userId === user\.id && claim\.email === user\.email/);
  });
});

describe("verification link survives the sign-in redirect", () => {
  it("a real verification path is accepted by the post-sign-in redirect guard", async () => {
    const { safeNext } = await import("../src/lib/auth/next");
    const t = await createVerificationToken(SECRET, "3f2504e0-4f89-41d3-9a0c-0305e82c3301", "someone.with.a.long.address@example.com");
    const p = `/verify-email/${t}`;
    assert.equal(safeNext(p), p);
    assert.equal(safeNext("//evil.example"), "/dashboard");
    assert.equal(safeNext(`/${"a".repeat(700)}`), "/dashboard");
  });
});

describe("who may use email features", () => {
  it("requires a confirmed address only when emails really leave the machine", () => {
    assert.equal(requiresVerifiedEmail(true), true);
    assert.equal(requiresVerifiedEmail(false), false);
    assert.equal(mayUseEmailFeatures({}, false), true); // outbox simulation: nothing can be abused
    assert.equal(mayUseEmailFeatures({}, true), false);
    assert.equal(mayUseEmailFeatures({ emailVerifiedAt: "2026-10-26T00:00:00Z" }, true), true);
  });

  it("invitations and reminder opt-in are gated by it (source guard)", async () => {
    const inv = await read("src/lib/sharing/actions.ts");
    const gate = inv.indexOf("mayUseEmailFeatures(");
    assert.ok(gate > 0 && gate < inv.indexOf("createInvitation("));
    const rem = await read("src/lib/reminders/actions.ts");
    assert.match(rem, /mayUseEmailFeatures\(/);
  });
});

describe("invitation email", () => {
  it("has a fixed subject that cannot carry names or health information", () => {
    for (const name of ["Pat", "Click http://evil.example NOW", "Pat has diabetes", "Pat\r\nBcc: x@y.z"]) {
      const m = buildInvitationEmail({ inviterName: name, kind: "caregiver", link: "http://x/invite/t" });
      assert.equal(m.subject, INVITATION_SUBJECT);
      assert.doesNotMatch(m.subject, /Pat|evil|diabetes|Bcc/);
    }
  });

  it("names the inviter only in the body, with the link and expiry", () => {
    const m = buildInvitationEmail({ inviterName: "Pat", kind: "professional", link: "http://x/invite/tok" });
    assert.match(m.text, /^Pat \(a MedCloud user\)/);
    assert.match(m.text, /http:\/\/x\/invite\/tok/);
    assert.match(m.text, /7 days/);
    assert.match(m.text, /healthcare professional/);
  });

  it("the invite action builds its email only through buildInvitationEmail (source guard)", async () => {
    const src = await read("src/lib/sharing/actions.ts");
    assert.match(src, /buildInvitationEmail\(/);
    assert.doesNotMatch(src, /subject:\s*`/);
  });

  it("invitation quotas go through withInviteQuota (behaviour: tests/invite-quota.test.ts)", async () => {
    assert.match(await read("src/lib/sharing/actions.ts"), /withInviteQuota</);
  });
});

describe("reminder worker and unverified addresses", () => {
  function notifier(delivers: boolean): Notifier & { sent: EmailMessage[] } {
    const sent: EmailMessage[] = [];
    return { channel: delivers ? "ses" : "outbox", delivers, sent, async send(m) { sent.push(m); } };
  }

  async function world(verified: boolean) {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-ver-")));
    const pat = await repo.createUser({ name: "Pat", email: "pat@example.com", passwordHash: "x" });
    await repo.updateUser(pat.id, { timeZone: "Asia/Calcutta", reminders: { emailEnabled: true, missedAfterMinutes: 60 } });
    if (verified) await repo.updateUser(pat.id, { emailVerifiedAt: "2026-10-25T00:00:00.000Z" });
    await repo.createMedicine(pat.id, { name: "Metformin", dosage: "500 mg", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", trackFrom: "2026-10-01" });
    return repo;
  }
  const due = new Date("2026-10-24T03:30:00Z"); // 09:00 in Calcutta, an hour after the 08:00 dose

  it("sends nothing to an unconfirmed address when a real channel is configured", async () => {
    const n = notifier(true);
    const summary = await runReminders({ repo: await world(false), notifier: n, now: due, log: () => undefined });
    assert.equal(n.sent.length, 0);
    assert.equal(summary.sent, 0);
  });

  it("sends to a confirmed address on a real channel", async () => {
    const n = notifier(true);
    await runReminders({ repo: await world(true), notifier: n, now: due, log: () => undefined });
    assert.equal(n.sent.length, 1);
  });

  it("keeps working unchanged on the local outbox simulation", async () => {
    const n = notifier(false);
    await runReminders({ repo: await world(false), notifier: n, now: due, log: () => undefined });
    assert.equal(n.sent.length, 1);
    assert.ok(MAX_PER_RECIPIENT_PER_DAY > 0);
  });
});

describe("repository", () => {
  it("never sets emailVerifiedAt on sign-up, only when explicitly patched", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-ver-")));
    const u = await repo.createUser({ name: "A", email: "a@example.com", passwordHash: "x" });
    assert.equal((await repo.findUserById(u.id))?.emailVerifiedAt, undefined);
    await repo.updateUser(u.id, { emailVerifiedAt: "2026-10-26T00:00:00.000Z" });
    assert.equal((await repo.findUserById(u.id))?.emailVerifiedAt, "2026-10-26T00:00:00.000Z");
  });
});
