import type {
  DoseKey,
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
 * The local JSON repository and the DynamoDB repository both implement this.
 */
export interface Repository {
  readonly backend: "local" | "dynamodb";
  /** Human-readable description of where data lives, safe to show in the UI. */
  readonly description: string;

  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  /** Throws DuplicateEmailError if the email (case-insensitive) is already registered. */
  createUser(input: NewUser): Promise<User>;

  listMedicines(userId: string): Promise<Medicine[]>;
  getMedicine(userId: string, id: string): Promise<Medicine | null>;
  createMedicine(userId: string, input: NewMedicine): Promise<Medicine>;
  /** Replaces all editable fields. Returns null if the medicine does not exist for this user. */
  updateMedicine(
    userId: string,
    id: string,
    input: NewMedicine,
  ): Promise<Medicine | null>;
  /** Also removes that medicine's dose logs. Returns false if not found. */
  deleteMedicine(userId: string, id: string): Promise<boolean>;

  /** Inclusive date range, "YYYY-MM-DD". */
  listDoseLogs(userId: string, from: string, to: string): Promise<DoseLog[]>;
  /**
   * One log per medicine + date + time; recording again replaces the status.
   * Returns null if the medicine does not belong to the user.
   */
  recordDose(
    userId: string,
    input: DoseKey & { status: DoseStatus },
  ): Promise<DoseLog | null>;
  /** Removes a recorded dose so it is pending again. Returns false if there was none. */
  clearDose(userId: string, key: DoseKey): Promise<boolean>;
}
