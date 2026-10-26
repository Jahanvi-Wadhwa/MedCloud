// Pure helpers for email verification. No I/O and no Next.js, so they are easy to test.
//
// A verification token is a signed, expiring statement "this user id owns this address". It proves
// nothing by itself: an address only counts as verified after the owner opens a link that was
// really EMAILED to it (see requiresVerifiedEmail). When no real email channel exists, nothing is
// sent and nothing is ever marked verified.
import { createHmac } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";

export const VERIFICATION_TTL_SECONDS = 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

/**
 * A key derived from the session secret for this purpose only. A verification token is therefore not
 * a valid session cookie, and a session cookie is not a valid verification token.
 */
function key(secret: string): Uint8Array {
  if (!secret || secret.length < MIN_SECRET_LENGTH) throw new Error("SESSION_SECRET is missing or too short.");
  return new Uint8Array(createHmac("sha256", secret).update("medcloud:email-verification:v1").digest());
}

export async function createVerificationToken(secret: string, userId: string, email: string): Promise<string> {
  return new SignJWT({ email: email.trim().toLowerCase() })
    .setProtectedHeader({ alg: "HS256", typ: "mc-verify" })
    .setSubject(userId)
    .setAudience("medcloud:verify-email")
    .setIssuedAt()
    .setExpirationTime(`${VERIFICATION_TTL_SECONDS}s`)
    .sign(key(secret));
}

/** Returns who the token was issued for, or null if it is forged, expired, or for something else. */
export async function readVerificationToken(secret: string, token: string): Promise<{ userId: string; email: string } | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ["HS256"], audience: "medcloud:verify-email" });
    if (typeof payload.sub !== "string" || !payload.sub || typeof payload.email !== "string") return null;
    return { userId: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

/**
 * Whether an account must have a verified address before MedCloud emails other people or switches on
 * emails to itself. Only when a REAL channel is configured: with the local outbox nothing leaves the
 * machine, so there is nothing to abuse and no way for anyone to receive a verification link.
 */
export function requiresVerifiedEmail(channelDelivers: boolean): boolean {
  return channelDelivers;
}

export function mayUseEmailFeatures(user: { emailVerifiedAt?: string }, channelDelivers: boolean): boolean {
  return !requiresVerifiedEmail(channelDelivers) || Boolean(user.emailVerifiedAt);
}

export const UNVERIFIED_MESSAGE =
  "Confirm your email address first. Open Reminders and choose “Send verification email”, then use the link we send you.";
