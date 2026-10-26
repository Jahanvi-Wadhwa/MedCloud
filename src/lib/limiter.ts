import "server-only";
import { sharedLimiter } from "./limiter-core";

// Bounded, namespaced fixed-window limiter. See limiter-core.ts for the eviction rules and trade-offs.
// In memory and per process: it resets on restart and is not shared across servers.

/** Returns true if the action is allowed, false if `key` has exceeded `max` in `windowMs`. */
export function allow(key: string, max: number, windowMs: number): boolean {
  return sharedLimiter.allow(key, max, windowMs);
}

/** Gives back one use of `key` when the reserved work did not happen. */
export function refund(key: string): void {
  sharedLimiter.refund(key);
}
