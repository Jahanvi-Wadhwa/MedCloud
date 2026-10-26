// Executable tests for security-review concern 2: key flooding must not reset other limits.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLimiter } from "../src/lib/limiter-core";

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("limiter basics", () => {
  it("allows up to max per window, then refuses, then allows again after the window", () => {
    const c = clock();
    const l = createLimiter({ now: c.now });
    assert.deepEqual([1, 2, 3, 4].map(() => l.allow("a:x", 3, 1000)), [true, true, true, false]);
    c.advance(1001);
    assert.equal(l.allow("a:x", 3, 1000), true);
  });

  it("refused attempts are not counted, so refund() gives back exactly one reserved use", () => {
    const l = createLimiter({ now: clock().now });
    for (let i = 0; i < 3; i++) l.allow("a:x", 3, 1000);
    for (let i = 0; i < 50; i++) assert.equal(l.allow("a:x", 3, 1000), false); // flood of refusals
    l.refund("a:x");
    assert.equal(l.allow("a:x", 3, 1000), true);
    assert.equal(l.allow("a:x", 3, 1000), false);
  });

  it("refund never goes below zero and ignores unknown keys", () => {
    const l = createLimiter({ now: clock().now });
    l.refund("a:never");
    l.allow("a:x", 2, 1000);
    l.refund("a:x");
    l.refund("a:x");
    assert.deepEqual([1, 2, 3].map(() => l.allow("a:x", 2, 1000)), [true, true, false]);
  });
});

describe("flooding cannot reset limits", () => {
  it("a flood of distinct keys never clears keys that have reached their limit", () => {
    const l = createLimiter({ maxKeysPerNamespace: 50, now: clock().now });
    for (let i = 0; i < 3; i++) l.allow("signup:ip:blocked", 3, 3_600_000);
    assert.equal(l.allow("signup:ip:blocked", 3, 3_600_000), false);

    for (let i = 0; i < 5_000; i++) l.allow(`signup:ip:flood${i}`, 3, 3_600_000);

    assert.equal(l.allow("signup:ip:blocked", 3, 3_600_000), false, "blocked key must stay blocked");
    assert.ok(l.size("signup") <= 50, `namespace bounded, got ${l.size("signup")}`);
  });

  it("a flood in one namespace does not touch any other namespace", () => {
    const l = createLimiter({ maxKeysPerNamespace: 20, now: clock().now });
    l.allow("invite:user1", 10, 3_600_000);
    l.allow("invite:user1", 10, 3_600_000);
    l.allow("signup-all", 200, 3_600_000);
    for (let i = 0; i < 2_000; i++) l.allow(`signup:ip:f${i}`, 10, 3_600_000);
    assert.equal(l.size("invite"), 1);
    assert.equal(l.size("signup-all"), 1);
    // user1 has used 2 of 10, so exactly 8 more are allowed: the history survived the flood.
    const more = Array.from({ length: 10 }, () => l.allow("invite:user1", 10, 3_600_000));
    assert.equal(more.filter(Boolean).length, 8);
  });

  it("keys with real usage survive a flood of single-use keys in the same namespace", () => {
    const l = createLimiter({ maxKeysPerNamespace: 30, now: clock().now });
    for (let i = 0; i < 4; i++) l.allow("upload:real", 5, 3_600_000); // 4 of 5 used
    for (let i = 0; i < 3_000; i++) l.allow(`upload:flood${i}`, 5, 3_600_000);
    assert.equal(l.allow("upload:real", 5, 3_600_000), true); // 5th
    assert.equal(l.allow("upload:real", 5, 3_600_000), false); // limit still enforced
  });

  it("when every stored key has reached its limit, a new key is refused instead of evicting one", () => {
    const l = createLimiter({ maxKeysPerNamespace: 3, now: clock().now });
    for (const k of ["a:1", "a:2", "a:3"]) {
      l.allow(k, 1, 3_600_000);
      assert.equal(l.allow(k, 1, 3_600_000), false);
    }
    assert.equal(l.allow("a:new", 5, 3_600_000), false, "fails closed");
    assert.equal(l.allow("a:1", 1, 3_600_000), false, "existing blocked key was not evicted");
    assert.equal(l.size("a"), 3);
  });

  it("expired windows are reclaimed before anything live is evicted", () => {
    const c = clock();
    const l = createLimiter({ maxKeysPerNamespace: 3, now: c.now });
    for (const k of ["a:1", "a:2", "a:3"]) {
      l.allow(k, 1, 1000);
      l.allow(k, 1, 1000);
    }
    c.advance(1500);
    assert.equal(l.allow("a:new", 1, 1000), true);
  });

  it("the number of namespaces is bounded, so unexpected prefixes cannot grow memory without limit", () => {
    const l = createLimiter({ maxNamespaces: 4, maxKeysPerNamespace: 10, now: clock().now });
    for (let i = 0; i < 500; i++) l.allow(`ns${i}:k`, 5, 1000);
    assert.ok(l.size() <= 4 * 10);
  });

  it("the limiter used by the app is the bounded one (no clear-all)", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile("src/lib/limiter.ts", "utf8");
    assert.doesNotMatch(src, /\.clear\(\)/);
  });
});
