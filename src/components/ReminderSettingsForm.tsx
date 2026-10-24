"use client";

import { useActionState } from "react";
import { saveReminderSettingsAction, type SettingsState } from "../lib/reminders/actions";
import type { ReminderSettings } from "../lib/types";
import { btnPrimary } from "./ui";

const input =
  "block rounded-md border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25";

export function ReminderSettingsForm({ settings }: { settings: ReminderSettings }) {
  const [state, formAction, pending] = useActionState<SettingsState, FormData>(saveReminderSettingsAction, {});
  return (
    <form action={formAction} className="space-y-5">
      <label className="flex items-start gap-2 text-sm text-ink">
        <input type="checkbox" name="emailEnabled" defaultChecked={settings.emailEnabled} className="mt-1" />
        <span>Email me when a dose is due. <span className="text-muted">One email per dose, sent to your account address.</span></span>
      </label>
      <div>
        <label htmlFor="missedAfterMinutes" className="mb-1.5 block text-sm font-medium text-ink">
          Alert my caregivers if a dose has not been recorded after
        </label>
        <select id="missedAfterMinutes" name="missedAfterMinutes" defaultValue={settings.missedAfterMinutes} className={input}>
          <option value={30}>30 minutes</option>
          <option value={60}>1 hour</option>
          <option value={120}>2 hours</option>
        </select>
        <p className="mt-1.5 text-sm text-muted">Only caregivers you’ve switched alerts on for (under Care team) are ever alerted, and at most once per dose.</p>
      </div>
      <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Saving…" : "Save settings"}</button>
      <p role="status" aria-live="polite" className="text-sm">
        {state.saved ? <span className="text-taken">Settings saved.</span> : null}
        {state.error ? <span className="text-missed">{state.error}</span> : null}
      </p>
    </form>
  );
}
