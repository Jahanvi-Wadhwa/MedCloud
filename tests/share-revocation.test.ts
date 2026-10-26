// Regression tests for security-review finding M1: a failed second write during revoke must never
// leave a revoked user able to see the patient, and the revoke must be safe to retry.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
// @ts-expect-error dynalite ships no types
import dynalite from "dynalite";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { listActiveGrants, resolveAccess } from "../src/lib/access-core";
import { createDynamoRepository } from "../src/lib/repository/dynamodb";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import type { Repository } from "../src/lib/repository/types";

process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";
const PORT = 4596;
const endpoint = `http://127.0.0.1:${PORT}`;
let server: ReturnType<typeof dynalite>;
before(async () => {
  server = dynalite({ createTableMs: 0 });
  await new Promise<void>((res) => server.listen(PORT, res));
  await new DynamoDBClient({ region: "us-east-1", endpoint }).send(
    new CreateTableCommand({
      TableName: "revoke-test",
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
    }),
  );
});
after(() => new Promise((res) => server.close(res)));

/** Makes any write to the grantee-side copy fail while `on` is true, like a throttled or dropped request. */
function faulty() {
  const state = { on: false };
  const repo = createDynamoRepository({
    tableName: "revoke-test",
    region: "us-east-1",
    endpoint,
    beforeSend: (command) => {
      const item = (command as { input?: { Item?: { pk?: string } } }).input?.Item;
      if (state.on && typeof item?.pk === "string" && item.pk.startsWith("GRANTEE#")) {
        throw Object.assign(new Error("simulated write failure"), { name: "ProvisionedThroughputExceededException" });
      }
    },
  });
  return { repo, state };
}

async function setup(repo: Repository, tag: string, alert = false) {
  const mk = async (n: string) => (await repo.createUser({ name: n, email: `${n}-${tag}@example.com`, passwordHash: "x" })).id;
  const patient = await mk("pat");
  const carer = await mk("car");
  await repo.upsertShare({ id: `s-${tag}`, patientId: patient, granteeId: carer, kind: "caregiver", permission: "read", alertOnMissed: alert, status: "active", createdAt: "t" });
  return { patient, carer };
}

describe("revoke with a failed second write (DynamoDB)", () => {
  it("denies access everywhere that matters and lists nothing, even though the discovery copy is stale", async () => {
    const { repo, state } = faulty();
    const { patient, carer } = await setup(repo, "a");
    assert.equal((await listActiveGrants(repo, carer)).length, 1);

    state.on = true;
    await assert.rejects(repo.revokeShare(patient, carer, "caregiver", "2026-10-26T00:00:00.000Z"), /simulated write failure/);
    state.on = false;

    // Premise of the bug: the stale copy still says "active".
    assert.equal((await repo.listSharesByGrantee(carer))[0].status, "active");
    // Authoritative record is revoked, so every access decision denies.
    assert.equal((await repo.getShare(patient, carer, "caregiver"))?.status, "revoked");
    assert.equal(await resolveAccess(repo, { id: carer }, patient), null);
    // The "Shared with me" list no longer shows the patient.
    assert.deepEqual(await listActiveGrants(repo, carer), []);
  });

  it("is safe to retry: the retry finishes the job once, then reports nothing left to do", async () => {
    const { repo, state } = faulty();
    const { patient, carer } = await setup(repo, "b");
    state.on = true;
    await assert.rejects(repo.revokeShare(patient, carer, "caregiver", "2026-10-26T00:00:00.000Z"));
    state.on = false;

    const retry = await repo.revokeShare(patient, carer, "caregiver", "2026-10-26T00:05:00.000Z");
    assert.equal(retry?.status, "revoked"); // not null, so the caller records the audit entry
    assert.equal((await repo.listSharesByGrantee(carer))[0].status, "revoked"); // copy healed
    assert.equal(await repo.revokeShare(patient, carer, "caregiver", "t"), null); // now fully done
  });

  it("a failed retry stays harmless and can be retried again", async () => {
    const { repo, state } = faulty();
    const { patient, carer } = await setup(repo, "c");
    state.on = true;
    await assert.rejects(repo.revokeShare(patient, carer, "caregiver", "t1"));
    await assert.rejects(repo.revokeShare(patient, carer, "caregiver", "t2"));
    assert.equal(await resolveAccess(repo, { id: carer }, patient), null);
    state.on = false;
    assert.ok(await repo.revokeShare(patient, carer, "caregiver", "t3"));
    assert.equal((await repo.listSharesByGrantee(carer))[0].status, "revoked");
  });

  it("revoking a share that never existed or belongs to someone else still returns null", async () => {
    const { repo } = faulty();
    const { patient, carer } = await setup(repo, "d");
    assert.equal(await repo.revokeShare(carer, patient, "caregiver", "t"), null);
    assert.equal(await repo.revokeShare(patient, "nobody", "caregiver", "t"), null);
  });

  it("a failed alert-flag update can be retried and heals the copy", async () => {
    const { repo, state } = faulty();
    const { patient, carer } = await setup(repo, "e");
    state.on = true;
    await assert.rejects(repo.setShareAlert(patient, carer, "caregiver", true));
    state.on = false;
    assert.equal((await repo.getShare(patient, carer, "caregiver"))?.alertOnMissed, true); // authoritative
    assert.equal((await repo.listSharesByGrantee(carer))[0].alertOnMissed, false); // stale copy, discovery only
    assert.equal((await repo.setShareAlert(patient, carer, "caregiver", true))?.alertOnMissed, true);
    assert.equal((await repo.listSharesByGrantee(carer))[0].alertOnMissed, true);
  });
});

describe("the grantee list never trusts the discovery copy (both backends)", () => {
  it("drops a stale 'active' copy whose authoritative record is revoked (local file)", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-rev-")));
    const { patient, carer } = await setup(repo, "f");
    await repo.revokeShare(patient, carer, "caregiver", "t");
    const stale = { ...(await repo.listSharesByGrantee(carer))[0], status: "active" as const };
    const withStaleCopy: Repository = { ...repo, listSharesByGrantee: async () => [stale] };
    assert.deepEqual(await listActiveGrants(withStaleCopy, carer), []);
  });

  it("returns the authoritative record for a genuinely active share", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-rev-")));
    const { patient, carer } = await setup(repo, "g", true);
    const grants = await listActiveGrants(repo, carer);
    assert.equal(grants.length, 1);
    assert.equal(grants[0].patientId, patient);
  });

  it("drops a copy that has no authoritative record at all", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-rev-")));
    const { carer } = await setup(repo, "h");
    const ghost = { id: "x", patientId: "someone-else", granteeId: carer, kind: "caregiver" as const, permission: "read" as const, alertOnMissed: false, status: "active" as const, createdAt: "t" };
    const r: Repository = { ...repo, listSharesByGrantee: async () => [ghost] };
    assert.deepEqual(await listActiveGrants(r, carer), []);
  });

  it("the /shared page reads grants only through the verifying helper (source guard)", async () => {
    const src = await readFile(path.join(process.cwd(), "src/app/(app)/shared/page.tsx"), "utf8");
    assert.match(src, /activeGrantsFor\(/);
    assert.doesNotMatch(src, /listSharesByGrantee/);
  });
});
