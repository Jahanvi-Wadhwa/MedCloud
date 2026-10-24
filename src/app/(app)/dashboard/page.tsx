import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "../../../lib/auth/current-user";
import { DoseRow } from "../../../components/doses/DoseRow";
import { EmptyState } from "../../../components/ui";
import { getRepository } from "../../../lib/repository";
import { addDays, formatTime, formatWeekday } from "../../../lib/dates";
import { AdherencePanel } from "../../../components/AdherencePanel";
import { adherenceBreakdown, medicineStatus, summarize, upcomingDoses } from "../../../lib/schedule";
import { getTodayData } from "../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "Today — MedCloud", robots: { index: false } };

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1.5 font-display text-3xl text-ink">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export default async function DashboardPage() {
  const user = await requireUser();
  const repo = getRepository();
  const { medicines, doses, today, nowTime, timeZone } = await getTodayData(user.id);
  const week = await repo.listDoseLogs(user.id, addDays(today, -6), addDays(today, 7));
  const summary = summarize(doses);
  const breakdown = adherenceBreakdown(medicines, week, today, nowTime, 7);
  const adh = breakdown.totals;
  const upcoming = upcomingDoses(medicines, week, today, nowTime, 5);
  const active = medicines.filter((m) => medicineStatus(m, today) === "active").length;
  const firstName = user.name.split(" ")[0];

  return (
    <>
      <div className="mb-6">
        <h1 className="font-display text-3xl text-ink sm:text-4xl">Hello, {firstName}</h1>
        <p className="mt-1.5 text-sm text-muted">{formatWeekday(today)} · {formatTime(nowTime)} ({timeZone})</p>
      </div>

      {medicines.length === 0 ? (
        <EmptyState title="Add your first medicine" action={{ href: "/medicines/new", label: "Add a medicine" }}>
          Enter a medicine, its dose and the times you take it. Today’s schedule and your history will appear here.
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Today" value={`${summary.taken}/${summary.total}`} hint="doses taken" />
            <Stat label="Still to take" value={String(summary.pending)} hint="today" />
            <Stat
              label="7-day adherence"
              value={adh.percent === null ? "—" : `${adh.percent}%`}
              hint={adh.counted ? `${adh.taken} of ${adh.counted} doses` : "no doses yet"}
            />
            <Stat label="Active medicines" value={String(active)} />
          </div>

          <section aria-labelledby="today-heading" className="mt-8">
            <div className="flex items-center justify-between">
              <h2 id="today-heading" className="font-display text-2xl text-ink">Today’s schedule</h2>
              <Link href="/medicines/new" className="text-sm font-medium text-brand underline underline-offset-4">
                Add medicine
              </Link>
            </div>
            {doses.length === 0 ? (
              <div className="mt-3">
                <EmptyState title="Nothing scheduled today">
                  None of your medicines have a dose today. Check your start and end dates on the Medicines page.
                </EmptyState>
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
                {doses.map((d) => (
                  <DoseRow key={`${d.medicineId}|${d.time}`} dose={d} timeZone={timeZone} />
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="upcoming-heading" className="mt-8">
            <h2 id="upcoming-heading" className="font-display text-2xl text-ink">Coming up</h2>
            {upcoming.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No further doses are scheduled in the next 7 days.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
                {upcoming.map((d) => (
                  <li key={`${d.medicineId}|${d.date}|${d.time}`} className="flex items-center justify-between gap-4 py-3 text-sm">
                    <span className="font-medium text-ink">{d.name} <span className="font-normal text-muted">· {d.dosage}</span></span>
                    <span className="text-muted">{d.date === today ? "Today" : formatWeekday(d.date)}, {formatTime(d.time)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {medicines.length > 0 ? (
        <div className="mt-8">
          <AdherencePanel breakdown={breakdown} days={7} today={today} />
          <p className="mt-2 text-sm"><Link href="/history" className="text-brand underline underline-offset-4">See full history and filters</Link></p>
        </div>
      ) : null}

      <p className="mt-8 text-xs text-muted">
        Storage: {repo.description}.{" "}
        MedCloud records what you enter and is not medical advice.
      </p>
    </>
  );
}
