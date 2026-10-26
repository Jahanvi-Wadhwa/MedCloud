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
  /** Doses that are resolved or overdue: taken + skipped + missed. Pending (upcoming / due) doses are not counted. */
  counted: number;
  taken: number;
  skipped: number;
  /** Unrecorded doses whose due window has passed (earlier days, or today and overdue). */
  missed: number;
  /** Whole percent of counted doses that were taken (skipped counts as not taken), or null when nothing was counted. */
  percent: number | null;
}

/** Adherence over the `days` days ending on `today` (inclusive). */
export function adherence(
  medicines: Medicine[],
  logs: DoseLog[],
  today: string,
  nowTime: string,
  days: number,
): Adherence {
  return adherenceBreakdown(medicines, logs, today, nowTime, days).totals;
}

export interface DayBreakdown {
  date: string;
  taken: number;
  skipped: number;
  missed: number;
  /** Not yet resolved: upcoming, or due and still inside the due window. */
  pending: number;
}

export interface MedicineBreakdown {
  medicineId: string;
  name: string;
  taken: number;
  skipped: number;
  missed: number;
  percent: number | null;
}

export interface Breakdown {
  totals: Adherence;
  /** Oldest first. */
  perDay: DayBreakdown[];
  perMedicine: MedicineBreakdown[];
}

/**
 * One consistent accounting of every scheduled dose in the period:
 *  taken / skipped: what the user recorded.
 *  missed:  nothing recorded and the due window has passed ("missed" or "overdue").
 *  pending: not recorded yet but not missed either ("upcoming", or "due" within the window).
 * A future dose is never missed and a skipped dose is never reported as missed.
 */
export function adherenceBreakdown(
  medicines: Medicine[],
  logs: DoseLog[],
  today: string,
  nowTime: string,
  days: number,
): Breakdown {
  const totals: Adherence = { counted: 0, taken: 0, skipped: 0, missed: 0, percent: null };
  const perDay: DayBreakdown[] = [];
  const per = new Map<string, MedicineBreakdown>();
  for (const date of dateRange(addDays(today, -(days - 1)), today)) {
    const day: DayBreakdown = { date, taken: 0, skipped: 0, missed: 0, pending: 0 };
    for (const d of historyForDate(medicines, logs, date, today, nowTime)) {
      const m =
        per.get(d.medicineId) ?? { medicineId: d.medicineId, name: d.name, taken: 0, skipped: 0, missed: 0, percent: null };
      per.set(d.medicineId, m);
      if (d.state === "taken") {
        day.taken++;
        m.taken++;
      } else if (d.state === "skipped") {
        day.skipped++;
        m.skipped++;
      } else if (d.state === "missed" || d.state === "overdue") {
        day.missed++;
        m.missed++;
      } else {
        day.pending++;
      }
    }
    totals.taken += day.taken;
    totals.skipped += day.skipped;
    totals.missed += day.missed;
    perDay.push(day);
  }
  totals.counted = totals.taken + totals.skipped + totals.missed;
  if (totals.counted > 0) totals.percent = Math.round((totals.taken / totals.counted) * 100);
  const perMedicine = [...per.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const m of perMedicine) {
    const c = m.taken + m.skipped + m.missed;
    m.percent = c > 0 ? Math.round((m.taken / c) * 100) : null;
  }
  return { totals, perDay, perMedicine };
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
