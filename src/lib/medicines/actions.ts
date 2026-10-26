"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getClock } from "../app-context";
import { requireUser } from "../auth/current-user";
import { addDays, isValidDate, TIME_RE } from "../dates";
import { getRepository } from "../repository";
import type { DoseStatus, Medicine } from "../types";
import { dosesForDate } from "../schedule";
import { describeChanges } from "../prescribing/rules";
import {
  readMedicineForm,
  validateMedicine,
  type MedicineField,
  type MedicineFormValues,
} from "./validation";

export interface MedicineFormState {
  error?: string;
  fieldErrors?: Partial<Record<MedicineField, string>>;
  values?: MedicineFormValues;
}

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

const GENERIC_ERROR = "Something went wrong on our side. Please try again.";

function revalidateApp() {
  revalidatePath("/dashboard");
  revalidatePath("/medicines");
  revalidatePath("/history");
}

export async function createMedicineAction(
  _prev: MedicineFormState,
  formData: FormData,
): Promise<MedicineFormState> {
  const user = await requireUser();
  const values = readMedicineForm(formData);
  const result = validateMedicine(values);
  if (!result.ok) return { fieldErrors: result.fieldErrors, values };

  try {
    const { today } = await getClock();
    await getRepository().createMedicine(user.id, { ...result.value, trackFrom: today });
  } catch (err) {
    console.error("[medicines] create failed:", err);
    return { error: GENERIC_ERROR, values };
  }
  revalidateApp();
  redirect("/medicines?notice=added");
}

export async function updateMedicineAction(
  _prev: MedicineFormState,
  formData: FormData,
): Promise<MedicineFormState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const values = readMedicineForm(formData);
  const result = validateMedicine(values);
  if (!result.ok) return { fieldErrors: result.fieldErrors, values };

  try {
    const repo = getRepository();
    const existing = await repo.getMedicine(user.id, id);
    if (!existing) return { error: "That medicine no longer exists.", values };
    const { today } = await getClock();
    const scheduleChanged =
      existing.times.join() !== result.value.times.join() ||
      existing.startDate !== result.value.startDate ||
      (existing.endDate ?? "") !== (result.value.endDate ?? "");
    const updated = await repo.updateMedicine(user.id, id, {
      ...result.value,
      trackFrom: scheduleChanged ? today : existing.trackFrom,
    });
    if (!updated) return { error: "That medicine no longer exists.", values };
    // A prescribed medicine edited by the patient is no longer "as prescribed": the update above
    // dropped the prescriber, and the care team can see that in the activity log.
    if (existing.source === "professional") {
      await repo.appendAudit({
        patientId: user.id,
        actorId: user.id,
        actorName: user.name,
        action: "prescribed_medicine_edited_by_patient",
        detail: `${user.name} edited ${existing.name}, prescribed by ${existing.prescribedBy?.name ?? "a professional"}: ${describeChanges(existing, result.value).join("; ") || "no field changes"}. It is now shown as patient-entered.`.slice(0, 500),
      });
    }
  } catch (err) {
    console.error("[medicines] update failed:", err);
    return { error: GENERIC_ERROR, values };
  }
  revalidateApp();
  redirect(`/medicines/${id}?notice=updated`);
}

export async function deleteMedicineAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  let notice = "deleted";
  try {
    const repo = getRepository();
    const existing = await repo.getMedicine(user.id, id);
    const deleted = await repo.deleteMedicine(user.id, id);
    if (!deleted) notice = "missing";
    else if (existing?.source === "professional") {
      await repo.appendAudit({
        patientId: user.id,
        actorId: user.id,
        actorName: user.name,
        action: "prescribed_medicine_edited_by_patient",
        detail: `${user.name} deleted ${existing.name}, prescribed by ${existing.prescribedBy?.name ?? "a professional"}.`.slice(0, 500),
      });
    }
  } catch (err) {
    console.error("[medicines] delete failed:", err);
    notice = "error";
  }
  revalidateApp();
  redirect(`/medicines?notice=${notice}`);
}

/** How far back a dose may be recorded. */
const BACKFILL_DAYS = 30;

export interface DoseInput {
  medicineId: string;
  date: string;
  time: string;
}

/**
 * Checks, against the user's own medicines, that this dose is really scheduled and may be
 * recorded now. The client is never trusted: ids, dates and times are all re-validated.
 */
async function authorizeDose(
  userId: string,
  input: DoseInput,
): Promise<{ ok: true; medicine: Medicine } | { ok: false; error: string }> {
  const { medicineId, date, time } = input;
  if (!medicineId || !isValidDate(date) || !TIME_RE.test(time)) {
    return { ok: false, error: "That dose is not valid." };
  }
  const { today, nowTime } = await getClock();
  if (date > today) return { ok: false, error: "You can't record a dose for a future day." };
  if (date < addDays(today, -BACKFILL_DAYS)) {
    return { ok: false, error: `Doses older than ${BACKFILL_DAYS} days can't be changed.` };
  }
  const medicine = await getRepository().getMedicine(userId, medicineId);
  if (!medicine) return { ok: false, error: "That medicine no longer exists." };
  const scheduled = dosesForDate([medicine], [], date, today, nowTime).some((d) => d.time === time);
  if (!scheduled) {
    return { ok: false, error: "That dose is not on this medicine's schedule." };
  }
  return { ok: true, medicine };
}

export async function recordDoseAction(
  input: DoseInput & { status: DoseStatus },
): Promise<ActionResult> {
  const user = await requireUser();
  if (input.status !== "taken" && input.status !== "skipped") {
    return { ok: false, error: "That status is not valid." };
  }
  try {
    const auth = await authorizeDose(user.id, input);
    if (!auth.ok) return auth;
    const log = await getRepository().recordDose(user.id, {
      medicineId: input.medicineId,
      date: input.date,
      time: input.time,
      status: input.status,
    });
    if (!log) return { ok: false, error: "That medicine no longer exists." };
  } catch (err) {
    console.error("[doses] record failed:", err);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateApp();
  return { ok: true, message: input.status === "taken" ? "Marked as taken." : "Marked as skipped." };
}

export async function undoDoseAction(input: DoseInput): Promise<ActionResult> {
  const user = await requireUser();
  try {
    const auth = await authorizeDose(user.id, input);
    if (!auth.ok) return auth;
    await getRepository().clearDose(user.id, input);
  } catch (err) {
    console.error("[doses] undo failed:", err);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateApp();
  return { ok: true, message: "Dose reset." };
}
