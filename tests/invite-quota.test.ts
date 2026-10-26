// Executable tests for security-review concern 3: invitation quota accounting.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLimiter } from "../src/lib/limiter-core";
import { createInviteQuota, INVITES_PER_MAILBOX_PER_DAY, INVITES_PER_USER_PER_HOUR, withInviteQuota } from "../src/lib/sharing/invite-quota";

const setup = () => {
  let t = 5_000_000;
  const limiter = createLimiter({ now: () => t });
  return { quota: createInviteQuota(limiter), advance: (ms: number) => (t += ms) };
};
const created = { created: true, value: "ok" };
const duplicate = { created: false, value: "dup" };

describe("invitation quota accounting", () => {
  it("successful invitations use the mailbox's daily cap, then the next one is refused", async () => {
    const { quota } = setup();
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) {
      const r = await withInviteQuota(quota, `u${i}`, "x@example.com", async () => created);
      assert.equal(r.ok, true);
    }
    const over = await withInviteQuota(quota, "u9", "x@example.com", async () => created);
    assert.deepEqual(over, { ok: false, refusal: "mailbox" });
  });

  it("the cap is per day: it opens again after 24 hours", async () => {
    const { quota, advance } = setup();
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) await withInviteQuota(quota, `u${i}`, "x@example.com", async () => created);
    advance(24 * 3_600_000 + 1);
    assert.equal((await withInviteQuota(quota, "u7", "x@example.com", async () => created)).ok, true);
  });

  it("duplicate invitations do not consume the recipient's quota", async () => {
    const { quota } = setup();
    for (let i = 0; i < 20; i++) {
      const r = await withInviteQuota(quota, "pat", "x@example.com", async () => duplicate);
      assert.deepEqual(r, { ok: true, value: "dup" });
    }
    // The mailbox still has its full daily allowance for real invitations.
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) {
      assert.equal((await withInviteQuota(quota, `u${i}`, "x@example.com", async () => created)).ok, true);
    }
  });

  it("an invitation that fails before it is created gives the quota back", async () => {
    const { quota } = setup();
    for (let i = 0; i < 10; i++) {
      await assert.rejects(withInviteQuota(quota, "pat", "x@example.com", async () => { throw new Error("db down"); }), /db down/);
    }
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) {
      assert.equal((await withInviteQuota(quota, `u${i}`, "x@example.com", async () => created)).ok, true);
    }
  });

  it("others cannot burn a mailbox's quota with duplicates or failures, but real invitations still count", async () => {
    const { quota } = setup();
    await withInviteQuota(quota, "a", "x@example.com", async () => created);
    await withInviteQuota(quota, "b", "x@example.com", async () => duplicate);
    await assert.rejects(withInviteQuota(quota, "c", "x@example.com", async () => { throw new Error("boom"); }));
    await withInviteQuota(quota, "d", "x@example.com", async () => created);
    await withInviteQuota(quota, "e", "x@example.com", async () => created);
    assert.deepEqual(await withInviteQuota(quota, "f", "x@example.com", async () => created), { ok: false, refusal: "mailbox" });
  });

  it("concurrent requests cannot slip past the cap, and refused ones never run the work", async () => {
    const { quota } = setup();
    let ran = 0;
    const slow = async () => {
      ran++;
      await new Promise((r) => setTimeout(r, 10));
      return created;
    };
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => withInviteQuota(quota, `u${i}`, "x@example.com", slow)));
    assert.equal(results.filter((r) => r.ok).length, INVITES_PER_MAILBOX_PER_DAY);
    assert.equal(ran, INVITES_PER_MAILBOX_PER_DAY);
  });

  it("concurrent duplicates all give their reservation back", async () => {
    const { quota } = setup();
    const slowDup = async () => {
      await new Promise((r) => setTimeout(r, 5));
      return duplicate;
    };
    await Promise.all(Array.from({ length: 6 }, () => withInviteQuota(quota, "pat", "x@example.com", slowDup)));
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) {
      assert.equal((await withInviteQuota(quota, `u${i}`, "x@example.com", async () => created)).ok, true);
    }
  });

  it("the sender's hourly limit still applies, and a mailbox refusal does not cost the sender a use", async () => {
    const { quota } = setup();
    for (let i = 0; i < INVITES_PER_USER_PER_HOUR; i++) {
      assert.equal((await withInviteQuota(quota, "pat", `m${i}@example.com`, async () => created)).ok, true);
    }
    assert.deepEqual(await withInviteQuota(quota, "pat", "another@example.com", async () => created), { ok: false, refusal: "user" });

    const s = setup();
    for (let i = 0; i < INVITES_PER_MAILBOX_PER_DAY; i++) await withInviteQuota(s.quota, `o${i}`, "full@example.com", async () => created);
    for (let i = 0; i < 20; i++) {
      assert.deepEqual(await withInviteQuota(s.quota, "pat", "full@example.com", async () => created), { ok: false, refusal: "mailbox" });
    }
    for (let i = 0; i < INVITES_PER_USER_PER_HOUR; i++) {
      assert.equal((await withInviteQuota(s.quota, "pat", `free${i}@example.com`, async () => created)).ok, true);
    }
  });

  it("the invite action runs all of its checks and the creation inside withInviteQuota (wiring)", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile("src/lib/sharing/actions.ts", "utf8");
    const body = src.slice(src.indexOf("withInviteQuota<"), src.indexOf("invite_sent"));
    for (const needle of ["listInvitations(", "getShare(", "createInvitation("]) assert.ok(body.includes(needle), needle);
  });
});
