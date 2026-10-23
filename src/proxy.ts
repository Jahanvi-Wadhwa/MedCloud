import { jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";

// Fast, optimistic gate: unauthenticated visitors get a real HTTP redirect before any page renders.
// This is NOT the authorization layer. Every page and server action still calls requireUser(),
// and every repository call is scoped by userId.
const COOKIE = "medcloud_session";

async function hasValidSession(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(COOKIE)?.value;
  const secret = process.env.SESSION_SECRET;
  if (!token || !secret || secret.length < 32) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    return true;
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAuthPage = pathname === "/sign-in" || pathname === "/get-started";
  const signedIn = await hasValidSession(request);
  if (!isAuthPage && !signedIn) return NextResponse.redirect(new URL("/sign-in", request.url));
  if (isAuthPage && signedIn) return NextResponse.redirect(new URL("/dashboard", request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/medicines/:path*", "/history/:path*", "/sign-in", "/get-started"],
};
