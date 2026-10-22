import "server-only";
import { cookies } from "next/headers";
import { jwtVerify, SignJWT } from "jose";

export const SESSION_COOKIE = "medcloud_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
const MIN_SECRET_LENGTH = 32;

function getKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters. Set it in .env.local and restart the server.`,
    );
  }
  return new TextEncoder().encode(secret);
}

/**
 * Session cookies are Secure (HTTPS-only) in production. Browsers drop Secure cookies on plain
 * http:// pages, so a class demo served over plain HTTP must set COOKIE_SECURE=false explicitly.
 */
function cookieSecure(): boolean {
  const override = process.env.COOKIE_SECURE;
  if (override === "true" || override === "false") return override === "true";
  return process.env.NODE_ENV === "production";
}

/** Throws if the session secret is not configured. Call before creating accounts. */
export function assertSessionConfigured(): void {
  getKey();
}

export async function createSession(userId: string): Promise<void> {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .sign(getKey());

  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

/** Returns the user id from a valid, unexpired, correctly signed cookie, else null. */
export async function readSessionUserId(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const key = getKey(); // config errors should surface, not look like "signed out"
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return typeof payload.sub === "string" && payload.sub ? payload.sub : null;
  } catch {
    return null; // tampered, expired or malformed
  }
}

export async function clearSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
