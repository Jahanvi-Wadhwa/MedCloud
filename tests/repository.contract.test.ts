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
