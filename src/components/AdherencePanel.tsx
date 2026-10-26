import { formatWeekday } from "../lib/dates";
import type { Breakdown } from "../lib/schedule";
import { Stat } from "./ui-extra";

/** Taken / skipped / missed / pending, in total, per day and per medicine. Read-only. */
export function AdherencePanel({ breakdown, days, today }: { breakdown: Breakdown; days: number; today: string }) {
  const { totals, perDay, perMedicine } = breakdown;
  const pending = perDay.reduce((n, d) => n + d.pending, 0);
  const activeDays = [...perDay].reverse().filter((d) => d.taken + d.skipped + d.missed + d.pending > 0);
  return (
    <section aria-labelledby="adherence-heading">
      <h2 id="adherence-heading" className="font-display text-2xl text-ink">Adherence, last {days} days</h2>
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Adherence" value={totals.percent === null ? "—" : `${totals.percent}%`} hint={totals.counted ? `${totals.taken} of ${totals.counted} doses taken` : "no doses due yet"} />
        <Stat label="Taken" value={String(totals.taken)} />
        <Stat label="Skipped" value={String(totals.skipped)} hint="recorded on purpose" />
        <Stat label="Missed" value={String(totals.missed)} hint="nothing recorded" />
        <Stat label="Still to come" value={String(pending)} hint="upcoming or due" />
      </div>

      {activeDays.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No doses were scheduled in this period.</p>
      ) : (
      <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[28rem] text-left text-sm">
          <caption className="sr-only">Doses per day</caption>
          <thead className="text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Day</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Taken</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Skipped</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Missed</th>
              <th scope="col" className="px-4 py-2.5 font-medium">To come</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {activeDays.map((d) => (
              <tr key={d.date}>
                <th scope="row" className="px-4 py-2.5 font-normal text-ink">{d.date === today ? "Today" : formatWeekday(d.date)}</th>
                <td className="px-4 py-2.5 text-taken">{d.taken}</td>
                <td className="px-4 py-2.5 text-skipped">{d.skipped}</td>
                <td className={`px-4 py-2.5 ${d.missed ? "text-missed" : "text-muted"}`}>{d.missed}</td>
                <td className="px-4 py-2.5 text-muted">{d.pending}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {perMedicine.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <caption className="sr-only">Adherence by medicine</caption>
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">Medicine</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Taken</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Skipped</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Missed</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Adherence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {perMedicine.map((m) => (
                <tr key={m.medicineId}>
                  <th scope="row" className="px-4 py-2.5 font-normal text-ink">{m.name}</th>
                  <td className="px-4 py-2.5">{m.taken}</td>
                  <td className="px-4 py-2.5">{m.skipped}</td>
                  <td className="px-4 py-2.5">{m.missed}</td>
                  <td className="px-4 py-2.5">{m.percent === null ? "—" : `${m.percent}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="mt-2 text-xs text-muted">Skipped means the patient recorded skipping it. Missed means nothing was recorded after the dose was due.</p>
    </section>
  );
}
