// Fixed-window rate limiter, in memory and per process (resets on restart; not shared across servers).
//
// Storage is bounded and split by namespace (the text before the first ":" in a key, such as
// "signup", "invite" or "download"). Each namespace holds at most `maxKeysPerNamespace` keys, so
// creating many distinct keys in one namespace can never touch another namespace, and the number of
// namespaces is bounded too.
//
// When a namespace is full, expired windows are dropped first. If it is still full, the LEAST-USED
// key that has not reached its limit is evicted (the oldest among equals). A key that has reached
// its limit is never evicted, so flooding cannot unblock anyone. If every stored key has reached its
// limit, a new key is refused (fails closed) instead of evicting one.
//
// Trade-offs: (1) an attacker who can create `maxKeysPerNamespace` distinct keys inside one namespace
// can still wipe the history of keys in that namespace that have been used least (those users lose
// their count; they are never newly blocked). Keys with more uses survive a flood of single-use keys.
// (2) Counters in other namespaces are never touched. Server-composed keys such as the overall
// sign-up ceiling ("signup-all") live in a namespace of their own for that reason. (3) Memory use is
// bounded by maxKeysPerNamespace x maxNamespaces entries.

export interface LimiterOptions {
  maxKeysPerNamespace?: number;
  maxNamespaces?: number;
  now?: () => number;
}

interface Entry {
  n: number;
  reset: number;
  max: number;
}

export interface Limiter {
  /** True if the action is allowed, false if `key` exceeded `max` in `windowMs` (or the namespace is full of blocked keys). */
  allow(key: string, max: number, windowMs: number): boolean;
  /** Gives back one use of `key`, for work that was reserved but never happened. Never goes below zero. */
  refund(key: string): void;
  /** Number of stored keys, for one namespace or in total. For tests and diagnostics. */
  size(namespace?: string): number;
}

export const DEFAULT_MAX_KEYS_PER_NAMESPACE = 5_000;
export const DEFAULT_MAX_NAMESPACES = 32;
const OVERFLOW_NAMESPACE = "other";

export function createLimiter(options: LimiterOptions = {}): Limiter {
  const cap = Math.max(1, options.maxKeysPerNamespace ?? DEFAULT_MAX_KEYS_PER_NAMESPACE);
  const maxSpaces = Math.max(1, options.maxNamespaces ?? DEFAULT_MAX_NAMESPACES);
  const clock = options.now ?? Date.now;
  const spaces = new Map<string, Map<string, Entry>>();

  function spaceFor(key: string): Map<string, Entry> {
    const i = key.indexOf(":");
    let name = i === -1 ? key : key.slice(0, i);
    if (!spaces.has(name) && spaces.size >= maxSpaces) name = OVERFLOW_NAMESPACE;
    let space = spaces.get(name);
    if (!space) spaces.set(name, (space = new Map()));
    return space;
  }

  /** Makes room for one new key. Returns false if every stored key is blocked and unexpired. */
  function makeRoom(space: Map<string, Entry>, now: number): boolean {
    if (space.size < cap) return true;
    for (const [k, e] of space) if (e.reset <= now) space.delete(k);
    if (space.size < cap) return true;
    let victim: string | undefined;
    let victimUses = Infinity;
    for (const [k, e] of space) {
      if (e.n < e.max && e.n < victimUses) {
        victim = k; // least-used key that is not blocking anyone (the oldest among equals)
        victimUses = e.n;
      }
    }
    if (victim === undefined) return false;
    space.delete(victim);
    return true;
  }

  return {
    allow(key, max, windowMs) {
      const now = clock();
      const space = spaceFor(key);
      const e = space.get(key);
      if (e && e.reset > now) {
        e.max = max;
        // Refused attempts are not counted: the count is exactly the number of uses granted, so
        // refund() can give a reserved use back without a flood of refusals keeping the key blocked.
        if (e.n >= max) return false;
        e.n += 1;
        return true;
      }
      if (e) space.delete(key); // expired
      if (!makeRoom(space, now)) return false;
      space.set(key, { n: 1, reset: now + windowMs, max });
      return max >= 1;
    },
    refund(key) {
      const e = spaceFor(key).get(key);
      if (e && e.reset > clock() && e.n > 0) e.n -= 1;
    },
    size(namespace) {
      if (namespace !== undefined) return spaces.get(namespace)?.size ?? 0;
      let total = 0;
      for (const s of spaces.values()) total += s.size;
      return total;
    },
  };
}

/** The process-wide limiter used by the app. Survives hot reloads in development. */
const g = globalThis as unknown as { __medcloudSharedLimiter?: Limiter };
export const sharedLimiter: Limiter = (g.__medcloudSharedLimiter ??= createLimiter());
