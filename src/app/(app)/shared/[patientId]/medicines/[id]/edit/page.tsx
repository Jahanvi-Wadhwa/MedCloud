import type { Metadata } from "next";
import Link from "next/link";
import { MedicineForm } from "../../../../../../../components/medicines/MedicineForm";
import { PageHeading } from "../../../../../../../components/ui";
import { AccessDenied } from "../../../../../../../components/ui-extra";
import { getAccess } from "../../../../../../../lib/access";
import { requireUser } from "../../../../../../../lib/auth/current-user";
import { prescribeAction } from "../../../../../../../lib/prescribing/actions";
import { mayPrescribe } from "../../../../../../../lib/prescribing/rules";
import { getRepository } from "../../../../../../../lib/repository";

export const instant = false;
export const metadata: Metadata = { title: "Update prescription — MedCloud", robots: { index: false } };

export default async function PrescribeEditPage({ params }: PageProps<"/shared/[patientId]/medicines/[id]/edit">) {
  const viewer = await requireUser();
  const { patientId, id } = await params;
  if (!mayPrescribe(await getAccess(viewer, patientId))) return <AccessDenied />;
  const repo = getRepository();
  const [patient, m] = await Promise.all([repo.findUserById(patientId), repo.getMedicine(patientId, id)]);
  if (!patient || !m) return <AccessDenied />;
  return (
    <>
      <p className="mb-2 text-sm"><Link href={`/shared/${patientId}`} className="text-brand underline underline-offset-4">← {patient.name}</Link></p>
      <PageHeading
        title={`Update ${m.name}`}
        subtitle={
          m.source === "professional" && m.prescribedBy
            ? `Currently prescribed by ${m.prescribedBy.name}. Saving records you as the prescriber and logs what changed.`
            : "Entered by the patient. Saving records you as the prescriber and logs what changed."
        }
      />
      <div className="max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
        <MedicineForm
          action={prescribeAction}
          id={m.id}
          hidden={{ patientId }}
          cancelHref={`/shared/${patientId}`}
          submitLabel="Save prescription"
          initial={{
            name: m.name, dosage: m.dosage, frequency: m.frequency, times: m.times,
            startDate: m.startDate, endDate: m.endDate ?? "", instructions: m.instructions ?? "", notes: m.notes ?? "",
          }}
        />
      </div>
    </>
  );
}
