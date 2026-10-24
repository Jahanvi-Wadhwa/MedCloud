import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
// @ts-expect-error dynalite ships no types
import dynalite from "dynalite";
import { CreateTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { createDynamoRepository } from "../src/lib/repository/dynamodb";
import { createOutboxNotifier } from "../src/lib/notify/outbox";
import { createSesNotifier } from "../src/lib/notify/ses";
import { NotifyError, type EmailMessage, type Notifier } from "../src/lib/notify/types";
import { MAX_ATTEMPTS, MAX_PER_RECIPIENT_PER_DAY, runReminders } from "../src/lib/reminders/run";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import type { Repository } from "../src/lib/repository/types";
import type { NewMedicine } from "../src/lib/types";

// Asia/Calcutta is UTC+05:30, so 02:30Z is 08:00 local on 2026-10-24.
const at = (utc: string) => new Date(`2026-10-24T${utc}:00Z`);
const med = (over: Partial<NewMedicine> = {}): NewMedicine => ({
  name: "Metformin", dosage: "500 mg", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", trackFrom: "2026-10-01", ...over,
});

function recorder(fail?: () => string | null): Notifier & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    channel: "outbox", delivers: false, sent,
    async send(m) {
      const code = fail?.();
      if (code) throw new NotifyError(code);
      sent.push(m);
    },
  };
}

process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";
const PORT = 4597;
const endpoint = `http://127.0.0.1:${PORT}`;
let server: ReturnType<typeof dynalite>;
before(async () => {
  server = dynalite({ createTableMs: 0 });
  await new Promise<void>((res) => server.listen(PORT, res));
});
after(() => new Promise((res) => server.close(res)));

