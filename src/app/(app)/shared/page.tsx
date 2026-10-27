import type { Metadata } from "next";
import Link from "next/link";
import { LeaveShareButton } from "../../../components/sharing/LeaveShareButton";
import { EmptyState, Notice, PageHeading } from "../../../components/ui";
import { activeGrantsFor } from "../../../lib/access";
import { requireUser } from "../../../lib/auth/current-user";
import { addDays, nowInZone } from "../../../lib/dates";
import { getRepository } from "../../../lib/repository";
import { adherenceBreakdown } from "../../../lib/schedule";

export const instant = false;
export const metadata: Metadata = { title: "Shared with me — MedCloud", robots: { index: false } };

export default async function SharedPage({ searchParams }: PageProps<"/shared">) {
  const user = await requireUser();
  const sp = await searchParams;
  const notice = Array.isArray(sp.notice) ? sp.notice[0] : sp.notice;
  const repo = getRepository();
  // The grantee-side index can be stale, so activeGrantsFor confirms each entry against the authoritative record.
  const shares = await activeGrantsFor(user);
  const rows = (
    await Promise.all(
      shares.map(async (s) => {
        const patient = await repo.findUserById(s.patientId);
        if (!patient) return null;
        // 7-day summary computed in the patient's own time zone, from the same rules as every other view.
        const { date: today, time: nowTime } = nowInZone(patient.timeZone ?? user.timeZone ?? "UTC");
        const [meds, logs] = await Promise.all([repo.listMedicines(s.patientId), repo.listDoseLogs(s.patientId, addDays(today, -6), today)]);
        return { share: s, name: patient.name, totals: adherenceBreakdown(meds, logs, today, nowTime, 7).totals };
      }),
    )
  )
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <Notice code={notice} />
      <PageHeading
        title={user.professional ? "Patients" : "Shared with me"}
        subtitle="People who have chosen to share their medicines with you. Adherence is for the last 7 days."
      />
      {rows.length === 0 ? (
        <EmptyState title="Nobody has shared anything with you yet">
          When someone invites you and you accept, they appear here.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ share, name, totals }) => (
            <li key={`${share.patientId}-${share.kind}`} className="rounded-lg border border-line bg-surface p-4">
              <Link href={`/shared/${share.patientId}`} className="font-medium text-ink underline-offset-4 hover:underline">{name}</Link>
              <p className="mt-1 text-sm text-muted">
                {share.kind === "professional" ? "Doctor or pharmacist" : "Caregiver"} ·{" "}
                {share.permission === "prescribe" ? "can update prescriptions" : "view only"}
              </p>
              <p className="mt-1 text-sm text-ink">
                {totals.counted === 0
                  ? "No doses have come due yet."
                  : `${totals.percent}% adherence · ${totals.taken} taken · ${totals.skipped} skipped · `}
                {totals.counted > 0 ? <span className={totals.missed ? "font-medium text-missed" : ""}>{totals.missed} missed</span> : null}
              </p>
              <div className="mt-3">
                <LeaveShareButton patientId={share.patientId} kind={share.kind} name={name} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
