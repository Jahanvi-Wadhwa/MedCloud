// Sign-up throttling. In memory and per process (see docs/security-review.md, M3), so it slows abuse
// but is not a hard guarantee on multi-instance hosting. Limits are env-tunable.
import { isIP } from "node:net";
import { sharedLimiter, type Limiter } from "../limiter-core";

const HOUR = 60 * 60 * 1000;
const MAX_TRUSTED_HOPS = 10;

type Env = Record<string, string | undefined>;

function limit(env: Env, name: string, fallback: number): number {
  const n = Number(env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * How many reverse proxies you operate in front of the app (TRUSTED_PROXY_HOPS). Default 0: trust no
 * forwarded header at all. Anything that is not a whole number from 0 to 10 counts as 0.
 */
export function trustedProxyHops(env: Env = process.env): number {
  const raw = env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw || !/^\d{1,2}$/.test(raw)) return 0;
  const n = Number(raw);
  return n <= MAX_TRUSTED_HOPS ? n : 0;
}

/** First 64 bits of an IPv6 address, so one subscriber cannot rotate through its own /64 for fresh buckets. */
function v6Prefix64(addr: string): string {
  const lower = addr.toLowerCase();
  if (lower.includes(".")) return lower; // embedded IPv4 form: keep it whole rather than guess
  const [head = "", tail] = lower.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => g.padStart(4, "0")).join(":") + "::/64";
}

/** A valid, normalised address, or null. Accepts "ip" and "ip:port" for IPv4; never guesses. */
export function normalizeAddress(raw: string): string | null {
  let value = raw.trim();
  if (/^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  if (value.startsWith("[") && value.includes("]")) value = value.slice(1, value.indexOf("]"));
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  if (mapped) value = mapped[1];
  const version = isIP(value);
  if (version === 4) return value;
  if (version === 6) return v6Prefix64(value);
  return null;
}

/**
 * The client's address, or null when it cannot be determined safely.
 *
 * Proxies APPEND the address of whoever connected to them to X-Forwarded-For, so the list is
 * "whatever the client claimed, then each proxy's view". Only entries added by proxies you operate
 * can be believed. With `hops` trusted proxies, the client is the entry `hops` places from the END of
 * the list; everything to its left is client-controlled and ignored. If the list is shorter than
 * `hops`, or the entry is not a valid address, the answer is null.
 */
export function resolveClientAddress(forwardedFor: string | null | undefined, hops: number): string | null {
  if (hops < 1 || !forwardedFor) return null;
  const parts = forwardedFor.split(",");
  if (parts.length < hops) return null;
  return normalizeAddress(parts[parts.length - hops]);
}

export interface SignUpOptions {
  env?: Env;
  limiter?: Limiter;
}

/**
 * True if this sign-up may go ahead. Counts every attempt, successful or not.
 *  - Known client (via TRUSTED_PROXY_HOPS): its own hourly bucket.
 *  - Unknown client, development: no per-client bucket, so local runs are never blocked.
 *  - Unknown client, production: ONE shared bucket for everyone who cannot be told apart. This fails
 *    closed, and it also means a misconfigured proxy limits sign-ups instead of silently disabling the limit.
 *  - Always: an overall hourly ceiling, kept in a key namespace of its own.
 */
export function allowSignUp(forwardedFor: string | null | undefined, options: SignUpOptions = {}): boolean {
  const env = options.env ?? process.env;
  const limiter = options.limiter ?? sharedLimiter;
  const client = resolveClientAddress(forwardedFor, trustedProxyHops(env));

  let clientKey: string | null = null;
  if (client) {
    clientKey = `signup:ip:${client}`;
    if (!limiter.allow(clientKey, limit(env, "SIGNUP_MAX_PER_CLIENT_PER_HOUR", 10), HOUR)) return false;
  } else if (env.NODE_ENV === "production") {
    clientKey = "signup:unknown";
    if (!limiter.allow(clientKey, limit(env, "SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR", 10), HOUR)) return false;
  }

  if (!limiter.allow("signup-all", limit(env, "SIGNUP_MAX_PER_HOUR", 200), HOUR)) {
    if (clientKey) limiter.refund(clientKey); // this attempt did not happen, so it should not use up the client's quota
    return false;
  }
  return true;
}
