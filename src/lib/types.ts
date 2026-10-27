/** What a user recorded for a dose. "Missed" is never stored: it is derived from a past, unrecorded dose. */
export type RecordedDoseStatus = "taken" | "skipped";
export type DoseStatus = RecordedDoseStatus;

export type Frequency = "daily" | "twice_daily" | "three_times_daily" | "custom";

export type ProfessionalRole = "doctor" | "pharmacist";

export interface ReminderSettings {
  /** Email the patient when a dose is due (only delivered when a real channel is configured). */
  emailEnabled: boolean;
  /** Minutes after a dose time with no record before caregivers who opted in are alerted. */
  missedAfterMinutes: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: string;
  /** IANA zone reported by the browser. The reminder worker uses it; there is no browser there. */
  timeZone?: string;
  /** Set only by redeeming an administrator-issued activation code. Never by self-selection. */
  professional?: { role: ProfessionalRole; activatedAt: string };
  reminders?: ReminderSettings;
  /** Set only after the owner opened a link that was actually emailed to this address. Never set by sign-up. */
  emailVerifiedAt?: string;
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
  /** Who created the entry. Absent means entered by the patient. */
  source?: "patient" | "professional";
  prescribedBy?: { userId: string; name: string; role: ProfessionalRole };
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

// --- Sharing -----------------------------------------------------------------------------

export type ShareKind = "caregiver" | "professional";
/** "read" = view medicines, schedule and adherence. "prescribe" (professionals only) = also edit the plan. */
export type SharePermission = "read" | "prescribe";

export type InvitationStatus = "pending" | "accepted" | "declined" | "revoked";

export interface Invitation {
  id: string;
  patientId: string;
  /** Lower-case address the invitation was issued to. Only an account with this email can accept. */
  inviteeEmail: string;
  kind: ShareKind;
  permission: SharePermission;
  alertOnMissed: boolean;
  /** SHA-256 of the secret token. The token itself is never stored. */
  tokenHash: string;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string;
  /**
   * True when the secret link was delivered ONLY by a real email channel (it was never shown to the
   * inviter). Whoever redeems it while signed in as the invited address therefore controls that mailbox.
   */
  viaEmail?: boolean;
}

export interface Share {
  id: string;
  patientId: string;
  granteeId: string;
  kind: ShareKind;
  permission: SharePermission;
  /** The patient consented to this person being alerted when a dose is missed. */
  alertOnMissed: boolean;
  status: "active" | "revoked";
  createdAt: string;
  revokedAt?: string;
}

export interface AuditEvent {
  id: string;
  patientId: string;
  actorId: string;
  actorName: string;
  action:
    | "invite_sent"
    | "invite_revoked"
    | "access_granted"
    | "access_revoked"
    | "access_left"
    | "alert_consent_changed"
    | "prescription_created"
    | "prescription_updated"
    | "prescribed_medicine_edited_by_patient"
    | "document_shared"
    | "document_unshared"
    | "document_viewed";
  /** Short, human-readable. Never contains tokens, passwords or credentials. */
  detail: string;
  at: string;
}

export interface ProfessionalCode {
  /** SHA-256 of the secret activation code. */
  tokenHash: string;
  email: string;
  role: ProfessionalRole;
  status: "pending" | "used" | "revoked";
  expiresAt: string;
  createdAt: string;
  usedBy?: string;
}

// --- Documents -----------------------------------------------------------------------------

export type DocumentKind = "prescription" | "report" | "other";

export interface StoredDocument {
  id: string;
  ownerId: string;
  title: string;
  kind: DocumentKind;
  /** Sanitised display name only. Never used as a storage path. */
  originalName: string;
  contentType: "application/pdf" | "image/png" | "image/jpeg";
  size: number;
  sha256: string;
  /** Server-generated object key. Never derived from user input. */
  storageKey: string;
  /** Visible to the owner's active caregivers and professionals when true. */
  sharedWithCareTeam: boolean;
  createdAt: string;
}

// --- Notifications -----------------------------------------------------------------------------

export type NotificationKind = "reminder" | "missed_alert";

export interface NotificationRecord {
  /** Deterministic per recipient + dose + kind, so a dose can never notify the same person twice. */
  key: string;
  kind: NotificationKind;
  recipientId: string;
  patientId: string;
  /** Local calendar date of the dose, "YYYY-MM-DD". */
  date: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  /** Short machine code only (e.g. "SES_THROTTLED"). Never provider messages or health details. */
  lastErrorCode?: string;
  updatedAt: string;
}
