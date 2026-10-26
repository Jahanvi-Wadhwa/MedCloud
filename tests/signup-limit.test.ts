// Executable tests for security-review concern 1: the client address must not be taken from a
// client-controlled header value.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLimiter } from "../src/lib/limiter-core";
import { allowSignUp, normalizeAddress, resolveClientAddress, trustedProxyHops } from "../src/lib/auth/signup-limit";

const fresh = () => createLimiter();
const prod = (extra: Record<string, string> = {}) => ({ NODE_ENV: "production", ...extra });

describe("trusted proxy hops", () => {
  it("defaults to 0 and rejects anything that is not a small whole number", () => {
    assert.equal(trustedProxyHops({}), 0);
    for (const bad of ["", "abc", "-1", "1.5", "11", "100", " ", "1e1", "0x2"]) assert.equal(trustedProxyHops({ TRUSTED_PROXY_HOPS: bad }), 0, bad);
    assert.equal(trustedProxyHops({ TRUSTED_PROXY_HOPS: "1" }), 1);
    assert.equal(trustedProxyHops({ TRUSTED_PROXY_HOPS: " 2 " }), 2);
    assert.equal(trustedProxyHops({ TRUSTED_PROXY_HOPS: "10" }), 10);
  });
});

describe("resolveClientAddress", () => {
  it("trusts no header at all when no proxy is declared", () => {
    assert.equal(resolveClientAddress("203.0.113.7", 0), null);
    assert.equal(resolveClientAddress("1.2.3.4, 203.0.113.7", 0), null);
  });

  it("with one proxy, takes the entry the proxy appended (the LAST), not the first one the client sent", () => {
    // The client claims 6.6.6.6; the proxy saw the connection come from 203.0.113.7 and appended it.
    assert.equal(resolveClientAddress("6.6.6.6, 203.0.113.7", 1), "203.0.113.7");
    assert.equal(resolveClientAddress("203.0.113.7", 1), "203.0.113.7");
  });

  it("with two proxies, skips the inner proxy's own address", () => {
    assert.equal(resolveClientAddress("6.6.6.6, 203.0.113.7, 10.0.0.5", 2), "203.0.113.7");
  });

  it("returns null when the list is shorter than the declared hops, or empty, or malformed", () => {
    assert.equal(resolveClientAddress("203.0.113.7", 2), null);
    assert.equal(resolveClientAddress("", 1), null);
    assert.equal(resolveClientAddress(null, 1), null);
    assert.equal(resolveClientAddress("not-an-ip", 1), null);
    assert.equal(resolveClientAddress("<script>", 1), null);
    assert.equal(resolveClientAddress("999.1.1.1", 1), null);
  });

  it("normalises ports, brackets, IPv4-mapped IPv6 and groups IPv6 by /64", () => {
    assert.equal(normalizeAddress("203.0.113.7:51234"), "203.0.113.7");
    assert.equal(normalizeAddress("::ffff:203.0.113.7"), "203.0.113.7");
    assert.equal(normalizeAddress("[2001:db8:1:2::1]"), normalizeAddress("2001:DB8:1:2:ffff:ffff:ffff:ffff"));
    assert.notEqual(normalizeAddress("2001:db8:1:2::1"), normalizeAddress("2001:db8:1:3::1"));
  });
});

