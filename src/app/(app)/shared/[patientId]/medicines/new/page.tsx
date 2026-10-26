import type { Metadata } from "next";
import Link from "next/link";
import { MedicineForm } from "../../../../../../components/medicines/MedicineForm";
import { PageHeading } from "../../../../../../components/ui";
import { AccessDenied } from "../../../../../../components/ui-extra";
import { getAccess } from "../../../../../../lib/access";
import { requireUser } from "../../../../../../lib/auth/current-user";
import { prescribeAction } from "../../../../../../lib/prescribing/actions";
import { mayPrescribe } from "../../../../../../lib/prescribing/rules";
import { getRepository } from "../../../../../../lib/repository";
import { isValidTimeZone, nowInZone } from "../../../../../../lib/dates";

export const instant = false;
export const metadata: Metadata = { title: "Prescribe — MedCloud", robots: { index: false } };

export default async function PrescribeNewPage({ params }: PageProps<"/shared/[patientId]/medicines/new">) {
  const viewer = await requireUser();
  const { patientId } = await params;
  if (!mayPrescribe(await getAccess(viewer, patientId))) return <AccessDenied />;
  const patient = await getRepository().findUserById(patientId);
  if (!patient) return <AccessDenied />;
  const today = nowInZone(isValidTimeZone(patient.timeZone) ? patient.timeZone : "UTC").date;
  return (
    <>
      <p className="mb-2 text-sm"><Link href={`/shared/${patientId}`} className="text-brand underline underline-offset-4">← {patient.name}</Link></p>
      <PageHeading title={`Prescribe for ${patient.name}`} subtitle="Recorded as prescribed by you, and logged in the patient’s activity log. MedCloud does not check prescriptions or give clinical guidance." />
      <div className="max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
        <MedicineForm
          action={prescribeAction}
          hidden={{ patientId }}
          cancelHref={`/shared/${patientId}`}
          submitLabel="Prescribe"
          initial={{ name: "", dosage: "", frequency: "daily", times: ["08:00"], startDate: today, endDate: "", instructions: "", notes: "" }}
        />
      </div>
    </>
  );
}
