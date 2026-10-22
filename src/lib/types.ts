export type DoseStatus = "taken" | "skipped" | "missed";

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
  /** Scheduled times of day, 24h "HH:mm". */
  times: string[];
  /** Calendar dates as "YYYY-MM-DD". */
  startDate: string;
  endDate?: string;
  instructions?: string;
  createdAt: string;
  updatedAt: string;
}

export type NewMedicine = Omit<Medicine, "id" | "userId" | "createdAt" | "updatedAt">;

export interface DoseLog {
  id: string;
  userId: string;
  medicineId: string;
  date: string;
  time: string;
  status: DoseStatus;
  recordedAt: string;
}

export type NewUser = Omit<User, "id" | "createdAt">;
