// Pure rules for professional prescribing. No I/O, so the authorization and audit wording is testable.
import { formatTime } from "../dates";
import type { Access } from "../access-core";
import type { Medicine, MedicineInput } from "../types";

/** Only an active professional share with the "prescribe" permission may change a patient's plan. */
export function mayPrescribe(access: Access | null): access is Extract<Access, { kind: "professional" }> & { canPrescribe: true } {
  return access?.kind === "professional" && access.canPrescribe === true;
}

const FIELDS: { key: keyof MedicineInput; label: string; show: boolean }[] = [
  { key: "name", label: "name", show: true },
  { key: "dosage", label: "dosage", show: true },
  { key: "frequency", label: "frequency", show: true },
  { key: "times", label: "dose times", show: true },
  { key: "startDate", label: "start date", show: true },
  { key: "endDate", label: "end date", show: true },
  // Free text can be long and private; the audit says it changed, not what it said.
  { key: "instructions", label: "instructions", show: false },
  { key: "notes", label: "notes", show: false },
];

function render(key: keyof MedicineInput, value: unknown): string {
  if (value === undefined || value === "") return "none";
  if (key === "times") return (value as string[]).map(formatTime).join(", ");
  return String(value);
}

/** Human-readable list of what differs, e.g. ["dosage 500 mg → 850 mg", "notes changed"]. */
export function describeChanges(before: Medicine, after: MedicineInput): string[] {
  const out: string[] = [];
  for (const f of FIELDS) {
    const a = before[f.key as keyof Medicine];
    const b = after[f.key];
    const same = Array.isArray(a) && Array.isArray(b) ? a.join() === b.join() : (a ?? "") === (b ?? "");
    if (same) continue;
    out.push(f.show ? `${f.label} ${render(f.key, a)} → ${render(f.key, b)}` : `${f.label} changed`);
  }
  return out;
}

export function auditDetail(action: "created" | "updated", name: string, changes: string[]): string {
  const text = action === "created" ? `Prescribed ${name}.` : `Updated ${name}: ${changes.length ? changes.join("; ") : "no field changes"}.`;
  return text.slice(0, 500);
}
