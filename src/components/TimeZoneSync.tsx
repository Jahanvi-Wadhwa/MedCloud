"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { saveTimeZoneAction } from "../lib/reminders/actions";

/** Stores the browser's time zone in a cookie so the server computes "today" in the user's zone. */
export function TimeZoneSync({ current, stored }: { current: string; stored?: string }) {
  const router = useRouter();
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // Keep the stored zone current: the background reminder worker has no browser to ask.
    if (tz && tz !== stored) void saveTimeZoneAction(tz);
    if (tz && tz !== current) {
      document.cookie = `medcloud_tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    }
  }, [current, stored, router]);
  return null;
}
