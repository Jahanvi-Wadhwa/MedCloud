import type { Metadata } from "next";
import Link from "next/link";
import { AdherencePanel } from "../../../../components/AdherencePanel";
import { LeaveShareButton } from "../../../../components/sharing/LeaveShareButton";
import { DoseRow } from "../../../../components/doses/DoseRow";
import { MedicineBadge, Notice, PageHeading, btnPrimary } from "../../../../components/ui";
import { AccessDenied } from "../../../../components/ui-extra";
import { requireUser } from "../../../../lib/auth/current-user";
import { getAccess } from "../../../../lib/access";
import { nowInZone, formatRecordedAt, dateRange, formatWeekday } from "../../../../lib/dates";
import { frequencyLabel, rangeLabel, timesLabel } from "../../../../lib/medicines/format";
import { DOCUMENT_KINDS, humanSize } from "../../../../lib/documents/validation";
import { getRepository } from "../../../../lib/repository";
import { addDays } from "../../../../lib/dates";
import { adherenceBreakdown, dosesForDate, historyForDate, medicineStatus } from "../../../../lib/schedule";

export const instant = false;
export const metadata: Metadata = { title: "Shared patient — MedCloud", robots: { index: false } };

const DAYS = 14;

export default async function SharedPatientPage({ params, searchParams }: PageProps<"/shared/[patientId]">) {
  const viewer = await requireUser();
  const { patientId } = await params;
  const sp = await searchParams;
  const notice = Array.isArray(sp.notice) ? sp.notice[0] : sp.notice;
  // Authorization is decided here, on the server, from the stored share record, not from the URL.
  const access = await getAccess(viewer, patientId);
  if (!access || access.kind === "self") return <AccessDenied />;

  const repo = getRepository();
  const patient = await repo.findUserById(patientId);
  if (!patient) return <AccessDenied />;

  const timeZone = patient.timeZone ?? viewer.timeZone ?? "UTC";
  const { date: today, time: nowTime } = nowInZone(timeZone);
  const docs = (await repo.listDocuments(patientId)).filter((d) => d.sharedWithCareTeam);
  const [medicines, logs, audit] = await Promise.all([
    repo.listMedicines(patientId),
    repo.listDoseLogs(patientId, addDays(today, -(DAYS - 1)), today),
    access.kind === "professional" ? repo.listAudit(patientId, 40) : Promise.resolve([]),
  ]);
  const breakdown = adherenceBreakdown(medicines, logs, today, nowTime, DAYS);
  const todayDoses = dosesForDate(medicines, logs, today, today, nowTime);
  const changes = audit.filter((e) => e.action.startsWith("prescri") || e.action === "prescribed_medicine_edited_by_patient").slice(0, 8);
  const history = dateRange(addDays(today, -6), today)
    .reverse()
    .map((date) => ({ date, doses: historyForDate(medicines, logs, date, today, nowTime).filter((d) => d.state !== "upcoming") }))
    .filter((g) => g.doses.length > 0);

  return (
    <>
      <Notice code={notice} />
      <p className="mb-2 text-sm"><Link href="/shared" className="text-brand underline underline-offset-4">← Shared with me</Link></p>
      <PageHeading
        title={patient.name}
        subtitle={
          access.canPrescribe
            ? "You can view this patient’s medicines and update their prescriptions."
            : "Read-only view. You can’t change medicines or record doses for this person."
        }
        actions={
          access.canPrescribe ? (
            <Link href={`/shared/${patientId}/medicines/new`} className={btnPrimary}>Prescribe a medicine</Link>
          ) : undefined
        }
      />

      <AdherencePanel breakdown={breakdown} days={DAYS} today={today} />

      <section aria-labelledby="today-heading" className="mt-8">
        <h2 id="today-heading" className="font-display text-2xl text-ink">Today’s schedule</h2>
        {todayDoses.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No doses are scheduled today.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {todayDoses.map((d) => <DoseRow key={`${d.medicineId}|${d.time}`} dose={d} timeZone={timeZone} editable={false} />)}
          </ul>
        )}
      </section>

      <section aria-labelledby="history-heading" className="mt-8">
        <h2 id="history-heading" className="font-display text-2xl text-ink">Dose history, last 7 days</h2>
        {history.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No doses have come due in the last 7 days.</p>
        ) : (
          history.map((g) => (
            <div key={g.date} className="mt-4">
              <h3 className="text-sm font-medium text-muted">{g.date === today ? "Today" : formatWeekday(g.date)}</h3>
              <ul className="mt-1 divide-y divide-line rounded-lg border border-line bg-surface px-4">
                {g.doses.map((d) => <DoseRow key={`${d.medicineId}|${d.time}`} dose={d} timeZone={timeZone} editable={false} />)}
              </ul>
            </div>
          ))
        )}
      </section>

      <section aria-labelledby="meds-heading" className="mt-8">
        <h2 id="meds-heading" className="font-display text-2xl text-ink">Medicines</h2>
        {medicines.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No medicines have been added.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {medicines.map((m) => (
              <li key={m.id} className="rounded-lg border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-ink">{m.name} <span className="font-normal text-muted">· {m.dosage}</span></p>
                    <p className="mt-1 text-sm text-muted">{frequencyLabel(m.frequency)} at {timesLabel(m.times)}</p>
                    <p className="text-sm text-muted">{rangeLabel(m)}</p>
                    {m.instructions ? <p className="text-sm text-muted">{m.instructions}</p> : null}
                    <p className="mt-1 text-xs text-muted">
                      {m.source === "professional" && m.prescribedBy
                        ? `Prescribed by ${m.prescribedBy.name} (${m.prescribedBy.role})`
                        : "Entered by the patient"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <MedicineBadge status={medicineStatus(m, today)} />
                    {access.canPrescribe ? (
                      <Link href={`/shared/${patientId}/medicines/${m.id}/edit`} className="text-sm font-medium text-brand underline underline-offset-4">Edit</Link>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="docs-heading" className="mt-8">
        <h2 id="docs-heading" className="font-display text-2xl text-ink">Documents shared with you</h2>
        {docs.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{patient.name} hasn’t shared any documents.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {docs.map((d) => (
              <li key={d.id} className="py-3 text-sm">
                <p className="font-medium text-ink">{d.title}</p>
                <p className="text-muted">{DOCUMENT_KINDS.find((k) => k.value === d.kind)?.label} · {humanSize(d.size)}</p>
                <p className="mt-0.5">
                  <a href={`/api/documents/${patientId}/${d.id}`} target="_blank" rel="noopener" className="text-brand underline underline-offset-4">View</a>
                  {" · "}
                  <a href={`/api/documents/${patientId}/${d.id}?download=1`} className="text-brand underline underline-offset-4">Download</a>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {access.kind === "professional" ? (
        <section aria-labelledby="changes-heading" className="mt-8">
          <h2 id="changes-heading" className="font-display text-2xl text-ink">Recent prescription changes</h2>
          {changes.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No prescription changes have been recorded.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
              {changes.map((e) => (
                <li key={e.id} className="py-3 text-sm">
                  <p className="text-ink">{e.detail}</p>
                  <p className="mt-0.5 text-xs text-muted">{e.actorName} · {formatRecordedAt(e.at, timeZone)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <div className="mt-8">
        <LeaveShareButton patientId={patientId} kind={access.kind} name={patient.name} />
      </div>

      <p className="mt-4 text-xs text-muted">
        MedCloud shows what {patient.name} recorded. It does not verify prescriptions or professional licences and gives no medical advice.
      </p>
    </>
  );
}
