/** What a user recorded for a dose. "Missed" is never stored: it is derived from a past, unrecorded dose. */
export type RecordedDoseStatus = "taken" | "skipped";
export type DoseStatus = RecordedDoseStatus;

export type Frequency = "daily" | "twice_daily" | "three_times_daily" | "custom";

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
}

export interface Medicine {
  id: string;
  userId: string;
  name: string;
  dosage: string;
  frequency: Frequency;
  /** Scheduled times of day, 24h "HH:mm", sorted and unique. */
  times: string[];
  /** Calendar dates as "YYYY-MM-DD". */
  startDate: string;
  endDate?: string;
  instructions?: string;
  notes?: string;
  /**
   * First date on which unrecorded doses count as "missed". Set to today when a medicine is
   * created or its schedule changes, so back-dating or editing never invents missed doses.
   */
  trackFrom: string;
  createdAt: string;
  updatedAt: string;
}

export type NewMedicine = Omit<Medicine, "id" | "userId" | "createdAt" | "updatedAt">;
/** What the medicine form produces; the server adds `trackFrom`. */
export type MedicineInput = Omit<NewMedicine, "trackFrom">;

export interface DoseLog {
  id: string;
  userId: string;
  medicineId: string;
  /** Calendar date of the scheduled dose, "YYYY-MM-DD", in the user's time zone. */
  date: string;
  /** Scheduled time of the dose, "HH:mm". */
  time: string;
  status: DoseStatus;
  /** ISO timestamp of when the user recorded the status. */
  recordedAt: string;
}

export interface DoseKey {
  medicineId: string;
  date: string;
  time: string;
}

export type NewUser = Omit<User, "id" | "createdAt">;
