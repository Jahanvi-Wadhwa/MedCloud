// Integration-boundary tests. WHAT THESE ARE: the real @aws-sdk S3 and SESv2 clients, and the real
// Lambda handler sample, talking over HTTP to local stand-ins (tests/aws-stubs.ts). That proves our
// request shapes, error mapping and wiring. WHAT THEY ARE NOT: tests against AWS. IAM, bucket policy,
// encryption at rest, SES sandbox/identity rules, throttling and actual delivery remain UNVERIFIED.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createS3ObjectStore } from "../src/lib/documents/s3-store";
import { createSesNotifier } from "../src/lib/notify/ses";
import { NotifyError } from "../src/lib/notify/types";
import { runReminders } from "../src/lib/reminders/run";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import { startS3Stub, startSesStub, type S3Stub, type SesStub } from "./aws-stubs";

// Always fake credentials, so no real key in the environment can ever be used or sent by these tests.
process.env.AWS_ACCESS_KEY_ID = "test-key-id";
process.env.AWS_SECRET_ACCESS_KEY = "test-secret";
delete process.env.AWS_SESSION_TOKEN;

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 1, 2, 3, 250, 251, 252]);
const KEY = "11111111-aaaa-bbbb/22222222-cccc-dddd.pdf";

describe("S3 object store through the real AWS SDK (local stand-in, not AWS)", () => {
  let s3: S3Stub;
  before(async () => { s3 = await startS3Stub("meds-bucket"); });
  after(() => s3.close());
  const store = () => createS3ObjectStore({ bucket: "meds-bucket", region: "ap-south-1", endpoint: s3.endpoint });

  it("uploads with server-side encryption, a content type, no-store caching and no public ACL", async () => {
    await store().put(KEY, PDF, "application/pdf");
    const o = s3.objects.get(KEY);
    assert.ok(o, "object stored under the server-generated key");
    assert.deepEqual([...o.bytes], [...PDF], "bytes survive the SDK round trip unchanged");
    assert.equal(o.headers["x-amz-server-side-encryption"], "AES256");
    assert.equal(o.headers["content-type"], "application/pdf");
    assert.match(String(o.headers["cache-control"]), /no-store/);
    assert.equal(o.headers["x-amz-acl"], undefined);
    assert.match(String(o.headers["authorization"]), /^AWS4-HMAC-SHA256 /, "requests are SigV4 signed");
  });

  it("reads the same bytes back, and maps a missing object to null", async () => {
    assert.deepEqual([...((await store().get(KEY)) ?? [])], [...PDF]);
    assert.equal(await store().get("99999999-aaaa-bbbb/88888888-cccc-dddd.pdf"), null);
  });

  it("deletes the object", async () => {
    await store().delete(KEY);
    assert.equal(s3.objects.has(KEY), false);
    assert.equal(await store().get(KEY), null);
  });

  it("surfaces access-denied as an error instead of pretending the file is missing", async () => {
    s3.failWith = { status: 403, code: "AccessDenied" };
    try {
      await assert.rejects(store().get(KEY), (e: Error) => e.name === "AccessDenied");
      await assert.rejects(store().put(KEY, PDF, "application/pdf"));
    } finally {
      s3.failWith = undefined;
    }
  });

  it("rejects malformed keys before any request leaves the process", async () => {
    const before = s3.requests.length;
    for (const bad of ["../x.pdf", "a/b/c.pdf", "aaaaaaaa-bbbb/cccccccc-dddd.exe", "/etc/passwd", ""]) {
      await assert.rejects(store().put(bad, PDF, "application/pdf"));
      await assert.rejects(store().get(bad));
      await assert.rejects(store().delete(bad));
    }
    assert.equal(s3.requests.length, before);
  });
});

describe("SES notifier through the real AWS SDK (local stand-in, not AWS)", () => {
  let ses: SesStub;
  before(async () => { ses = await startSesStub(); });
  after(() => ses.close());
  const notifier = () => createSesNotifier({ from: "MedCloud <reminders@example.org>", region: "ap-south-1", endpoint: ses.endpoint });

  it("is marked as delivering and sends a correctly shaped, signed SendEmail request", async () => {
    const n = notifier();
    assert.equal(n.delivers, true);
    assert.equal(n.channel, "ses");
    await n.send({ to: "pat@example.com", subject: "Time for your medicine", text: "It's time." });
    const sent = ses.sent.at(-1) as {
      FromEmailAddress: string;
      Destination: { ToAddresses: string[] };
      Content: { Simple: { Subject: { Data: string; Charset: string }; Body: { Text: { Data: string; Charset: string } } } };
    };
    assert.equal(sent.FromEmailAddress, "MedCloud <reminders@example.org>");
    assert.deepEqual(sent.Destination.ToAddresses, ["pat@example.com"]);
    assert.equal(sent.Content.Simple.Subject.Data, "Time for your medicine");
    assert.equal(sent.Content.Simple.Body.Text.Data, "It's time.");
    assert.equal(sent.Content.Simple.Subject.Charset, "UTF-8");
    assert.match(String(ses.requests.at(-1)!.headers["authorization"]), /^AWS4-HMAC-SHA256 /);
  });

  it("turns a provider rejection into a short code with no provider text or addresses", async () => {
    ses.failNext = 1;
    await assert.rejects(notifier().send({ to: "x@example.com", subject: "s", text: "t" }), (e: unknown) => {
      assert.ok(e instanceof NotifyError);
      assert.equal(e.code, "SES_MessageRejected");
      assert.doesNotMatch(e.message, /secret-looking|user@example\.com/);
      return true;
    });
  });
});

