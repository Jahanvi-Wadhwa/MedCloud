import type { NotificationRecord } from "../types";

/** A "pending" record older than this is treated as a crashed send and may be retried. */
export const STALE_PENDING_MS = 15 * 60 * 1000;

export type ClaimBase = Omit<NotificationRecord, "status" | "attempts" | "updatedAt" | "lastErrorCode">;

/**
 * The single rule for who may send a notification, shared by every backend:
 *  - no record yet           -> send (attempt 1)
 *  - failed, attempts left   -> retry
 *  - stalled "pending"       -> retry (a worker died mid-send)
 *  - sent / in progress / out of attempts -> do not send
 */
export function decideClaim(
  existing: NotificationRecord | undefined,
  base: ClaimBase,
  now: string,
  maxAttempts: number,
): NotificationRecord | null {
  if (!existing) return { ...base, status: "pending", attempts: 1, updatedAt: now };
  if (existing.status === "sent") return null;
  const stalled =
    existing.status === "pending" && Date.parse(now) - Date.parse(existing.updatedAt) >= STALE_PENDING_MS;
  if (existing.status === "pending" && !stalled) return null;
  if (existing.attempts >= maxAttempts) return null;
  return { ...existing, status: "pending", attempts: existing.attempts + 1, updatedAt: now };
}
