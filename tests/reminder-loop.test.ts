import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS, parseIntervalSeconds, runLoop } from "../src/lib/reminders/loop";
import { runReminders } from "../src/lib/reminders/run";
import { createLocalJsonRepository } from "../src/lib/repository/local-json";
import type { EmailMessage, Notifier } from "../src/lib/notify/types";

describe("interval setting", () => {
  it("defaults, clamps, and ignores junk", () => {
    assert.equal(parseIntervalSeconds(undefined), DEFAULT_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds(""), DEFAULT_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds("abc"), DEFAULT_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds("-5"), DEFAULT_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds("1e3"), DEFAULT_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds("5"), MIN_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds("99999"), MAX_INTERVAL_SECONDS);
    assert.equal(parseIntervalSeconds(" 600 "), 600);
  });
});

describe("runLoop", () => {
  it("runs immediately, then once per interval, sleeping the configured time between runs", async () => {
    const sleeps: number[] = [];
    let n = 0;
    const runs = await runLoop({ intervalMs: 300_000, maxRuns: 4, runOnce: async () => { n++; }, sleep: async (ms) => { sleeps.push(ms); } });
    assert.equal(runs, 4);
    assert.equal(n, 4);
    assert.deepEqual(sleeps, [300_000, 300_000, 300_000]); // no sleep after the last run
  });

  it("never overlaps runs: a slow run delays the next instead of doubling up", async () => {
    let active = 0;
    let peak = 0;
    await runLoop({
      intervalMs: 1,
      maxRuns: 5,
      sleep: async () => undefined,
      runOnce: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
      },
    });
    assert.equal(peak, 1);
  });

  it("survives a failing run, reports only the error name, and keeps going", async () => {
    const errors: string[] = [];
    let n = 0;
    const runs = await runLoop({
      intervalMs: 1,
      maxRuns: 4,
      sleep: async () => undefined,
      runOnce: async () => {
        n++;
        if (n === 2) throw Object.assign(new Error("secret@example.com rejected"), { name: "SESv2Error" });
      },
      onError: (name) => errors.push(name),
    });
    assert.equal(runs, 4);
    assert.deepEqual(errors, ["SESv2Error"]);
    assert.doesNotMatch(JSON.stringify(errors), /example\.com/);
  });

  it("stops promptly when aborted, even in the middle of a wait", async () => {
    const stop = new AbortController();
    const started = Date.now();
    const loop = runLoop({ intervalMs: 60_000, signal: stop.signal, runOnce: async () => undefined });
    setTimeout(() => stop.abort(), 30);
    const runs = await loop;
    assert.equal(runs, 1);
    assert.ok(Date.now() - started < 2_000, "did not wait out the interval");
  });

  it("does not start a run when already aborted", async () => {
    const stop = new AbortController();
    stop.abort();
    let n = 0;
    assert.equal(await runLoop({ intervalMs: 1, signal: stop.signal, runOnce: async () => { n++; } }), 0);
    assert.equal(n, 0);
  });
});

describe("loop driving the real worker", () => {
  function recorder(): Notifier & { sent: EmailMessage[] } {
    const sent: EmailMessage[] = [];
    return { channel: "outbox", delivers: false, sent, async send(m) { sent.push(m); } };
  }

  it("repeated ticks send each reminder once (the worker's deduplication holds across runs)", async () => {
    const repo = createLocalJsonRepository(await mkdtemp(path.join(tmpdir(), "medcloud-loop-")));
    const pat = await repo.createUser({ name: "Pat", email: "pat@example.com", passwordHash: "x" });
    await repo.updateUser(pat.id, { timeZone: "Asia/Calcutta", reminders: { emailEnabled: true, missedAfterMinutes: 60 } });
    await repo.createMedicine(pat.id, { name: "Metformin", dosage: "500 mg", frequency: "daily", times: ["08:00"], startDate: "2026-10-01", trackFrom: "2026-10-01" });
    const notifier = recorder();
    const at = new Date("2026-10-24T03:30:00Z"); // an hour after the 08:00 Calcutta dose
    await runLoop({ intervalMs: 1, maxRuns: 6, sleep: async () => undefined, runOnce: async () => { await runReminders({ repo, notifier, now: at, log: () => undefined }); } });
    assert.equal(notifier.sent.length, 1);
  });
});

describe("watch script", () => {
  it("logs counts and codes only, and handles SIGINT and SIGTERM (source guard)", async () => {
    const src = await readFile("scripts/reminders-watch.ts", "utf8");
    assert.match(src, /SIGINT/);
    assert.match(src, /SIGTERM/);
    // The only things logged are the summary counts, the interval, the channel name and an error NAME.
    assert.doesNotMatch(src, /err(or)?\.message|\.email|\.to\b/);
  });
});
