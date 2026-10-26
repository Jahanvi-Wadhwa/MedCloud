// Invitation quotas: how many invitations one account may send per hour, and how many one mailbox may
// receive per day. A use is RESERVED before the work starts (so concurrent requests cannot all slip
// under the cap) and GIVEN BACK if no invitation was created (duplicate, already has access, or the
// creation failed). Pure of Next.js so it can be tested; the app passes its shared limiter.
import { sharedLimiter, type Limiter } from "../limiter-core";

export const INVITES_PER_USER_PER_HOUR = 10;
export const INVITES_PER_MAILBOX_PER_DAY = 3;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type QuotaRefusal = "user" | "mailbox";

export interface InviteQuota {
  /** Reserves one use of each quota, or returns which one is exhausted (and reserves nothing). */
  reserve(userId: string, email: string): QuotaRefusal | null;
  /** Gives the reserved uses back. Call only when no invitation was created. */
  release(userId: string, email: string): void;
}

export function createInviteQuota(limiter: Limiter = sharedLimiter): InviteQuota {
  const userKey = (userId: string) => `invite:${userId}`;
  const mailboxKey = (email: string) => `invite-to:${email}`;
  return {
    reserve(userId, email) {
      if (!limiter.allow(userKey(userId), INVITES_PER_USER_PER_HOUR, HOUR)) return "user";
      if (!limiter.allow(mailboxKey(email), INVITES_PER_MAILBOX_PER_DAY, DAY)) {
        limiter.refund(userKey(userId));
        return "mailbox";
      }
      return null;
    },
    release(userId, email) {
      limiter.refund(userKey(userId));
      limiter.refund(mailboxKey(email));
    },
  };
}

export type QuotaResult<T> =
  | { ok: true; value: T }
  | { ok: false; refusal: QuotaRefusal };

/**
 * Runs `work` under a reserved quota. `work` reports whether an invitation was really created:
 * `created: false` (a duplicate, or "already has access") and any thrown error give the quota back.
 */
export async function withInviteQuota<T>(
  quota: InviteQuota,
  userId: string,
  email: string,
  work: () => Promise<{ created: boolean; value: T }>,
): Promise<QuotaResult<T>> {
  const refusal = quota.reserve(userId, email);
  if (refusal) return { ok: false, refusal };
  try {
    const result = await work();
    if (!result.created) quota.release(userId, email);
    return { ok: true, value: result.value };
  } catch (err) {
    quota.release(userId, email);
    throw err;
  }
}
