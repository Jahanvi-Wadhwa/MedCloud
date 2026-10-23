// Pure validation for the medicine form. No server-only imports, so it is unit-testable.
import { isValidDate, TIME_RE } from "../dates";
import type { Frequency, MedicineInput } from "../types";

export const FREQUENCIES: { value: Frequency; label: string; times: number | null }[] = [
  { value: "daily", label: "Once a day", times: 1 },
  { value: "twice_daily", label: "Twice a day", times: 2 },
  { value: "three_times_daily", label: "Three times a day", times: 3 },
  { value: "custom", label: "Custom times", times: null },
];

export const MAX_CUSTOM_TIMES = 8;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/; // allows \t \n \r in long text

export const LIMITS = { name: 80, dosage: 60, instructions: 300, notes: 1000 } as const;

export type MedicineField =
  | "name"
  | "dosage"
  | "frequency"
  | "times"
  | "startDate"
  | "endDate"
  | "instructions"
  | "notes";

export interface MedicineFormValues {
  name: string;
  dosage: string;
  frequency: string;
  times: string[];
  startDate: string;
  endDate: string;
  instructions: string;
  notes: string;
}

export type MedicineValidation =
  | { ok: true; value: MedicineInput }
  | { ok: false; fieldErrors: Partial<Record<MedicineField, string>> };

function text(raw: FormDataEntryValue | null | undefined): string {
  return typeof raw === "string" ? raw.trim() : "";
}

export function readMedicineForm(formData: FormData): MedicineFormValues {
  return {
    name: text(formData.get("name")).replace(/\s+/g, " "),
    dosage: text(formData.get("dosage")).replace(/\s+/g, " "),
    frequency: text(formData.get("frequency")),
    times: formData.getAll("times").map((t) => text(t)),
    startDate: text(formData.get("startDate")),
    endDate: text(formData.get("endDate")),
    instructions: text(formData.get("instructions")),
    notes: text(formData.get("notes")),
  };
}

export function validateMedicine(v: MedicineFormValues): MedicineValidation {
  const errors: Partial<Record<MedicineField, string>> = {};

  if (!v.name) errors.name = "Enter the medicine name.";
  else if (v.name.length > LIMITS.name) errors.name = `Use ${LIMITS.name} characters or fewer.`;
  else if (CONTROL_CHARS.test(v.name)) errors.name = "Remove special control characters.";

  if (!v.dosage) errors.dosage = "Enter the dosage, for example “500 mg” or “1 tablet”.";
  else if (v.dosage.length > LIMITS.dosage) errors.dosage = `Use ${LIMITS.dosage} characters or fewer.`;
  else if (CONTROL_CHARS.test(v.dosage)) errors.dosage = "Remove special control characters.";

  const frequency = FREQUENCIES.find((f) => f.value === v.frequency);
  if (!frequency) errors.frequency = "Choose how often the medicine is taken.";

  const times = [...new Set(v.times)].sort();
  if (v.times.some((t) => !TIME_RE.test(t))) {
    errors.times = "Enter every dose time as a valid time.";
  } else if (v.times.length !== times.length) {
    errors.times = "Each dose time must be different.";
  } else if (frequency?.times != null && times.length !== frequency.times) {
    errors.times = `Choose exactly ${frequency.times} dose ${frequency.times === 1 ? "time" : "times"} for “${frequency.label.toLowerCase()}”.`;
  } else if (frequency && times.length < 1) {
    errors.times = "Add at least one dose time.";
  } else if (times.length > MAX_CUSTOM_TIMES) {
    errors.times = `Use ${MAX_CUSTOM_TIMES} dose times or fewer.`;
  }

  if (!v.startDate) errors.startDate = "Choose a start date.";
  else if (!isValidDate(v.startDate)) errors.startDate = "Enter a valid start date.";

  if (v.endDate) {
    if (!isValidDate(v.endDate)) errors.endDate = "Enter a valid end date.";
    else if (!errors.startDate && v.endDate < v.startDate) {
      errors.endDate = "The end date cannot be before the start date.";
    }
  }

  if (v.instructions.length > LIMITS.instructions) {
    errors.instructions = `Use ${LIMITS.instructions} characters or fewer.`;
  } else if (CONTROL_CHARS.test(v.instructions)) {
    errors.instructions = "Remove special control characters.";
  }
  if (v.notes.length > LIMITS.notes) {
    errors.notes = `Use ${LIMITS.notes} characters or fewer.`;
  } else if (CONTROL_CHARS.test(v.notes)) {
    errors.notes = "Remove special control characters.";
  }

  if (Object.keys(errors).length > 0 || !frequency) return { ok: false, fieldErrors: errors };

  return {
    ok: true,
    value: {
      name: v.name,
      dosage: v.dosage,
      frequency: frequency.value,
      times,
      startDate: v.startDate,
      ...(v.endDate ? { endDate: v.endDate } : {}),
      ...(v.instructions ? { instructions: v.instructions } : {}),
      ...(v.notes ? { notes: v.notes } : {}),
    },
  };
}
