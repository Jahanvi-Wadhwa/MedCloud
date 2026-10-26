import type { Metadata } from "next";
import { ReminderSettingsForm } from "../../../../components/ReminderSettingsForm";
import { VerificationPanel } from "../../../../components/VerificationPanel";
import { PageHeading } from "../../../../components/ui";
import { requireUser } from "../../../../lib/auth/current-user";
import { formatRecordedAt } from "../../../../lib/dates";
import { getNotifier } from "../../../../lib/notify";
import { getRepository } from "../../../../lib/repository";
import { getTodayData } from "../../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "Reminders — MedCloud", robots: { index: false } };

export default async function ReminderSettingsPage() {
  const user = await requireUser();
  const notifier = getNotifier();
  const { today, timeZone } = await getTodayData(user.id);
  const records = await getRepository().listNotifications(user.id, today);
  const settings = user.reminders ?? { emailEnabled: false, missedAfterMinutes: 60 };

  return (
    <>
      <PageHeading title="Reminders" subtitle="How MedCloud tells you, and the people you choose, about doses." />

      <div
        role="note"
        className={`mb-6 rounded-md border px-4 py-3 text-sm ${notifier.delivers ? "border-taken/30 bg-taken-soft text-taken" : "border-skipped/40 bg-skipped-soft text-ink"}`}
      >
        {notifier.delivers ? (
          <p><span className="font-medium">Email delivery is on</span> (Amazon SES). Reminders are sent even when MedCloud is closed.</p>
        ) : (
          <p>
            <span className="font-medium">Email delivery is not configured here.</span> Reminders and alerts are simulated: they are
            recorded in a local outbox file and nothing is sent to anyone. The banner shown while MedCloud is open still works.
          </p>
        )}
      </div>

      {notifier.delivers ? (
        <div className="mb-6 max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
          <VerificationPanel email={user.email} verified={Boolean(user.emailVerifiedAt)} />
        </div>
      ) : null}

      <div className="max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
        <ReminderSettingsForm settings={settings} />
      </div>

      <p className="mt-4 max-w-2xl text-sm text-muted">
        Your time zone is <span className="font-medium text-ink">{user.timeZone ?? "not saved yet (open any page in your browser to set it)"}</span>.
        Reminders follow it, so they arrive at the times you set wherever you are.
      </p>

      <section aria-labelledby="status-heading" className="mt-8">
        <h2 id="status-heading" className="font-display text-2xl text-ink">Today’s delivery status</h2>
        {records.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nothing has been sent to you today.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {records.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="text-ink">{r.kind === "reminder" ? "Dose reminder" : "Missed-dose alert"}</span>
                <span className={r.status === "failed" ? "text-missed" : r.status === "sent" ? "text-taken" : "text-muted"}>
                  {r.status === "sent" ? (notifier.delivers ? "Sent" : "Simulated") : r.status === "failed" ? `Failed (${r.lastErrorCode ?? "error"}), will retry` : "In progress"}
                  {" · "}{formatRecordedAt(r.updatedAt, timeZone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
