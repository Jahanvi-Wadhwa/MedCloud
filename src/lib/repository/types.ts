import type {
  AuditEvent,
  DoseKey,
  Invitation,
  InvitationStatus,
  NotificationRecord,
  ProfessionalCode,
  Share,
  ShareKind,
  StoredDocument,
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

  // --- Profile, reminders ------------------------------------------------------------------

  /** Updates only the listed profile fields. Keeps the reminder registry in sync. Null if no such user. */
  updateUser(
    userId: string,
    patch: Partial<Pick<User, "timeZone" | "professional" | "reminders" | "emailVerifiedAt">>,
  ): Promise<User | null>;
  /** Users who have reminder settings (own reminders and/or caregiver alerts). The reminder worker's work list. */
  listReminderUserIds(): Promise<string[]>;

  // --- Invitations and shares ----------------------------------------------------------------

  createInvitation(invitation: Invitation): Promise<Invitation>;
  getInvitationByTokenHash(tokenHash: string): Promise<Invitation | null>;
  listInvitations(patientId: string): Promise<Invitation[]>;
  /**
   * Atomically moves a pending invitation to `status`. Returns null if it does not exist for this
   * patient or is no longer pending, so two people cannot both accept the same invitation.
   */
  resolveInvitation(
    patientId: string,
    id: string,
    status: Exclude<InvitationStatus, "pending">,
    resolvedAt: string,
  ): Promise<Invitation | null>;

  /** Creates or re-activates the share for this patient, grantee and kind. */
  upsertShare(share: Share): Promise<Share>;
  getShare(patientId: string, granteeId: string, kind: ShareKind): Promise<Share | null>;
  listSharesByPatient(patientId: string): Promise<Share[]>;
  listSharesByGrantee(granteeId: string): Promise<Share[]>;
  revokeShare(patientId: string, granteeId: string, kind: ShareKind, at: string): Promise<Share | null>;
  setShareAlert(patientId: string, granteeId: string, kind: ShareKind, alertOnMissed: boolean): Promise<Share | null>;

  // --- Audit and professional activation --------------------------------------------------------

  appendAudit(event: Omit<AuditEvent, "id" | "at">): Promise<AuditEvent>;
  /** Newest first. */
  listAudit(patientId: string, limit: number): Promise<AuditEvent[]>;

  createProfessionalCode(code: ProfessionalCode): Promise<ProfessionalCode>;
  /**
   * Atomically marks a pending, unexpired code as used, but only if it was issued to `email`.
   * Null otherwise (unknown, used, revoked, expired, or issued to someone else), leaving it unspent.
   */
  consumeProfessionalCode(
    tokenHash: string,
    userId: string,
    email: string,
    now: string,
  ): Promise<ProfessionalCode | null>;

  // --- Documents ------------------------------------------------------------------------------

  createDocument(doc: StoredDocument): Promise<StoredDocument>;
  listDocuments(ownerId: string): Promise<StoredDocument[]>;
  getDocument(ownerId: string, id: string): Promise<StoredDocument | null>;
  setDocumentShared(ownerId: string, id: string, shared: boolean): Promise<StoredDocument | null>;
  /** Returns the removed metadata so the caller can delete the stored object. */
  deleteDocument(ownerId: string, id: string): Promise<StoredDocument | null>;

  // --- Notification log -----------------------------------------------------------------------

  /**
   * Reserves the right to send one notification. Returns the record if this caller should send it:
   * no record exists yet, or a previous attempt failed (or stalled in "pending" for 15+ minutes)
   * and fewer than `maxAttempts` have been made. Returns null if it was already sent, is in
   * progress, or has run out of attempts. Safe under concurrent callers.
   */
  claimNotification(
    record: Omit<NotificationRecord, "status" | "attempts" | "updatedAt" | "lastErrorCode">,
    now: string,
    maxAttempts: number,
  ): Promise<NotificationRecord | null>;
  finishNotification(
    recipientId: string,
    date: string,
    key: string,
    status: "sent" | "failed",
    now: string,
    errorCode?: string,
  ): Promise<void>;
  /** All notification records for one recipient on one local date, for daily caps and delivery status. */
  listNotifications(recipientId: string, date: string): Promise<NotificationRecord[]>;
}