type Make = () => Promise<Repository>;
const backends: [string, Make][] = [
  ["local file", async () => createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-rem-")))],
  [
    "DynamoDB emulator",
    async () => {
      const TableName = `rem-${Math.random().toString(36).slice(2)}`;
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

async function world(make: Make) {
  const repo: Repository = await make();
  const mk = async (name: string, extra: object = {}) =>
    (await repo.createUser({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: "x", ...extra })).id;
  const pat = await mk("Pat");
  await repo.updateUser(pat, { timeZone: "Asia/Calcutta", reminders: { emailEnabled: true, missedAfterMinutes: 60 } });
  const cara = await mk("Cara");
  await repo.upsertShare({ id: "s", patientId: pat, granteeId: cara, kind: "caregiver", permission: "read", alertOnMissed: true, status: "active", createdAt: "t" });
  const m = await repo.createMedicine(pat, med());
  return { repo, pat, cara, m };
}

for (const [label, make] of backends) describe(`reminder worker (${label})`, () => {
  it("keeps medicine names and doses out of caregiver alerts but not the patient's own reminder", async () => {
    const { repo, cara, pat } = await world(make); const n = recorder();
    await runReminders({ repo, notifier: n, now: at("04:00"), log: () => undefined }); // 09:30 local: reminder + alert (1 h late)
    const own = n.sent.filter((m) => m.to === "pat@example.com");
    const alert = n.sent.filter((m) => m.to === "cara@example.com");
    assert.equal(own.length, 1);
    assert.equal(alert.length, 1);
    assert.match(own[0].text, /Metformin/);
    assert.doesNotMatch(alert[0].text, /Metformin|500 mg/);
    assert.match(alert[0].text, /Pat has not recorded a dose/);
    void cara; void pat;
  });

  it("does nothing before the dose is due", async () => {
    const { repo } = await world(make); const n = recorder();
    const r = await runReminders({ repo, notifier: n, now: at("02:00"), log: () => undefined }); // 07:30 local
    assert.equal(n.sent.length, 0); assert.equal(r.sent, 0);
  });

  it("reminds the patient in THEIR time zone, once, even if run many times", async () => {
    const { repo } = await world(make); const n = recorder();
    for (const t of ["02:30", "02:31", "02:40", "03:00"]) await runReminders({ repo, notifier: n, now: at(t), log: () => undefined });
    const toPat = n.sent.filter((m) => m.to === "pat@example.com");
    assert.equal(toPat.length, 1);
    assert.match(toPat[0].text, /Metformin \(500 mg\)[\s\S]*8:00 am/);
  });

  it("alerts the consenting caregiver only after the configured delay, exactly once", async () => {
    const { repo } = await world(make); const n = recorder();
    await runReminders({ repo, notifier: n, now: at("03:00"), log: () => undefined }); // 30 min late
    assert.equal(n.sent.filter((m) => m.to === "cara@example.com").length, 0);
    await runReminders({ repo, notifier: n, now: at("03:31"), log: () => undefined }); // 61 min late
    await runReminders({ repo, notifier: n, now: at("04:30"), log: () => undefined });
    const alerts = n.sent.filter((m) => m.to === "cara@example.com");
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].subject, /Pat may have missed a dose/);
  });

  it("does not notify for doses already taken or skipped", async () => {
    const { repo, pat, m } = await world(make); const n = recorder();
    await repo.recordDose(pat, { medicineId: m.id, date: "2026-10-24", time: "08:00", status: "taken" });
    await runReminders({ repo, notifier: n, now: at("02:35"), log: () => undefined });
    await runReminders({ repo, notifier: n, now: at("04:00"), log: () => undefined });
    assert.equal(n.sent.length, 0);
  });

  it("stops everything when the medicine is deleted, ended, or not yet started", async () => {
    for (const change of ["delete", "ended", "future"] as const) {
      const { repo, pat, m } = await world(make); const n = recorder();
      if (change === "delete") await repo.deleteMedicine(pat, m.id);
      if (change === "ended") await repo.updateMedicine(pat, m.id, med({ endDate: "2026-10-20" }));
      if (change === "future") await repo.updateMedicine(pat, m.id, med({ startDate: "2026-10-25", trackFrom: "2026-10-25" }));
      await runReminders({ repo, notifier: n, now: at("02:40"), log: () => undefined });
      await runReminders({ repo, notifier: n, now: at("04:00"), log: () => undefined });
      assert.equal(n.sent.length, 0, change);
    }
  });

  it("follows schedule changes: the new time notifies, the removed time does not", async () => {
    const { repo, pat, m } = await world(make); const n = recorder();
    await repo.updateMedicine(pat, m.id, med({ times: ["09:00"], trackFrom: "2026-10-24" }));
    await runReminders({ repo, notifier: n, now: at("02:40"), log: () => undefined }); // 08:10 local: old time
    assert.equal(n.sent.length, 0);
    await runReminders({ repo, notifier: n, now: at("03:35"), log: () => undefined }); // 09:05 local
    assert.equal(n.sent.filter((x) => x.to === "pat@example.com").length, 1);
  });

  it("respects consent: no alert when the patient turned it off, or access was revoked", async () => {
    const a = await world(make); const na = recorder();
    await a.repo.setShareAlert(a.pat, a.cara, "caregiver", false);
    await runReminders({ repo: a.repo, notifier: na, now: at("04:00"), log: () => undefined });
    assert.equal(na.sent.filter((m) => m.to === "cara@example.com").length, 0);
    const b = await world(make); const nb = recorder();
    await b.repo.revokeShare(b.pat, b.cara, "caregiver", "t");
    await runReminders({ repo: b.repo, notifier: nb, now: at("04:00"), log: () => undefined });
    assert.equal(nb.sent.filter((m) => m.to === "cara@example.com").length, 0);
  });

  it("still alerts caregivers when the patient switched their own email reminders off", async () => {
    const { repo, pat } = await world(make); const n = recorder();
    await repo.updateUser(pat, { reminders: { emailEnabled: false, missedAfterMinutes: 60 } });
    await runReminders({ repo, notifier: n, now: at("04:00"), log: () => undefined });
    assert.deepEqual(n.sent.map((m) => m.to), ["cara@example.com"]);
  });

  it("recovers from failures: retries later, up to the attempt limit, then gives up", async () => {
    const { repo, pat } = await world(make); let failing = true;
    const n = recorder(() => (failing ? "SES_Throttling" : null));
    const first = await runReminders({ repo, notifier: n, now: at("02:35"), log: () => undefined });
    assert.equal(first.failed, 1);
    const rec = (await repo.listNotifications(pat, "2026-10-24"))[0];
    assert.equal(rec.status, "failed"); assert.equal(rec.lastErrorCode, "SES_Throttling");
    failing = false;
    const retry = await runReminders({ repo, notifier: n, now: at("02:45"), log: () => undefined });
    assert.equal(retry.sent, 1);
    assert.equal((await repo.listNotifications(pat, "2026-10-24"))[0].status, "sent");
    await runReminders({ repo, notifier: n, now: at("02:55"), log: () => undefined });
    assert.equal(n.sent.filter((m) => m.to === "pat@example.com").length, 1);

    // a permanently failing channel stops after MAX_ATTEMPTS
    const other = await world(make); const bad = recorder(() => "DOWN"); let attempts = 0;
    const counting: Notifier = { ...bad, send: async (m) => { attempts++; return bad.send(m); } };
    for (let i = 0; i < 6; i++) await runReminders({ repo: other.repo, notifier: counting, now: at(`02:${30 + i * 2}`), log: () => undefined });
    assert.equal(attempts, MAX_ATTEMPTS * 1);
  });

  it("keeps a missed-dose alert alive across midnight", async () => {
    const { repo, pat } = await world(make); const n = recorder();
    await repo.updateMedicine(pat, (await repo.listMedicines(pat))[0].id, med({ times: ["23:30"] }));
    // 23:30 local on the 24th = 18:00Z; at 00:45 local on the 25th the dose is 75 minutes late.
    await runReminders({ repo, notifier: n, now: new Date("2026-10-24T19:15:00Z"), log: () => undefined });
    assert.equal(n.sent.filter((m) => m.to === "cara@example.com").length, 1);
  });

  it("caps notifications per recipient per day", async () => {
    const { repo, pat } = await world(make); const n = recorder();
    const id = (await repo.listMedicines(pat))[0].id;
    const times = Array.from({ length: 8 }, (_, i) => `0${i}:00`);
    await repo.updateMedicine(pat, id, med({ frequency: "custom", times, trackFrom: "2026-10-24" }));
    const r = await runReminders({ repo, notifier: n, now: at("04:00"), log: () => undefined });
    assert.ok(n.sent.filter((m) => m.to === "cara@example.com").length <= MAX_PER_RECIPIENT_PER_DAY);
    assert.equal(r.capped >= 0, true);
  });

  it("never logs names, emails or medicines", async () => {
    const { repo } = await world(make); const lines: string[] = [];
    await runReminders({ repo, notifier: recorder(() => "SES_X"), now: at("04:00"), log: (e) => lines.push(JSON.stringify(e)) });
    assert.ok(lines.length > 0);
    for (const l of lines) assert.doesNotMatch(l, /Metformin|Pat|Cara|example\.com|500 mg/);
  });
});

describe("notification channels", () => {
  it("outbox simulation writes JSON lines and claims it does not deliver", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "medcloud-out-"));
    const o = createOutboxNotifier(dir);
    assert.equal(o.delivers, false);
    await o.send({ to: "a@example.com", subject: "s", text: "t" });
    const line = JSON.parse((await readFile(path.join(dir, "outbox.jsonl"), "utf8")).trim());
    assert.equal(line.to, "a@example.com");
  });
  it("SES adapter maps provider errors to short codes without leaking messages", async () => {
    const calls: unknown[] = [];
    const ok = createSesNotifier({ from: "no-reply@example.com", region: "us-east-1", send: async (i) => void calls.push(i) });
    await ok.send({ to: "a@example.com", subject: "s", text: "t" });
    assert.equal(ok.delivers, true); assert.equal(calls.length, 1);
    const bad = createSesNotifier({
      from: "no-reply@example.com", region: "us-east-1",
      send: async () => { throw Object.assign(new Error("Email address a@example.com is not verified"), { name: "MessageRejected" }); },
    });
    await assert.rejects(bad.send({ to: "a@example.com", subject: "s", text: "t" }), (e: NotifyError) => e.code === "SES_MessageRejected" && !/a@example/.test(e.message));
  });
});
