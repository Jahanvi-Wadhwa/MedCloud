import "server-only";
import { cookies } from "next/headers";
import { isValidTimeZone, nowInZone } from "./dates";

export const TZ_COOKIE = "medcloud_tz";

/**
 * The user's time zone comes from a cookie set by the browser (see TimeZoneSync).
 * Until that cookie exists, DEFAULT_TIME_ZONE (or UTC) is used.
 */
export async function getTimeZone(): Promise<string> {
  const fromCookie = (await cookies()).get(TZ_COOKIE)?.value;
  if (isValidTimeZone(fromCookie)) return fromCookie;
  const fallback = process.env.DEFAULT_TIME_ZONE;
  return isValidTimeZone(fallback) ? fallback : "UTC";
}

/** "Now" in the user's time zone: today's date and the current wall-clock time. */
export async function getClock(): Promise<{ timeZone: string; today: string; nowTime: string }> {
  const timeZone = await getTimeZone();
  const { date, time } = nowInZone(timeZone);
  return { timeZone, today: date, nowTime: time };
}
