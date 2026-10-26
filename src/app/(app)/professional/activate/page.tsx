import type { Metadata } from "next";
import Link from "next/link";
import { ActivateForm } from "../../../../components/professional/ActivateForm";
import { PageHeading } from "../../../../components/ui";
import { requireUser } from "../../../../lib/auth/current-user";

export const instant = false;
export const metadata: Metadata = { title: "Professional access — MedCloud", robots: { index: false } };

export default async function ActivatePage() {
  const user = await requireUser();
  if (user.professional) {
    return (
      <>
        <PageHeading title="Professional access" subtitle={`This account is activated as a ${user.professional.role}.`} />
        <Link href="/shared" className="text-sm font-medium text-brand underline underline-offset-4">Go to your patients</Link>
      </>
    );
  }
  return (
    <>
      <PageHeading title="Professional access" subtitle="For doctors and pharmacists. Access is granted by an administrator, not by choosing a role." />
      <div className="max-w-xl rounded-lg border border-line bg-surface p-5">
        <p className="mb-4 text-sm text-muted">
          Enter the single-use code an administrator gave you. It only works while you are signed in with the email address it was issued to.
          Activating does not give you access to any patient: each patient must still invite you.
        </p>
        <ActivateForm />
      </div>
      <p className="mt-6 text-xs text-muted">MedCloud does not verify medical licences. The administrator who issued your code is vouching for you.</p>
    </>
  );
}
