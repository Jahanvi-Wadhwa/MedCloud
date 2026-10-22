import type { Metadata } from "next";
import Link from "next/link";
import { DoseRow } from "../../../components/doses/DoseRow";
import { EmptyState, PageHeading, btnSecondary } from "../../../components/ui";
import { requireUser } from "../../../lib/auth/current-user";
import { addDays, dateRange, formatWeekday } from "../../../lib/dates";
import { getRepository } from "../../../lib/repository";
import { adherence, historyForDate, type DoseState } from "../../../lib/schedule";
import { getTodayData } from "../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "History — MedCloud", robots: { index: false } };

const RANGES = [7, 14, 30];
const STATUSES: { value: string; label: string; match: (s: DoseState) => boolean }[] = [
  { value: "all", label: "All statuses", match: () => true },
  { value: "taken", label: "Taken", match: (s) => s === "taken" },
  { value: "skipped", label: "Skipped", match: (s) => s === "skipped" },
  { value: "missed", label: "Missed", match: (s) => s === "missed" || s === "overdue" },
];

export default async function HistoryPage({ searchParams }: PageProps<"/history">) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const days = RANGES.includes(Number(one(sp.days))) ? Number(one(sp.days)) : 7;
  const status = STATUSES.find((s) => s.value === one(sp.status)) ?? STATUSES[0];

  const { medicines, today, nowTime, timeZone } = await getTodayData(user.id);
  const medicine = medicines.find((m) => m.id === one(sp.medicine));
  const from = addDays(today, -(days - 1));
  const logs = await getRepository().listDoseLogs(user.id, from, today);
  const scope = medicine ? [medicine] : medicines;
  const adh = adherence(scope, logs, today, nowTime, days);

  const groups = dateRange(from, today)
    .reverse()
    .map((date) => ({
      date,
      doses: historyForDate(scope, logs, date, today, nowTime).filter((d) => d.state !== "upcoming" && status.match(d.state)),
    }))
    .filter((g) => g.doses.length > 0);

  const field = "block rounded-md border border-line bg-surface px-3.5 py-2.5 text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25";

  return (
    <>
      <PageHeading title="History" subtitle="Every dose that has come due, with what you recorded." />
      {medicines.length === 0 ? (
        <EmptyState title="No history yet" action={{ href: "/medicines/new", label: "Add a medicine" }}>
          Once you add a medicine and record doses, they are listed here.
        </EmptyState>
      ) : (
        <>
          <form method="get" className="mb-5 flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="days" className="mb-1.5 block text-sm font-medium text-ink">Period</label>
              <select id="days" name="days" defaultValue={days} className={field}>
                {RANGES.map((r) => <option key={r} value={r}>Last {r} days</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="medicine" className="mb-1.5 block text-sm font-medium text-ink">Medicine</label>
              <select id="medicine" name="medicine" defaultValue={medicine?.id ?? ""} className={field}>
                <option value="">All medicines</option>
                {medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="status" className="mb-1.5 block text-sm font-medium text-ink">Status</label>
              <select id="status" name="status" defaultValue={status.value} className={field}>
                {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
            <button type="submit" className={btnSecondary}>Apply</button>
            <Link href="/history" className="py-2.5 text-sm text-brand underline underline-offset-4">Reset</Link>
          </form>

          <p className="mb-5 text-sm text-muted" aria-live="polite">
            {adh.counted === 0
              ? "No doses have come due in this period."
              : `Adherence: ${adh.percent}% — ${adh.taken} taken, ${adh.skipped} skipped, ${adh.missed} missed of ${adh.counted} doses.`}
          </p>

          {groups.length === 0 ? (
            <EmptyState title="Nothing to show">No doses match these filters.</EmptyState>
          ) : (
            groups.map((g) => (
              <section key={g.date} className="mb-6" aria-label={formatWeekday(g.date)}>
                <h2 className="text-sm font-medium text-muted">{g.date === today ? "Today" : formatWeekday(g.date)}</h2>
                <ul className="mt-1 divide-y divide-line rounded-lg border border-line bg-surface px-4">
                  {g.doses.map((d) => <DoseRow key={`${d.medicineId}|${d.time}`} dose={d} timeZone={timeZone} />)}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </>
  );
}