describe("reminder worker over the real SES client (local stand-in)", () => {
  let ses: SesStub;
  before(async () => { ses = await startSesStub(); });
  after(() => ses.close());

  async function world() {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-aws-")));
    const pat = await repo.createUser({ name: "Pat", email: "pat@example.com", passwordHash: "x" });
    await repo.updateUser(pat.id, { timeZone: "Asia/Calcutta", reminders: { emailEnabled: true, missedAfterMinutes: 60 }, emailVerifiedAt: "2026-10-25T00:00:00.000Z" });
    await repo.createMedicine(pat.id, { name: "Metformin", dosage: "500 mg", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", trackFrom: "2026-10-01" });
    return repo;
  }
  const due = new Date("2026-10-24T03:30:00Z"); // 09:00 in Calcutta, an hour after the 08:00 dose
  const notifier = () => createSesNotifier({ from: "r@example.org", region: "ap-south-1", endpoint: ses.endpoint });

  it("sends one reminder, sends nothing on a rerun, and retries a failed send exactly once more", async () => {
    const repo = await world();
    ses.sent.length = 0;
    ses.failNext = 1;
    const first = await runReminders({ repo, notifier: notifier(), now: due, log: () => undefined });
    assert.deepEqual([first.sent, first.failed], [0, 1]);

    const second = await runReminders({ repo, notifier: notifier(), now: new Date(due.getTime() + 5 * 60_000), log: () => undefined });
    assert.deepEqual([second.sent, second.failed], [1, 0]);
    assert.equal(ses.sent.length, 1);

    const third = await runReminders({ repo, notifier: notifier(), now: new Date(due.getTime() + 10 * 60_000), log: () => undefined });
    assert.equal(third.sent, 0);
    assert.equal(ses.sent.length, 1, "no duplicate email");
  });

  it("does not email an address that has not been confirmed when the channel really delivers", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-aws-")));
    const u = await repo.createUser({ name: "Un", email: "un@example.com", passwordHash: "x" });
    await repo.updateUser(u.id, { timeZone: "Asia/Calcutta", reminders: { emailEnabled: true, missedAfterMinutes: 60 } }); // no emailVerifiedAt
    await repo.createMedicine(u.id, { name: "A", dosage: "1", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", trackFrom: "2026-10-01" });
    ses.sent.length = 0;
    const s = await runReminders({ repo, notifier: notifier(), now: due, log: () => undefined });
    assert.equal(s.sent, 0);
    assert.equal(ses.sent.length, 0);
  });
});

describe("scheduled trigger: Lambda sample -> /api/cron/reminders -> worker (all local)", () => {
  const SECRET = "c".repeat(40);
  let server: import("node:http").Server;
  let url = "";
  let dataDir = "";

  before(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "medcloud-cron-"));
    process.env.CRON_SECRET = SECRET;
    process.env.MEDCLOUD_DATA_DIR = dataDir;
    delete process.env.DATA_BACKEND;
    delete process.env.NOTIFY_CHANNEL;
    const { POST } = await import("../src/app/api/cron/reminders/route");
    const { createServer } = await import("node:http");
    server = createServer(async (req, res) => {
      const response = await POST(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string> }));
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(await response.text());
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); }));

  async function handler() {
    const mod = (await import(path.join(process.cwd(), "infra/lambda/invoke-reminders.mjs"))) as { handler: () => Promise<{ statusCode: number; body: string }> };
    return mod.handler;
  }

  it("invokes the real route with the bearer secret and returns the worker summary", async () => {
    process.env.MEDCLOUD_URL = url;
    const res = await (await handler())();
    assert.equal(res.statusCode, 200);
    assert.deepEqual(Object.keys(JSON.parse(res.body)).sort(), ["alreadyHandled", "capped", "failed", "sent", "usersChecked"]);
  });

  it("fails loudly (so the scheduler records an error) when the Lambda sends the wrong secret", async () => {
    process.env.MEDCLOUD_URL = url;
    const h = await handler();
    const original = globalThis.fetch;
    // The Lambda and the app read the same variable here, so simulate a mismatch on the wire.
    globalThis.fetch = ((u: string, init?: RequestInit) => original(u, { ...init, headers: { authorization: `Bearer ${"w".repeat(40)}` } })) as typeof fetch;
    try {
      await assert.rejects(h(), /HTTP 401/);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("the route is disabled (503), not open, when no secret is configured", async () => {
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      process.env.MEDCLOUD_URL = url;
      await assert.rejects((await handler())(), /HTTP 503/);
    } finally {
      process.env.CRON_SECRET = saved;
    }
  });

  it("wrote nothing to the real network or to a real mailbox (outbox simulation only)", async () => {
    const outbox = await readFile(path.join(dataDir, "outbox.jsonl"), "utf8").catch(() => "");
    assert.equal(outbox, "");
  });
});
