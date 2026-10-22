import type { Metadata } from "next";
import { MedicineForm } from "../../../../components/medicines/MedicineForm";
import { PageHeading } from "../../../../components/ui";
import { getClock } from "../../../../lib/app-context";
import { requireUser } from "../../../../lib/auth/current-user";
import { createMedicineAction } from "../../../../lib/medicines/actions";

export const instant = false;
export const metadata: Metadata = { title: "Add medicine — MedCloud", robots: { index: false } };

export default async function NewMedicinePage() {
  await requireUser();
  const { today } = await getClock();
  return (
    <>
      <PageHeading title="Add medicine" subtitle="Doses are scheduled from the start date you choose." />
      <div className="max-w-2xl rounded-lg border border-line bg-surface p-5 sm:p-6">
        <MedicineForm
          action={createMedicineAction}
          cancelHref="/medicines"
          submitLabel="Add medicine"
          initial={{ name: "", dosage: "", frequency: "daily", times: ["08:00"], startDate: today, endDate: "", instructions: "", notes: "" }}
        />
      </div>
    </>
  );
}
