"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAccess } from "../access";
import { requireUser } from "../auth/current-user";
import { isValidTimeZone, nowInZone } from "../dates";
import { allow } from "../limiter";
import { readMedicineForm, validateMedicine } from "../medicines/validation";
import type { MedicineFormState } from "../medicines/actions";
import { getRepository } from "../repository";
import { auditDetail, describeChanges, mayPrescribe } from "./rules";

const GENERIC = "Something went wrong on our side. Please try again.";
const DENIED = "You don’t have permission to change this patient’s medicines.";

/**
 * Creates (no `id`) or updates (with `id`) a medicine on a patient's plan as a healthcare
 * professional. Every call re-derives the professional's access from the stored share record:
 * the patient id in the form is only a claim until `getAccess` confirms it.
 */
export async function prescribeAction(_prev: MedicineFormState, formData: FormData): Promise<MedicineFormState> {
  const user = await requireUser();
  const patientId = String(formData.get("patientId") ?? "");
  const id = String(formData.get("id") ?? "");
  const values = readMedicineForm(formData);

  const access = await getAccess(user, patientId);
  if (!mayPrescribe(access) || !user.professional) return { error: DENIED, values };
  if (!allow(`prescribe:${user.id}`, 60, 60 * 60 * 1000)) {
    return { error: "You’ve made a lot of changes. Please wait a little and try again.", values };
  }

  const result = validateMedicine(values);
  if (!result.ok) return { fieldErrors: result.fieldErrors, values };

  try {
    const repo = getRepository();
    const patient = await repo.findUserById(patientId);
    if (!patient) return { error: DENIED, values };
    const zone = isValidTimeZone(patient.timeZone) ? patient.timeZone : "UTC";
    const today = nowInZone(zone).date;
    const prescriber = { userId: user.id, name: user.name, role: user.professional.role };

    if (!id) {
      const created = await repo.createMedicine(patientId, {
        ...result.value,
        trackFrom: today,
        source: "professional",
        prescribedBy: prescriber,
      });
      await repo.appendAudit({
        patientId,
        actorId: user.id,
        actorName: user.name,
        action: "prescription_created",
        detail: auditDetail("created", created.name, []),
      });
    } else {
      // Looked up under the PATIENT's id from the verified share, so a medicine id belonging to anyone else is not found.
      const existing = await repo.getMedicine(patientId, id);
      if (!existing) return { error: "That medicine no longer exists.", values };
      const changes = describeChanges(existing, result.value);
      const scheduleChanged =
        existing.times.join() !== result.value.times.join() ||
        existing.startDate !== result.value.startDate ||
        (existing.endDate ?? "") !== (result.value.endDate ?? "");
      const updated = await repo.updateMedicine(patientId, id, {
        ...result.value,
        trackFrom: scheduleChanged ? today : existing.trackFrom,
        source: "professional",
        prescribedBy: prescriber,
      });
      if (!updated) return { error: "That medicine no longer exists.", values };
      await repo.appendAudit({
        patientId,
        actorId: user.id,
        actorName: user.name,
        action: "prescription_updated",
        detail: auditDetail("updated", result.value.name, changes),
      });
    }
  } catch (err) {
    console.error("[prescribing] failed:", err);
    return { error: GENERIC, values };
  }
  revalidatePath(`/shared/${patientId}`);
  revalidatePath("/medicines");
  revalidatePath("/dashboard");
  redirect(`/shared/${patientId}?notice=${id ? "prescription_updated" : "prescription_created"}`);
}
