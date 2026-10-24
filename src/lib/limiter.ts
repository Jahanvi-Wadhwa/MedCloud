import "server-only";

// Fixed-window limiter, in memory and per process (resets on restart; not shared across servers).
const store = (globalThis as unknown as { __medcloudLimiter?: Map<string, { n: number; reset: number }> });
const hits = (store.__medcloudLimiter ??= new Map());

/** Returns true if the action is allowed, false if `key` has exceeded `max` in `windowMs`. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (hits.size > 10_000) hits.clear();
  const e = hits.get(key);
  if (!e || e.reset <= now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    return true;
  }
  e.n += 1;
  return e.n <= max;
}
