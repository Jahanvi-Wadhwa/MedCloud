import type {
  DoseLog,
  DoseStatus,
  Medicine,
  NewMedicine,
  NewUser,
  User,
} from "../types";

/**
 * Data-access contract. Every method that touches user data takes a userId,
 * so ownership is enforced in the data layer and not only in the UI.
 * The local JSON repository and a future DynamoDB repository both implement this.
 */
export interface Repository {
  readonly backend: "local" | "dynamodb";

  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  createUser(input: NewUser): Promise<User>;

  listMedicines(userId: string): Promise<Medicine[]>;
  getMedicine(userId: string, id: string): Promise<Medicine | null>;
  createMedicine(userId: string, input: NewMedicine): Promise<Medicine>;
  updateMedicine(
    userId: string,
    id: string,
    input: NewMedicine,
  ): Promise<Medicine | null>;
  /** Also removes that medicine's dose logs. Returns false if not found. */
  deleteMedicine(userId: string, id: string): Promise<boolean>;

  /** Inclusive date range, "YYYY-MM-DD". */
  listDoseLogs(userId: string, from: string, to: string): Promise<DoseLog[]>;
  /** One log per medicine + date + time; recording again replaces the status. */
  recordDose(
    userId: string,
    input: {
      medicineId: string;
      date: string;
      time: string;
      status: DoseStatus;
    },
  ): Promise<DoseLog | null>;
}
