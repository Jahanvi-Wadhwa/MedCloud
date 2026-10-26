import { jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "./lib/auth/next";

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
  if (!isAuthPage && !signedIn) {
    const url = new URL("/sign-in", request.url);
    const wanted = pathname + request.nextUrl.search;
    if (safeNext(wanted, "") === wanted) url.searchParams.set("next", wanted);
    return NextResponse.redirect(url);
  }
  if (isAuthPage && signedIn) {
    return NextResponse.redirect(new URL(safeNext(request.nextUrl.searchParams.get("next")), request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/medicines/:path*",
    "/history/:path*",
    "/sharing/:path*",
    "/shared/:path*",
    "/documents/:path*",
    "/settings/:path*",
    "/invite/:path*",
    "/professional/:path*",
    "/verify-email/:path*",
    "/sign-in",
    "/get-started",
  ],
};
