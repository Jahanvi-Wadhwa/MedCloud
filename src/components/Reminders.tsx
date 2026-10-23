"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatTime, nowInZone } from "../lib/dates";

export interface PendingDose {
  key: string;
  name: string;
  dosage: string;
  time: string;
}

/**
 * In-app reminders. They only work while MedCloud is open in a browser tab: the page checks the
 * clock every 30 seconds and refreshes its data every minute. There is no background push, email
 * or SMS delivery.
 */
export function Reminders({ doses, timeZone }: { doses: PendingDose[]; timeZone: string }) {
  const router = useRouter();
  const [nowTime, setNowTime] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const notified = useRef(new Set<string>());

  useEffect(() => {
    const tick = () => setNowTime(nowInZone(timeZone).time);
    // Deferred so the first render matches the server's HTML.
    const first = setTimeout(() => {
      tick();
      if (typeof Notification !== "undefined") setPermission(Notification.permission);
    }, 0);
    const id = setInterval(tick, 30_000);
    const refresh = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      clearInterval(refresh);
    };
  }, [timeZone, router]);

  const due = useMemo(() => (nowTime ? doses.filter((d) => d.time <= nowTime) : []), [doses, nowTime]);

  useEffect(() => {
    if (permission !== "granted") return;
    for (const d of due) {
      if (notified.current.has(d.key)) continue;
      notified.current.add(d.key);
      new Notification("Time for your medicine", {
        body: `${d.name} · ${d.dosage} (scheduled ${formatTime(d.time)})`,
        tag: d.key,
      });
    }
  }, [due, permission]);

  async function enableAlerts() {
    if (typeof Notification === "undefined") return;
    setPermission(await Notification.requestPermission());
  }

  return (
    <div className="space-y-2">
      {due.length > 0 ? (
        <section
          aria-label="Medication reminders"
          className="rounded-lg border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand-strong"
        >
          <p className="font-medium">
            {due.length === 1 ? "1 dose is due" : `${due.length} doses are due`}
          </p>
          <ul className="mt-1 list-inside list-disc">
            {due.map((d) => (
              <li key={d.key}>
                {d.name} · {d.dosage} at {formatTime(d.time)}
              </li>
            ))}
          </ul>
          <Link href="/dashboard" className="mt-2 inline-block font-medium underline underline-offset-4">
            Record on Today
          </Link>
        </section>
      ) : null}
      {permission === "default" ? (
        <p className="text-xs text-muted">
          Reminders show here while MedCloud is open.{" "}
          <button type="button" onClick={enableAlerts} className="font-medium text-brand underline underline-offset-4">
            Also show browser alerts
          </button>
        </p>
      ) : null}
    </div>
  );
}
