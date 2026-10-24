import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
// @ts-expect-error dynalite ships no types
import dynalite from "dynalite";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { createDynamoRepository } from "../src/lib/repository/dynamodb";
import { DuplicateEmailError } from "../src/lib/repository/errors";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import type { Repository } from "../src/lib/repository/types";
import type { NewMedicine } from "../src/lib/types";

const med = (name: string, over: Partial<NewMedicine> = {}): NewMedicine => ({
  name,
  dosage: "1 tablet",
  frequency: "daily",
  times: ["08:00"],
  startDate: "2026-10-01",
  trackFrom: "2026-10-01",
  ...over,
});

/** The same behaviour is required from every storage backend. */
function contract(label: string, make: () => Promise<Repository>) {
  describe(`repository contract: ${label}`, () => {
    let repo: Repository;
    let alice: string;
    let bob: string;
    before(async () => {
      repo = await make();
      alice = (await repo.createUser({ name: "Alice", email: "Alice@Example.com", passwordHash: "x" })).id;
      bob = (await repo.createUser({ name: "Bob", email: "bob@example.com", passwordHash: "x" })).id;
    });

    it("finds users by email case-insensitively and by id", async () => {
      assert.equal((await repo.findUserByEmail("alice@example.COM"))?.id, alice);
      assert.equal((await repo.findUserById(bob))?.name, "Bob");
      assert.equal(await repo.findUserByEmail("nobody@example.com"), null);
    });

    it("rejects a duplicate email regardless of case", async () => {
      await assert.rejects(
        repo.createUser({ name: "A2", email: "ALICE@example.com", passwordHash: "y" }),
        DuplicateEmailError,
      );
    });

    it("creates, lists (sorted), gets and updates medicines", async () => {
      const z = await repo.createMedicine(alice, med("Zinc"));
      await repo.createMedicine(alice, med("Aspirin", { endDate: "2026-12-01" }));
      assert.deepEqual((await repo.listMedicines(alice)).map((m) => m.name), ["Aspirin", "Zinc"]);
      assert.equal((await repo.getMedicine(alice, z.id))?.name, "Zinc");
      const updated = await repo.updateMedicine(alice, z.id, med("Zinc B", { times: ["09:00", "21:00"] }));
      assert.equal(updated?.name, "Zinc B");
      assert.deepEqual((await repo.getMedicine(alice, z.id))?.times, ["09:00", "21:00"]);
      assert.equal(updated?.createdAt, z.createdAt);
    });

    it("clears optional fields on update instead of merging", async () => {
      const m = await repo.createMedicine(alice, med("Clearable", { endDate: "2026-11-01", notes: "n" }));
      const u = await repo.updateMedicine(alice, m.id, med("Clearable"));
      assert.equal(u?.endDate, undefined);
      assert.equal((await repo.getMedicine(alice, m.id))?.endDate, undefined);
      assert.equal((await repo.getMedicine(alice, m.id))?.notes, undefined);
    });

    it("never exposes one user's medicines or doses to another", async () => {
      const m = await repo.createMedicine(alice, med("Private"));
      assert.equal(await repo.getMedicine(bob, m.id), null);
      assert.equal(await repo.updateMedicine(bob, m.id, med("Hacked")), null);
      assert.equal(await repo.deleteMedicine(bob, m.id), false);
      assert.equal(await repo.recordDose(bob, { medicineId: m.id, date: "2026-10-05", time: "08:00", status: "taken" }), null);
      assert.equal((await repo.getMedicine(alice, m.id))?.name, "Private");
      assert.ok(!(await repo.listMedicines(bob)).some((x) => x.id === m.id));
    });

    it("records one log per dose, replaces status, lists by inclusive range, and undoes", async () => {
      const m = await repo.createMedicine(alice, med("Doses"));
      const key = { medicineId: m.id, date: "2026-10-05", time: "08:00" };
      await repo.recordDose(alice, { ...key, status: "taken" });
      await repo.recordDose(alice, { ...key, status: "skipped" }); // replaces, no duplicate
      await repo.recordDose(alice, { medicineId: m.id, date: "2026-10-07", time: "08:00", status: "taken" });
      await repo.recordDose(alice, { medicineId: m.id, date: "2026-10-09", time: "08:00", status: "taken" });
      const inRange = (await repo.listDoseLogs(alice, "2026-10-05", "2026-10-07")).filter((l) => l.medicineId === m.id);
      assert.deepEqual(inRange.map((l) => `${l.date}:${l.status}`), ["2026-10-05:skipped", "2026-10-07:taken"]);
      assert.equal((await repo.listDoseLogs(bob, "2026-10-01", "2026-10-31")).length, 0);
      assert.equal(await repo.clearDose(alice, key), true);
      assert.equal(await repo.clearDose(alice, key), false);
      assert.equal((await repo.listDoseLogs(alice, "2026-10-05", "2026-10-05")).filter((l) => l.medicineId === m.id).length, 0);
    });

    it("deleting a medicine removes its dose history but not other medicines'", async () => {
      const a = await repo.createMedicine(alice, med("DelA"));
      const b = await repo.createMedicine(alice, med("DelB"));
      for (const x of [a, b]) {
        await repo.recordDose(alice, { medicineId: x.id, date: "2026-11-02", time: "08:00", status: "taken" });
      }
      assert.equal(await repo.deleteMedicine(alice, a.id), true);
      assert.equal(await repo.deleteMedicine(alice, a.id), false);
      assert.equal(await repo.getMedicine(alice, a.id), null);
      const logs = await repo.listDoseLogs(alice, "2026-11-02", "2026-11-02");
      assert.deepEqual(logs.map((l) => l.medicineId), [b.id]);
    });

    it("stores profile settings and keeps the reminder work list in sync", async () => {
      const u = await repo.updateUser(alice, {
        timeZone: "Asia/Calcutta",
        reminders: { emailEnabled: true, missedAfterMinutes: 60 },
      });
      assert.equal(u?.timeZone, "Asia/Calcutta");
      assert.ok((await repo.listReminderUserIds()).includes(alice));
      assert.ok(!(await repo.listReminderUserIds()).includes(bob));
      // turning own reminders off keeps the user listed: caregiver alerts may still apply
      await repo.updateUser(alice, { reminders: { emailEnabled: false, missedAfterMinutes: 30 } });
      assert.ok((await repo.listReminderUserIds()).includes(alice));
      assert.equal((await repo.findUserById(alice))?.reminders?.missedAfterMinutes, 30);
      assert.equal(await repo.updateUser("no-such-user", { timeZone: "UTC" }), null);
      assert.equal((await repo.findUserById(alice))?.passwordHash, "x"); // untouched
    });

    it("invitations: lookup by token hash, single-use resolution, patient scoping", async () => {
      const inv = {
        id: "inv-1", patientId: alice, inviteeEmail: "care@example.com", kind: "caregiver" as const,
        permission: "read" as const, alertOnMissed: true, tokenHash: "hash-1", status: "pending" as const,
        expiresAt: "2099-01-01T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z",
      };
      await repo.createInvitation(inv);
      assert.equal((await repo.getInvitationByTokenHash("hash-1"))?.id, "inv-1");
      assert.equal(await repo.getInvitationByTokenHash("nope"), null);
      assert.deepEqual((await repo.listInvitations(alice)).map((i) => i.id), ["inv-1"]);
      assert.equal((await repo.listInvitations(bob)).length, 0);
      // another patient cannot resolve it
      assert.equal(await repo.resolveInvitation(bob, "inv-1", "accepted", "t"), null);
      // exactly one of two simultaneous accepts wins
      const results = await Promise.all([
        repo.resolveInvitation(alice, "inv-1", "accepted", "2026-10-02T00:00:00.000Z"),
        repo.resolveInvitation(alice, "inv-1", "declined", "2026-10-02T00:00:00.000Z"),
      ]);
      assert.equal(results.filter(Boolean).length, 1);
      assert.equal(await repo.resolveInvitation(alice, "inv-1", "revoked", "t"), null);
    });

    it("shares: upsert, get, list by patient and grantee, alert flag, revoke, re-activate", async () => {
      const carer = (await repo.createUser({ name: "Cara", email: "cara@example.com", passwordHash: "x" })).id;
      const share = {
        id: "s1", patientId: alice, granteeId: carer, kind: "caregiver" as const, permission: "read" as const,
        alertOnMissed: false, status: "active" as const, createdAt: "2026-10-01T00:00:00.000Z",
      };
      await repo.upsertShare(share);
      assert.equal((await repo.getShare(alice, carer, "caregiver"))?.status, "active");
      assert.equal(await repo.getShare(alice, carer, "professional"), null);
      assert.equal(await repo.getShare(bob, carer, "caregiver"), null);
      assert.ok((await repo.listSharesByPatient(alice)).some((x) => x.granteeId === carer));
      assert.ok((await repo.listSharesByGrantee(carer)).some((x) => x.patientId === alice));
      assert.equal((await repo.listSharesByGrantee(bob)).length, 0);
      assert.equal((await repo.setShareAlert(alice, carer, "caregiver", true))?.alertOnMissed, true);
      assert.equal(await repo.setShareAlert(bob, carer, "caregiver", true), null);
      assert.equal(await repo.revokeShare(bob, carer, "caregiver", "t"), null); // not bob's share
      const revoked = await repo.revokeShare(alice, carer, "caregiver", "2026-10-03T00:00:00.000Z");
      assert.equal(revoked?.status, "revoked");
      assert.equal((await repo.getShare(alice, carer, "caregiver"))?.status, "revoked");
      assert.equal((await repo.listSharesByGrantee(carer)).find((x) => x.patientId === alice)?.status, "revoked");
      assert.equal(await repo.revokeShare(alice, carer, "caregiver", "t"), null); // already revoked
      assert.equal(await repo.setShareAlert(alice, carer, "caregiver", false), null); // revoked shares can't change
      await repo.upsertShare({ ...share, id: "s2", createdAt: "2026-10-05T00:00:00.000Z" });
      assert.equal((await repo.getShare(alice, carer, "caregiver"))?.status, "active");
    });

    it("audit log is per patient, newest first, limited", async () => {
      for (const n of [1, 2, 3]) {
        await repo.appendAudit({ patientId: bob, actorId: bob, actorName: "Bob", action: "invite_sent", detail: `n${n}` });
        await new Promise((r) => setTimeout(r, 3));
      }
      const log = await repo.listAudit(bob, 2);
      assert.deepEqual(log.map((e) => e.detail), ["n3", "n2"]);
      assert.ok((await repo.listAudit(alice, 50)).every((e) => e.patientId === alice));
    });

    it("professional codes are single-use, unexpired and unforgeable", async () => {
      const code = {
        tokenHash: "code-hash", email: "doc@example.com", role: "doctor" as const, status: "pending" as const,
        expiresAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z",
      };
      await repo.createProfessionalCode(code);
      await repo.createProfessionalCode({ ...code, tokenHash: "expired-hash", expiresAt: "2026-10-02T00:00:00.000Z" });
      const T = "2026-10-10T00:00:00.000Z";
      assert.equal(await repo.consumeProfessionalCode("unknown", alice, "doc@example.com", T), null);
      assert.equal(await repo.consumeProfessionalCode("expired-hash", alice, "doc@example.com", T), null);
      // issued to doc@example.com: another account's email must not spend it
      assert.equal(await repo.consumeProfessionalCode("code-hash", bob, "bob@example.com", T), null);
      const both = await Promise.all([
        repo.consumeProfessionalCode("code-hash", alice, "DOC@example.com", T),
        repo.consumeProfessionalCode("code-hash", bob, "doc@example.com", T),
      ]);
      assert.equal(both.filter(Boolean).length, 1);
      assert.equal(await repo.consumeProfessionalCode("code-hash", bob, "doc@example.com", T), null);
    });

    it("documents: owner-scoped CRUD and sharing flag", async () => {
      const doc = {
        id: "d1", ownerId: alice, title: "Rx", kind: "prescription" as const, originalName: "rx.pdf",
        contentType: "application/pdf" as const, size: 10, sha256: "abc", storageKey: "docs/x/d1.pdf",
        sharedWithCareTeam: false, createdAt: "2026-10-01T00:00:00.000Z",
      };
      await repo.createDocument(doc);
      assert.equal((await repo.getDocument(alice, "d1"))?.title, "Rx");
      assert.equal(await repo.getDocument(bob, "d1"), null);
      assert.equal((await repo.listDocuments(bob)).length, 0);
      assert.equal(await repo.setDocumentShared(bob, "d1", true), null);
      assert.equal((await repo.setDocumentShared(alice, "d1", true))?.sharedWithCareTeam, true);
      assert.equal(await repo.deleteDocument(bob, "d1"), null);
      assert.equal((await repo.deleteDocument(alice, "d1"))?.storageKey, "docs/x/d1.pdf");
      assert.equal(await repo.getDocument(alice, "d1"), null);
    });

    it("notification log: one winner under races, retries after failure, attempt cap, stale recovery", async () => {
      const base = { key: "reminder|m1|2026-10-05|08:00", kind: "reminder" as const, recipientId: alice, patientId: alice, date: "2026-10-05" };
      const t0 = "2026-10-05T02:30:00.000Z";
      const racers = await Promise.all([1, 2, 3].map(() => repo.claimNotification(base, t0, 3)));
      assert.equal(racers.filter(Boolean).length, 1);
      assert.equal(await repo.claimNotification(base, t0, 3), null); // in progress
      await repo.finishNotification(alice, base.date, base.key, "failed", t0, "SES_THROTTLED");
      assert.equal((await repo.listNotifications(alice, base.date))[0].lastErrorCode, "SES_THROTTLED");
      assert.equal((await repo.claimNotification(base, t0, 3))?.attempts, 2); // retry after failure
      await repo.finishNotification(alice, base.date, base.key, "sent", t0);
      assert.equal(await repo.claimNotification(base, t0, 3), null); // never again once sent
      assert.equal((await repo.listNotifications(alice, base.date))[0].lastErrorCode, undefined);

      const other = { ...base, key: "reminder|m2|2026-10-05|09:00" };
      await repo.claimNotification(other, t0, 2);
      await repo.finishNotification(alice, base.date, other.key, "failed", t0, "X");
      await repo.claimNotification(other, t0, 2);
      await repo.finishNotification(alice, base.date, other.key, "failed", t0, "X");
      assert.equal(await repo.claimNotification(other, t0, 2), null); // out of attempts

      const stuck = { ...base, key: "reminder|m3|2026-10-05|10:00" };
      await repo.claimNotification(stuck, "2026-10-05T04:00:00.000Z", 3);
      assert.equal(await repo.claimNotification(stuck, "2026-10-05T04:05:00.000Z", 3), null); // still fresh
      assert.equal((await repo.claimNotification(stuck, "2026-10-05T04:20:00.000Z", 3))?.attempts, 2); // stalled -> retry
      assert.equal((await repo.listNotifications(bob, base.date)).length, 0); // per-recipient
    });
  });
}

contract("local JSON file", async () => createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-"))));

// DynamoDB: the real AWS SDK talks to dynalite, an in-process DynamoDB emulator. This proves the
// query/key design works; it does NOT prove connectivity to a real AWS account.
let server: ReturnType<typeof dynalite>;
const PORT = 4599;
const endpoint = `http://127.0.0.1:${PORT}`;
process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";

before(async () => {
  server = dynalite({ createTableMs: 0 });
  await new Promise<void>((res) => server.listen(PORT, res));
  await new DynamoDBClient({ region: "us-east-1", endpoint }).send(
    new CreateTableCommand({
      TableName: "medcloud-test",
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
    }),
  );
});
after(async () => {
  await new Promise((res) => server.close(res));
  await rm(path.join(tmpdir(), "x"), { force: true });
});

contract("DynamoDB (dynalite emulator)", async () =>
  createDynamoRepository({ tableName: "medcloud-test", region: "us-east-1", endpoint }),
);