describe("allowSignUp: spoofing", () => {
  it("rotating the client-supplied part of X-Forwarded-For does not buy new attempts", () => {
    const limiter = fresh();
    const env = prod({ TRUSTED_PROXY_HOPS: "1", SIGNUP_MAX_PER_CLIENT_PER_HOUR: "3" });
    const attacker = "203.0.113.7"; // what the proxy really saw
    const results = Array.from({ length: 10 }, (_, i) => allowSignUp(`10.9.${i}.1, ${attacker}`, { env, limiter }));
    assert.equal(results.filter(Boolean).length, 3);
  });

  it("a different real client is unaffected", () => {
    const limiter = fresh();
    const env = prod({ TRUSTED_PROXY_HOPS: "1", SIGNUP_MAX_PER_CLIENT_PER_HOUR: "2" });
    for (let i = 0; i < 5; i++) allowSignUp("203.0.113.7", { env, limiter });
    assert.equal(allowSignUp("203.0.113.8", { env, limiter }), true);
  });

  it("with no proxy declared, a forged header changes nothing (all unknown clients share one bucket)", () => {
    const limiter = fresh();
    const env = prod({ SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR: "4" });
    const results = Array.from({ length: 12 }, (_, i) => allowSignUp(`198.51.100.${i}`, { env, limiter }));
    assert.equal(results.filter(Boolean).length, 4);
  });

  it("flooding sign-up keys cannot reset the overall ceiling", () => {
    const limiter = createLimiter({ maxKeysPerNamespace: 20 });
    const env = prod({ TRUSTED_PROXY_HOPS: "1", SIGNUP_MAX_PER_CLIENT_PER_HOUR: "100", SIGNUP_MAX_PER_HOUR: "30" });
    let allowed = 0;
    for (let i = 0; i < 2_000; i++) if (allowSignUp(`203.${(i >> 8) & 255}.${i & 255}.9`, { env, limiter })) allowed++;
    assert.equal(allowed, 30);
  });
});

describe("allowSignUp: fail closed in production, open in development", () => {
  it("production, client undeterminable: one shared bucket applies (default 10 per hour)", () => {
    const limiter = fresh();
    const results = Array.from({ length: 15 }, () => allowSignUp(null, { env: prod(), limiter }));
    assert.equal(results.filter(Boolean).length, 10);
  });

  it("production, misconfigured proxy count (header too short): fails closed, not open", () => {
    const limiter = fresh();
    const env = prod({ TRUSTED_PROXY_HOPS: "3", SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR: "2" });
    const results = Array.from({ length: 6 }, () => allowSignUp("203.0.113.7", { env, limiter }));
    assert.equal(results.filter(Boolean).length, 2);
  });

  it("the shared bucket is tunable so a demo or the browser tests can raise it", () => {
    const limiter = fresh();
    const env = prod({ SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR: "100" });
    for (let i = 0; i < 50; i++) assert.equal(allowSignUp(null, { env, limiter }), true);
  });

  it("development: unknown clients are never blocked per client (only the overall ceiling applies)", () => {
    const limiter = fresh();
    const env = { NODE_ENV: "development", SIGNUP_MAX_PER_HOUR: "60" };
    for (let i = 0; i < 60; i++) assert.equal(allowSignUp(null, { env, limiter }), true, `attempt ${i + 1}`);
    assert.equal(allowSignUp(null, { env, limiter }), false);
  });

  it("an attempt refused by the overall ceiling does not use up the client's own quota", () => {
    const limiter = fresh();
    const env = prod({ TRUSTED_PROXY_HOPS: "1", SIGNUP_MAX_PER_CLIENT_PER_HOUR: "2", SIGNUP_MAX_PER_HOUR: "1" });
    assert.equal(allowSignUp("203.0.113.7", { env, limiter }), true);
    for (let i = 0; i < 5; i++) assert.equal(allowSignUp("203.0.113.8", { env, limiter }), false); // global full
    const roomy = prod({ TRUSTED_PROXY_HOPS: "1", SIGNUP_MAX_PER_CLIENT_PER_HOUR: "2", SIGNUP_MAX_PER_HOUR: "100" });
    assert.equal(allowSignUp("203.0.113.8", { env: roomy, limiter }), true);
    assert.equal(allowSignUp("203.0.113.8", { env: roomy, limiter }), true);
    assert.equal(allowSignUp("203.0.113.8", { env: roomy, limiter }), false); // its own 2/hour, not 0
  });
});
