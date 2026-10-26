// The reminder worker. It has no browser, no cookies and no UI: it reads each user's stored schedule
// and stored time zone, decides which doses need a notification *right now*, and sends each at most
// once. It can be run from a CLI, an HTTP route or a scheduled function; it never imports Next.js.
import { requiresVerifiedEmail } from "../auth/email-verification";
import { addDays, isValidTimeZone, minutesOf, nowInZone, formatTime } from "../dates";
import { appBaseUrl, type Notifier } from "../notify";
import { NotifyError } from "../notify/types";
import type { Repository } from "../repository/types";
import { dosesForDate } from "../schedule";
import type { NotificationKind, User } from "../types";

/** A reminder is only sent while the dose is at most this many minutes overdue (no stale reminders after an outage). */
export const REMINDER_WINDOW_MINUTES = 120;
/** Missed-dose alerts stop this long after the dose time: an alert a day late is noise, not help. */
export const ALERT_MAX_AGE_MINUTES = 6 * 60;
/** A failed notification is retried on later runs up to this many attempts in total. */
export const MAX_ATTEMPTS = 3;
/** Hard ceiling per recipient per day, so a bad schedule or a bug can never flood an inbox. */
export const MAX_PER_RECIPIENT_PER_DAY = 12;
export const DEFAULT_MISSED_AFTER_MINUTES = 60;

export interface RunSummary {
  usersChecked: number;
  sent: number;
  failed: number;
  /** Already sent / in progress / out of attempts: deliberately not sent again. */
  alreadyHandled: number;
  /** Not sent because the recipient hit the daily ceiling. */
  capped: number;
}

export interface RunOptions {
  repo: Repository;
  notifier: Notifier;
  now?: Date;
  /** Structured, health-data-free log line. Defaults to console.info as JSON. */
  log?: (event: Record<string, string | number>) => void;
}

const defaultLog = (e: Record<string, string | number>) => console.info(JSON.stringify({ app: "medcloud", ...e }));

function zoneOf(user: User): string {
  if (isValidTimeZone(user.timeZone)) return user.timeZone;
  return isValidTimeZone(process.env.DEFAULT_TIME_ZONE) ? process.env.DEFAULT_TIME_ZONE : "UTC";
}

export async function runReminders({ repo, notifier, now = new Date(), log = defaultLog }: RunOptions): Promise<RunSummary> {
  const summary: RunSummary = { usersChecked: 0, sent: 0, failed: 0, alreadyHandled: 0, capped: 0 };
  const nowIso = now.toISOString();
  // With a real email channel, never mail an address nobody has confirmed.
  const needVerified = requiresVerifiedEmail(notifier.delivers);
  const confirmed = (u: Pick<User, "emailVerifiedAt">) => !needVerified || Boolean(u.emailVerifiedAt);

  async function sendOnce(args: {
    recipient: Pick<User, "id" | "email">;
    kind: NotificationKind;
    patientId: string;
    medicineId: string;
    date: string;
    time: string;
    subject: string;
    text: string;
  }) {
    const { recipient, kind, patientId, medicineId, date, time } = args;
    if ((await repo.listNotifications(recipient.id, date)).length >= MAX_PER_RECIPIENT_PER_DAY) {
      summary.capped++;
      return;
    }
    const key = `${kind}|${patientId}|${medicineId}|${date}|${time}`;
    const claim = await repo.claimNotification({ key, kind, recipientId: recipient.id, patientId, date }, nowIso, MAX_ATTEMPTS);
    if (!claim) {
      summary.alreadyHandled++;
      return;
    }
    try {
      await notifier.send({ to: recipient.email, subject: args.subject, text: args.text });
      await repo.finishNotification(recipient.id, date, key, "sent", new Date().toISOString());
      summary.sent++;
      log({ event: "notification", kind, status: "sent", attempt: claim.attempts, channel: notifier.channel });
    } catch (err) {
      const code = err instanceof NotifyError ? err.code : "SEND_FAILED";
      await repo.finishNotification(recipient.id, date, key, "failed", new Date().toISOString(), code);
      summary.failed++;
      // Codes only: no addresses, names, medicines or provider messages.
      log({ event: "notification", kind, status: "failed", attempt: claim.attempts, code, channel: notifier.channel });
    }
  }

  for (const userId of await repo.listReminderUserIds()) {
    const user = await repo.findUserById(userId);
    if (!user?.reminders) continue;
    summary.usersChecked++;

    const tz = zoneOf(user);
    const { date: today, time: nowTime } = nowInZone(tz, now);
    const yesterday = addDays(today, -1);
    const [medicines, logs, shares] = await Promise.all([
      repo.listMedicines(user.id),
      repo.listDoseLogs(user.id, yesterday, today),
      repo.listSharesByPatient(user.id),
    ]);
    if (medicines.length === 0) continue;

    // Only caregivers the patient consented to, and who still have active access.
    const alertees = (
      await Promise.all(
        shares
          .filter((s) => s.status === "active" && s.kind === "caregiver" && s.alertOnMissed)
          .map((s) => repo.findUserById(s.granteeId)),
      )
    ).filter((u): u is User => Boolean(u) && confirmed(u as User));
    const wantsOwn = user.reminders.emailEnabled && confirmed(user);
    if (!wantsOwn && alertees.length === 0) continue;
    const missedAfter = user.reminders.missedAfterMinutes || DEFAULT_MISSED_AFTER_MINUTES;

    for (const date of [yesterday, today]) {
      const dayOffset = date === today ? 0 : 1;
      for (const dose of dosesForDate(medicines, logs, date, today, nowTime)) {
        // Recorded doses, and doses that are not due yet, never notify.
        if (dose.state === "taken" || dose.state === "skipped" || dose.state === "upcoming") continue;
        const elapsed = dayOffset * 1440 + minutesOf(nowTime) - minutesOf(dose.time);
        const when = `${formatTime(dose.time)}${date === today ? "" : " yesterday"}`;

        if (wantsOwn && elapsed >= 0 && elapsed <= REMINDER_WINDOW_MINUTES) {
          await sendOnce({
            recipient: user,
            kind: "reminder",
            patientId: user.id,
            medicineId: dose.medicineId,
            date,
            time: dose.time,
            subject: "Time for your medicine",
            text: `It's time to take ${dose.name} (${dose.dosage}), scheduled for ${when}.\n\nRecord it in MedCloud: ${appBaseUrl()}/dashboard`,
          });
        }
        if (elapsed >= missedAfter && elapsed <= ALERT_MAX_AGE_MINUTES) {
          for (const caregiver of alertees) {
            await sendOnce({
              recipient: caregiver,
              kind: "missed_alert",
              patientId: user.id,
              medicineId: dose.medicineId,
              date,
              time: dose.time,
              subject: `${user.name} may have missed a dose`,
              // Deliberately no medicine name or dose: email is not private, and a caregiver can sign in to see details.
              text: `${user.name} has not recorded a dose scheduled for ${when}.\n\nYou receive this because ${user.name} chose to alert you. Sign in to see details: ${appBaseUrl()}/shared/${user.id}`,
            });
          }
        }
      }
    }
  }
  return summary;
}
