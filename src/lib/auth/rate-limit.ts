import "server-only";

// In-memory and per-process: good enough to slow down guessing in development,
// but resets on restart and is not shared across servers. See README limitations.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const MAX_TRACKED_KEYS = 10_000;

type Entry = { count: number; resetAt: number };

const globalStore = globalThis as unknown as { __medcloudAttempts?: Map<string, Entry> };
const attempts = (globalStore.__medcloudAttempts ??= new Map<string, Entry>());

export function isRateLimited(key: string): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

export function recordFailure(key: string): void {
  if (attempts.size >= MAX_TRACKED_KEYS) attempts.clear();
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearFailures(key: string): void {
  attempts.delete(key);
}
