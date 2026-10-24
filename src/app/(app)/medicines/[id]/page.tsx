import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteMedicineButton } from "../../../../components/medicines/DeleteMedicineButton";
import { DoseRow } from "../../../../components/doses/DoseRow";
import { SourceNote } from "../../../../components/ui-extra";
import { MedicineBadge, Notice, PageHeading, btnSecondary } from "../../../../components/ui";
import { requireUser } from "../../../../lib/auth/current-user";
import { addDays, dateRange, formatWeekday } from "../../../../lib/dates";
import { frequencyLabel, rangeLabel, timesLabel } from "../../../../lib/medicines/format";
import { getRepository } from "../../../../lib/repository";
import { adherenceBreakdown, historyForDate, medicineStatus } from "../../../../lib/schedule";
import { getTodayData } from "../../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "Medicine — MedCloud", robots: { index: false } };

export default async function MedicinePage({ params, searchParams }: PageProps<"/medicines/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const notice = Array.isArray(sp.notice) ? sp.notice[0] : sp.notice;
  const medicine = await getRepository().getMedicine(user.id, id);
  if (!medicine) notFound();

  const { today, nowTime, timeZone } = await getTodayData(user.id);
  const from = addDays(today, -6);
  const logs30 = (await getRepository().listDoseLogs(user.id, addDays(today, -29), today)).filter((l) => l.medicineId === id);
  const logs = logs30.filter((l) => l.date >= from);
  const adh = adherenceBreakdown([medicine], logs30, today, nowTime, 30).totals;
  const recent = dateRange(from, today)
    .reverse()
    .map((date) => ({ date, doses: historyForDate([medicine], logs, date, today, nowTime) }))
    .filter((d) => d.doses.length > 0);

  return (
    <>
      <Notice code={notice} />
      <p className="mb-2 text-sm"><Link href="/medicines" className="text-brand underline underline-offset-4">← All medicines</Link></p>
      <PageHeading
        title={medicine.name}
        subtitle={medicine.dosage}
        actions={<Link href={`/medicines/${medicine.id}/edit`} className={btnSecondary}>Edit</Link>}
      />
      <div className="rounded-lg border border-line bg-surface p-5">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">Status</dt><dd className="mt-1"><MedicineBadge status={medicineStatus(medicine, today)} /></dd></div>
          <div><dt className="text-muted">How often</dt><dd className="mt-1 text-ink">{frequencyLabel(medicine.frequency)} at {timesLabel(medicine.times)}</dd></div>
          {medicine.source === "professional" ? <div><dt className="text-muted">Prescription</dt><dd className="mt-1"><SourceNote source={medicine.source} prescribedBy={medicine.prescribedBy} /></dd></div> : null}
          <div><dt className="text-muted">Dates</dt><dd className="mt-1 text-ink">{rangeLabel(medicine)}</dd></div>
          {medicine.instructions ? <div><dt className="text-muted">Instructions</dt><dd className="mt-1 text-ink">{medicine.instructions}</dd></div> : null}
          {medicine.notes ? <div className="sm:col-span-2"><dt className="text-muted">Notes</dt><dd className="mt-1 whitespace-pre-wrap text-ink">{medicine.notes}</dd></div> : null}
        </dl>
      </div>

      <p className="mt-4 text-sm text-muted" aria-live="polite">
        {adh.counted === 0
          ? "No doses of this medicine have come due in the last 30 days."
          : `Last 30 days: ${adh.percent}% of due doses taken (${adh.taken} taken, ${adh.skipped} skipped, ${adh.missed} missed).`}
      </p>

      <section aria-labelledby="recent-heading" className="mt-8">
        <h2 id="recent-heading" className="font-display text-2xl text-ink">Last 7 days</h2>
        {recent.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No doses recorded or scheduled in the last 7 days.</p>
        ) : (
          recent.map(({ date, doses }) => (
            <div key={date} className="mt-4">
              <h3 className="text-sm font-medium text-muted">{date === today ? "Today" : formatWeekday(date)}</h3>
              <ul className="mt-1 divide-y divide-line rounded-lg border border-line bg-surface px-4">
                {doses.map((d) => <DoseRow key={`${d.time}`} dose={d} timeZone={timeZone} />)}
              </ul>
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="danger-heading" className="mt-10 border-t border-line pt-6">
        <h2 id="danger-heading" className="text-sm font-medium text-ink">Delete this medicine</h2>
        <p className="mb-3 mt-1 text-sm text-muted">Removes the medicine and all of its dose history.</p>
        <DeleteMedicineButton id={medicine.id} name={medicine.name} />
      </section>
    </>
  );
}
