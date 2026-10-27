// Accepting an invitation that was delivered only by real email proves the invitee owns that mailbox.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
// @ts-expect-error dynalite ships no types
import dynalite from "dynalite";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { createDynamoRepository } from "../src/lib/repository/dynamodb";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import type { Repository } from "../src/lib/repository/types";
import { acceptanceConfirmsEmail, evaluateInvitation } from "../src/lib/sharing/rules";
import type { Invitation } from "../src/lib/types";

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

const inv = (over: Partial<Invitation> = {}): Invitation => ({
  id: "i1", patientId: "p1", inviteeEmail: "care@example.com", kind: "caregiver", permission: "read", alertOnMissed: false,
  tokenHash: "h1", status: "pending", expiresAt: "2999-01-01T00:00:00.000Z", createdAt: "2026-10-26T00:00:00.000Z", ...over,
});

describe("acceptanceConfirmsEmail", () => {
  it("confirms only when the link was delivered purely by email to that very address", () => {
    assert.equal(acceptanceConfirmsEmail(inv({ viaEmail: true }), "care@example.com"), true);
    assert.equal(acceptanceConfirmsEmail(inv({ viaEmail: true }), "  CARE@Example.com "), true);
  });
  it("never confirms when the link was shown to the inviter (outbox/dev) or the flag is missing", () => {
    assert.equal(acceptanceConfirmsEmail(inv({ viaEmail: false }), "care@example.com"), false);
    assert.equal(acceptanceConfirmsEmail(inv(), "care@example.com"), false);
  });
  it("never confirms a different address", () => {
    assert.equal(acceptanceConfirmsEmail(inv({ viaEmail: true }), "someone.else@example.com"), false);
  });
  it("a wrong account cannot even accept (so nothing is confirmed for it)", () => {
    const r = evaluateInvitation(inv({ viaEmail: true }), { email: "other@example.com", isProfessional: false }, new Date("2026-10-27T00:00:00Z"));
    assert.deepEqual(r, { ok: false, problem: "wrong_account" });
  });
});

const backends: [string, () => Promise<Repository>][] = [
  ["local file", async () => createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-ivc-")))],
  ["DynamoDB emulator", async () => {
    const TableName = `ivc-${Math.random().toString(36).slice(2)}`;
    await new DynamoDBClient({ region: "us-east-1", endpoint }).send(new CreateTableCommand({
      TableName, BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }, { AttributeName: "sk", AttributeType: "S" }],
      KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
    }));
    return createDynamoRepository({ tableName: TableName, region: "us-east-1", endpoint });
  }],
];

for (const [label, make] of backends) {
  describe(`invitation flag and verification persist (${label})`, () => {
    it("keeps viaEmail on the stored invitation and marks the user verified when told to", async () => {
      const repo = await make();
      const patient = await repo.createUser({ name: "Pat", email: "pat@example.com", passwordHash: "x" });
      const carer = await repo.createUser({ name: "Care", email: "care@example.com", passwordHash: "x" });
      await repo.createInvitation(inv({ patientId: patient.id, tokenHash: "tok-hash", viaEmail: true }));
      const found = await repo.getInvitationByTokenHash("tok-hash");
      assert.equal(found?.viaEmail, true);
      assert.equal((await repo.findUserById(carer.id))?.emailVerifiedAt, undefined);
      // This is what acceptInvitationAction does after a valid acceptance.
      if (found && acceptanceConfirmsEmail(found, carer.email)) await repo.updateUser(carer.id, { emailVerifiedAt: "2026-10-27T00:00:00.000Z" });
      assert.equal((await repo.findUserById(carer.id))?.emailVerifiedAt, "2026-10-27T00:00:00.000Z");
    });
  });
}

describe("wiring", () => {
  it("the invite action records viaEmail from the notifier, and acceptance applies it (source guard)", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile("src/lib/sharing/actions.ts", "utf8");
    assert.match(src, /viaEmail: getNotifier\(\)\.delivers/);
    assert.match(src, /acceptanceConfirmsEmail\(invitation, user\.email\)/);
  });
});
