import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeleteMedicineButton } from "../../../../../components/medicines/DeleteMedicineButton";
import { MedicineForm } from "../../../../../components/medicines/MedicineForm";
import { PageHeading } from "../../../../../components/ui";
import { requireUser } from "../../../../../lib/auth/current-user";
import { updateMedicineAction } from "../../../../../lib/medicines/actions";
import { getRepository } from "../../../../../lib/repository";

export const instant = false;
export const metadata: Metadata = { title: "Edit medicine — MedCloud", robots: { index: false } };

export default async function EditMedicinePage({ params }: PageProps<"/medicines/[id]/edit">) {
  const user = await requireUser();
  const { id } = await params;
  const m = await getRepository().getMedicine(user.id, id);
  if (!m) notFound();
  return (
    <>
      <PageHeading title={`Edit ${m.name}`} subtitle="Changing the dose times applies from today; recorded doses are kept." />
      {m.source === "professional" ? (
        <p role="note" className="mb-4 max-w-2xl rounded-md border border-skipped/30 bg-skipped-soft px-3.5 py-3 text-sm text-skipped">
          This medicine was prescribed by {m.prescribedBy?.name ?? "a professional"}. If you change it here it will be shown as patient-entered, and the change is recorded in your activity log for your care team.
        </p>
      ) : null}
      <div className="max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
        <MedicineForm
          action={updateMedicineAction}
          id={m.id}
          cancelHref={`/medicines/${m.id}`}
          submitLabel="Save changes"
          initial={{
            name: m.name, dosage: m.dosage, frequency: m.frequency, times: m.times,
            startDate: m.startDate, endDate: m.endDate ?? "", instructions: m.instructions ?? "", notes: m.notes ?? "",
          }}
        />
      </div>

      <section aria-labelledby="danger-heading" className="mt-8 max-w-2xl border-t border-line pt-6">
        <h2 id="danger-heading" className="text-sm font-medium text-ink">Delete this medicine</h2>
        <p className="mb-3 mt-1 text-sm text-muted">Removes the medicine and all of its dose history. This cannot be undone.</p>
        <DeleteMedicineButton id={m.id} name={m.name} />
      </section>
    </>
  );
}
