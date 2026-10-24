import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeading } from "../../../components/ui";
import { requireUser } from "../../../lib/auth/current-user";
import { getRepository } from "../../../lib/repository";

export const instant = false;
export const metadata: Metadata = { title: "Shared with me — MedCloud", robots: { index: false } };

export default async function SharedPage() {
  const user = await requireUser();
  const repo = getRepository();
  // The list is discovery only; each patient page re-checks the authoritative share record.
  const shares = (await repo.listSharesByGrantee(user.id)).filter((s) => s.status === "active");
  const rows = (
    await Promise.all(
      shares.map(async (s) => {
        const patient = await repo.findUserById(s.patientId);
        return patient ? { share: s, name: patient.name } : null;
      }),
    )
  )
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <PageHeading title="Shared with me" subtitle="People who have chosen to share their medicines with you." />
      {rows.length === 0 ? (
        <EmptyState title="Nobody has shared anything with you yet">
          When someone invites you and you accept, they appear here.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ share, name }) => (
            <li key={`${share.patientId}-${share.kind}`} className="rounded-lg border border-line bg-surface p-4">
              <Link href={`/shared/${share.patientId}`} className="font-medium text-ink underline-offset-4 hover:underline">{name}</Link>
              <p className="mt-1 text-sm text-muted">
                {share.kind === "professional" ? "Doctor or pharmacist" : "Caregiver"} ·{" "}
                {share.permission === "prescribe" ? "can update prescriptions" : "view only"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
