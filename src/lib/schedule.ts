// Pure scheduling logic: which doses are scheduled on a date, and what state each is in.
import { addDays, dateRange, minutesOf } from "./dates";
import type { DoseLog, Medicine } from "./types";

/** A pending dose is "due" for this long after its time, then "overdue". */
export const DUE_WINDOW_MINUTES = 60;

export type DoseState =
  | "taken"
  | "skipped"
  | "upcoming" // pending, time has not arrived yet
  | "due" // pending, time arrived within the due window
  | "overdue" // pending, today, past the due window
  | "missed"; // pending on an earlier date

export interface ScheduledDose {
  medicineId: string;
  name: string;
  dosage: string;
  instructions?: string;
  date: string;
  time: string;
  state: DoseState;
  recordedAt?: string;
}

export function isActiveOn(medicine: Pick<Medicine, "startDate" | "endDate">, date: string): boolean {
  return medicine.startDate <= date && (!medicine.endDate || date <= medicine.endDate);
}

/** First date on which an unrecorded dose of this medicine counts. */
export function trackedFrom(m: Pick<Medicine, "startDate" | "trackFrom">): string {
  return m.trackFrom && m.trackFrom > m.startDate ? m.trackFrom : m.startDate;
}

export function doseKey(medicineId: string, date: string, time: string): string {
  return `${medicineId}|${date}|${time}`;
}

export function stateOf(
  log: DoseLog | undefined,
  date: string,
  time: string,
  today: string,
  nowTime: string,
): DoseState {
  if (log) return log.status;
  if (date < today) return "missed";
  if (date > today) return "upcoming";
  const diff = minutesOf(nowTime) - minutesOf(time);
  if (diff < 0) return "upcoming";
  return diff <= DUE_WINDOW_MINUTES ? "due" : "overdue";
}

/** Every dose scheduled on `date`, sorted by time then name, with its current state. */
export function dosesForDate(
  medicines: Medicine[],
  logs: DoseLog[],
  date: string,
  today: string,
  nowTime: string,
): ScheduledDose[] {
  const logByKey = new Map(logs.map((l) => [doseKey(l.medicineId, l.date, l.time), l]));
  const doses: ScheduledDose[] = [];
  for (const m of medicines) {
    if (!isActiveOn(m, date)) continue;
    for (const time of m.times) {
      const log = logByKey.get(doseKey(m.id, date, time));
      if (!log && date < trackedFrom(m)) continue;
      doses.push({
        medicineId: m.id,
        name: m.name,
        dosage: m.dosage,
        instructions: m.instructions,
        date,
        time,
        state: stateOf(log, date, time, today, nowTime),
        recordedAt: log?.recordedAt,
      });
    }
  }
  return doses.sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
}

/**
 * Like dosesForDate, plus recorded doses that no longer match the schedule (the times or dates
 * were edited after the dose was recorded), so history never loses what the user recorded.
 */
export function historyForDate(
  medicines: Medicine[],
  logs: DoseLog[],
  date: string,
  today: string,
  nowTime: string,
): ScheduledDose[] {
  const doses = dosesForDate(medicines, logs, date, today, nowTime);
  const shown = new Set(doses.map((d) => doseKey(d.medicineId, d.date, d.time)));
  const byId = new Map(medicines.map((m) => [m.id, m]));
  for (const l of logs) {
    if (l.date !== date || shown.has(doseKey(l.medicineId, l.date, l.time))) continue;
    const m = byId.get(l.medicineId);
    if (!m) continue;
    doses.push({
      medicineId: m.id,
      name: m.name,
      dosage: m.dosage,
      instructions: m.instructions,
      date,
      time: l.time,
      state: l.status,
      recordedAt: l.recordedAt,
    });
  }
  return doses.sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name));
}

export function isPending(state: DoseState): boolean {
  return state === "upcoming" || state === "due" || state === "overdue";
}

export interface DaySummary {
  total: number;
  taken: number;
  skipped: number;
  pending: number;
}

export function summarize(doses: ScheduledDose[]): DaySummary {
  const s: DaySummary = { total: doses.length, taken: 0, skipped: 0, pending: 0 };
  for (const d of doses) {
    if (d.state === "taken") s.taken += 1;
    else if (d.state === "skipped") s.skipped += 1;
    else if (isPending(d.state)) s.pending += 1;
  }
  return s;
}

export interface Adherence {
  /** Doses whose time has already come: taken + skipped + missed + overdue/due. */
  counted: number;
  taken: number;
  skipped: number;
  missed: number;
  /** Whole percent of counted doses that were taken, or null when nothing was counted. */
  percent: number | null;
}

/** Adherence over the `days` days ending on `today` (inclusive), counting only doses whose time has arrived. */
export function adherence(
  medicines: Medicine[],
  logs: DoseLog[],
  today: string,
  nowTime: string,
  days: number,
): Adherence {
  const result: Adherence = { counted: 0, taken: 0, skipped: 0, missed: 0, percent: null };
  for (const date of dateRange(addDays(today, -(days - 1)), today)) {
    for (const d of dosesForDate(medicines, logs, date, today, nowTime)) {
      if (d.state === "upcoming") continue;
      result.counted += 1;
      if (d.state === "taken") result.taken += 1;
      else if (d.state === "skipped") result.skipped += 1;
      else result.missed += 1; // missed, overdue, or due and still unrecorded
    }
  }
  if (result.counted > 0) result.percent = Math.round((result.taken / result.counted) * 100);
  return result;
}

export type MedicineStatus = "active" | "upcoming" | "ended";

export function medicineStatus(
  medicine: Pick<Medicine, "startDate" | "endDate">,
  today: string,
): MedicineStatus {
  if (medicine.startDate > today) return "upcoming";
  if (medicine.endDate && medicine.endDate < today) return "ended";
  return "active";
}

/** The next not-yet-recorded doses at or after now, looking up to `lookaheadDays` days ahead. */
export function upcomingDoses(
  medicines: Medicine[],
  logs: DoseLog[],
  today: string,
  nowTime: string,
  limit: number,
  lookaheadDays = 7,
): ScheduledDose[] {
  const out: ScheduledDose[] = [];
  for (let i = 0; i <= lookaheadDays && out.length < limit; i++) {
    const date = addDays(today, i);
    for (const d of dosesForDate(medicines, logs, date, today, nowTime)) {
      if (d.state === "upcoming") out.push(d);
      if (out.length >= limit) break;
    }
  }
  return out;
}
