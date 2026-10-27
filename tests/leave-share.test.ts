// A caregiver or professional ending their own access, on both storage backends.
import assert from "node:assert/strict";
import { readFile, mkdtemp } from "node:fs/promises";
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
import { leaveShare } from "../src/lib/sharing/leave";
import { alertState } from "../src/lib/sharing/rules";

process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";
const PORT = 4598;
const endpoint = `http://127.0.0.1:${PORT}`;
let server: ReturnType<typeof dynalite>;
before(async () => {
  server = dynalite({ createTableMs: 0 });
  await new Promise<void>((res) => server.listen(PORT, res));
});
after(() => new Promise((res) => server.close(res)));

const backends: [string, () => Promise<Repository>][] = [
  ["local file", async () => createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-leave-")))],
  [
    "DynamoDB emulator",
    async () => {
      const TableName = `leave-${Math.random().toString(36).slice(2)}`;
      await new DynamoDBClient({ region: "us-east-1", endpoint }).send(
        new CreateTableCommand({
          TableName, BillingMode: "PAY_PER_REQUEST",
          AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
          KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
        }),
      );
      return createDynamoRepository({ tableName: TableName, region: "us-east-1", endpoint });
    },
  ],
];

for (const [label, make] of backends) {
  describe(`leaving a share (${label})`, () => {
    async function world() {
      const repo = await make();
      const mk = async (n: string) => (await repo.createUser({ name: n, email: `${n.toLowerCase()}@example.com`, passwordHash: "x" })).id;
      const [pat, carer, other, doc] = [await mk("Pat"), await mk("Carer"), await mk("Other"), await mk("Doc")];
      const share = (granteeId: string, kind: "caregiver" | "professional", alert = false) =>
        repo.upsertShare({ id: `s-${granteeId}-${kind}`, patientId: pat, granteeId, kind, permission: kind === "professional" ? "prescribe" : "read", alertOnMissed: alert, status: "active", createdAt: "t" });
      await share(carer, "caregiver", true);
      await share(other, "caregiver");
      await share(doc, "professional");
      return { repo, pat, carer, other, doc };
    }
    const viewer = (id: string, name: string) => ({ id, name });

    it("ends only the leaver's own access, audits it, and leaves the rest of the care team alone", async () => {
      const { repo, pat, carer, other, doc } = await world();
      assert.equal(await leaveShare(repo, viewer(carer, "Carer"), pat, "caregiver", "2026-10-27T00:00:00.000Z"), "left");
      assert.equal(await resolveAccess(repo, { id: carer }, pat), null);
      assert.deepEqual(await listActiveGrants(repo, carer), []);
      assert.equal((await resolveAccess(repo, { id: other }, pat))?.kind, "caregiver");
      assert.equal((await resolveAccess(repo, { id: doc, professional: { role: "doctor" } }, pat))?.kind, "professional");
      const log = await repo.listAudit(pat, 10);
      assert.equal(log.filter((e) => e.action === "access_left").length, 1);
      assert.equal(log[0].actorId, carer);
      assert.doesNotMatch(log[0].detail, /token|password|secret/i);
    });

    it("stops missed-dose alerts to the leaver (the share is no longer active)", async () => {
      const { repo, pat, carer } = await world();
      await leaveShare(repo, viewer(carer, "Carer"), pat, "caregiver", "t");
      const active = (await repo.listSharesByPatient(pat)).filter((s) => s.status === "active" && s.kind === "caregiver" && s.alertOnMissed);
      assert.deepEqual(active, []);
    });

    it("cannot end somebody else's access: the share looked up is always the signed-in user's own", async () => {
      const { repo, pat, carer, other } = await world();
      // Other tries to leave using Carer's id in every place they can influence: only their own share is looked up.
      assert.equal(await leaveShare(repo, viewer(other, "Other"), pat, "professional", "t"), "not_found"); // Other has no professional share
      assert.equal((await resolveAccess(repo, { id: carer }, pat))?.kind, "caregiver");
      assert.equal(await leaveShare(repo, viewer("stranger", "Stranger"), pat, "caregiver", "t"), "not_found");
      assert.equal((await resolveAccess(repo, { id: carer }, pat))?.kind, "caregiver");
      assert.equal((await repo.listAudit(pat, 10)).filter((e) => e.action === "access_left").length, 0);
    });

    it("rejects bad input uniformly and writes nothing", async () => {
      const { repo, pat, carer } = await world();
      for (const [p, k] of [["", "caregiver"], [pat, "admin"], [pat, undefined], [carer, "caregiver"], ["no-such-patient", "caregiver"]] as const) {
        assert.equal(await leaveShare(repo, viewer(carer, "Carer"), p, k, "t"), "not_found");
      }
      assert.equal((await resolveAccess(repo, { id: carer }, pat))?.kind, "caregiver");
      assert.equal((await repo.listAudit(pat, 10)).length, 0);
    });

    it("leaving twice is harmless and audited once; the patient can invite again afterwards", async () => {
      const { repo, pat, carer } = await world();
      assert.equal(await leaveShare(repo, viewer(carer, "Carer"), pat, "caregiver", "t1"), "left");
      assert.equal(await leaveShare(repo, viewer(carer, "Carer"), pat, "caregiver", "t2"), "not_found");
      assert.equal((await repo.listAudit(pat, 10)).filter((e) => e.action === "access_left").length, 1);
      await repo.upsertShare({ id: "again", patientId: pat, granteeId: carer, kind: "caregiver", permission: "read", alertOnMissed: false, status: "active", createdAt: "t3" });
      assert.equal((await resolveAccess(repo, { id: carer }, pat))?.kind, "caregiver");
    });
  });
}

describe("alert status shown to the patient", () => {
  it("is off, on, or on-but-not-being-sent when the channel really delivers and the caregiver is unconfirmed", () => {
    assert.equal(alertState({ alertOnMissed: false }, { emailVerifiedAt: undefined }, true), "off");
    assert.equal(alertState({ alertOnMissed: true }, { emailVerifiedAt: "2026-10-27T00:00:00Z" }, true), "on");
    assert.equal(alertState({ alertOnMissed: true }, {}, true), "on_unconfirmed");
    assert.equal(alertState({ alertOnMissed: true }, null, true), "on_unconfirmed");
    assert.equal(alertState({ alertOnMissed: true }, {}, false), "on"); // outbox simulation: nothing is held back
  });
});

describe("wiring", () => {
  it("the action takes the user from the session, not from the form (source guard)", async () => {
    const src = await readFile("src/lib/sharing/actions.ts", "utf8");
    const fn = src.slice(src.indexOf("export async function leaveShareAction"));
    assert.match(fn, /requireUser\(\)/);
    assert.match(fn, /leaveShare\(\s*getRepository\(\),\s*user,/);
    assert.doesNotMatch(fn, /granteeId/);
  });
});
