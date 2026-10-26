import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AuditEvent,
  DoseLog,
  Invitation,
  Medicine,
  NotificationRecord,
  ProfessionalCode,
  Share,
  StoredDocument,
  User,
} from "../types";
import { decideClaim } from "./notification-claim";
import { DuplicateEmailError } from "./errors";
import type { Repository } from "./types";

interface Db {
  users: User[];
  medicines: Medicine[];
  doseLogs: DoseLog[];
  invitations: Invitation[];
  shares: Share[];
  audit: AuditEvent[];
  professionalCodes: ProfessionalCode[];
  documents: StoredDocument[];
  notifications: NotificationRecord[];
}

const emptyDb = (): Db => ({
  users: [],
  medicines: [],
  doseLogs: [],
  invitations: [],
  shares: [],
  audit: [],
  professionalCodes: [],
  documents: [],
  notifications: [],
});

const now = () => new Date().toISOString();

const sameDose = (
  l: DoseLog,
  userId: string,
  k: { medicineId: string; date: string; time: string },
) => l.userId === userId && l.medicineId === k.medicineId && l.date === k.date && l.time === k.time;

/**
 * File-backed repository for local development: one JSON file, NOT AWS.
 * `dataDir` defaults to MEDCLOUD_DATA_DIR or ./.data. A corrupt file throws
 * instead of being treated as empty, so data is never silently overwritten.
 */
export function createLocalJsonRepository(
  dataDir: string = process.env.MEDCLOUD_DATA_DIR ?? path.join(process.cwd(), ".data"),
): Repository {
  const dataFile = path.join(dataDir, "medcloud.json");

  // Serialises all read-modify-write cycles so concurrent requests don't clobber each other.
  let queue: Promise<unknown> = Promise.resolve();

  function withDb<T>(fn: (db: Db) => T | Promise<T>, write: boolean): Promise<T> {
    const run = queue.then(async () => {
      let db = emptyDb();
      try {
        db = { ...emptyDb(), ...(JSON.parse(await readFile(dataFile, "utf8")) as Partial<Db>) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
      const result = await fn(db);
      if (write) {
        await mkdir(dataDir, { recursive: true });
        const tmp = `${dataFile}.tmp`;
        await writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
        await rename(tmp, dataFile);
      }
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  return {
    backend: "local",
    description: "a local file on this computer (development mode, not AWS)",

    findUserByEmail: (email) =>
      withDb(
        (db) => db.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null,
        false,
      ),

    findUserById: (id) => withDb((db) => db.users.find((u) => u.id === id) ?? null, false),

    createUser: (input) =>
      withDb((db) => {
        if (db.users.some((u) => u.email.toLowerCase() === input.email.toLowerCase())) {
          throw new DuplicateEmailError();
        }
        const user: User = { ...input, id: randomUUID(), createdAt: now() };
        db.users.push(user);
        return user;
      }, true),

    listMedicines: (userId) =>
      withDb(
        (db) =>
          db.medicines
            .filter((m) => m.userId === userId)
            .sort((a, b) => a.name.localeCompare(b.name)),
        false,
      ),

    getMedicine: (userId, id) =>
      withDb((db) => db.medicines.find((m) => m.id === id && m.userId === userId) ?? null, false),

    createMedicine: (userId, input) =>
      withDb((db) => {
        const medicine: Medicine = {
          ...input,
          id: randomUUID(),
          userId,
          createdAt: now(),
          updatedAt: now(),
        };
        db.medicines.push(medicine);
        return medicine;
      }, true),

    updateMedicine: (userId, id, input) =>
      withDb((db) => {
        const index = db.medicines.findIndex((m) => m.id === id && m.userId === userId);
        if (index === -1) return null;
        const existing = db.medicines[index];
        // Replace, don't merge, so clearing an optional field (e.g. end date) really clears it.
        const updated: Medicine = {
          ...input,
          id: existing.id,
          userId: existing.userId,
          createdAt: existing.createdAt,
          updatedAt: now(),
        };
        db.medicines[index] = updated;
        return updated;
      }, true),

    deleteMedicine: (userId, id) =>
      withDb((db) => {
        const before = db.medicines.length;
        db.medicines = db.medicines.filter((m) => !(m.id === id && m.userId === userId));
        if (db.medicines.length === before) return false;
        db.doseLogs = db.doseLogs.filter((l) => !(l.medicineId === id && l.userId === userId));
        return true;
      }, true),

    listDoseLogs: (userId, from, to) =>
      withDb(
        (db) => db.doseLogs.filter((l) => l.userId === userId && l.date >= from && l.date <= to),
        false,
      ),

    recordDose: (userId, input) =>
      withDb((db) => {
        const owns = db.medicines.some((m) => m.id === input.medicineId && m.userId === userId);
        if (!owns) return null;
        const existing = db.doseLogs.find((l) => sameDose(l, userId, input));
        if (existing) {
          existing.status = input.status;
          existing.recordedAt = now();
          return existing;
        }
        const log: DoseLog = { ...input, id: randomUUID(), userId, recordedAt: now() };
        db.doseLogs.push(log);
        return log;
      }, true),

    clearDose: (userId, key) =>
      withDb((db) => {
        const before = db.doseLogs.length;
        db.doseLogs = db.doseLogs.filter((l) => !sameDose(l, userId, key));
        return db.doseLogs.length !== before;
      }, true),

    updateUser: (userId, patch) =>
      withDb((db) => {
        const user = db.users.find((u) => u.id === userId);
        if (!user) return null;
        for (const key of ["timeZone", "professional", "reminders", "emailVerifiedAt"] as const) {
          if (key in patch && patch[key] !== undefined) Object.assign(user, { [key]: patch[key] });
        }
        return user;
      }, true),

    listReminderUserIds: () =>
      withDb((db) => db.users.filter((u) => u.reminders).map((u) => u.id), false),

    createInvitation: (invitation) =>
      withDb((db) => {
        db.invitations.push({ ...invitation });
        return invitation;
      }, true),

    getInvitationByTokenHash: (tokenHash) =>
      withDb((db) => db.invitations.find((i) => i.tokenHash === tokenHash) ?? null, false),

    listInvitations: (patientId) =>
      withDb(
        (db) =>
          db.invitations
            .filter((i) => i.patientId === patientId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        false,
      ),

    resolveInvitation: (patientId, id, status, resolvedAt) =>
      withDb((db) => {
        const inv = db.invitations.find((i) => i.id === id && i.patientId === patientId);
        if (!inv || inv.status !== "pending") return null;
        inv.status = status;
        inv.resolvedAt = resolvedAt;
        return inv;
      }, true),

    upsertShare: (share) =>
      withDb((db) => {
        const i = db.shares.findIndex(
          (s) => s.patientId === share.patientId && s.granteeId === share.granteeId && s.kind === share.kind,
        );
        if (i === -1) db.shares.push({ ...share });
        else db.shares[i] = { ...share };
        return share;
      }, true),

    getShare: (patientId, granteeId, kind) =>
      withDb(
        (db) =>
          db.shares.find((s) => s.patientId === patientId && s.granteeId === granteeId && s.kind === kind) ??
          null,
        false,
      ),

    listSharesByPatient: (patientId) =>
      withDb((db) => db.shares.filter((s) => s.patientId === patientId), false),

    listSharesByGrantee: (granteeId) =>
      withDb((db) => db.shares.filter((s) => s.granteeId === granteeId), false),

    revokeShare: (patientId, granteeId, kind, at) =>
      withDb((db) => {
        const s = db.shares.find(
          (x) => x.patientId === patientId && x.granteeId === granteeId && x.kind === kind && x.status === "active",
        );
        if (!s) return null;
        s.status = "revoked";
        s.revokedAt = at;
        return s;
      }, true),

    setShareAlert: (patientId, granteeId, kind, alertOnMissed) =>
      withDb((db) => {
        const s = db.shares.find(
          (x) => x.patientId === patientId && x.granteeId === granteeId && x.kind === kind && x.status === "active",
        );
        if (!s) return null;
        s.alertOnMissed = alertOnMissed;
        return s;
      }, true),

    appendAudit: (event) =>
      withDb((db) => {
        const full: AuditEvent = { ...event, id: randomUUID(), at: now() };
        db.audit.push(full);
        return full;
      }, true),

    listAudit: (patientId, limit) =>
      withDb(
        (db) =>
          db.audit
            .filter((e) => e.patientId === patientId)
            .sort((a, b) => b.at.localeCompare(a.at))
            .slice(0, limit),
        false,
      ),

    createProfessionalCode: (code) =>
      withDb((db) => {
        db.professionalCodes.push({ ...code });
        return code;
      }, true),

    consumeProfessionalCode: (tokenHash, userId, email, at) =>
      withDb((db) => {
        const c = db.professionalCodes.find((x) => x.tokenHash === tokenHash);
        if (!c || c.status !== "pending" || c.expiresAt <= at || c.email !== email.toLowerCase()) return null;
        c.status = "used";
        c.usedBy = userId;
        return c;
      }, true),

    createDocument: (doc) =>
      withDb((db) => {
        db.documents.push({ ...doc });
        return doc;
      }, true),

    listDocuments: (ownerId) =>
      withDb(
        (db) =>
          db.documents.filter((d) => d.ownerId === ownerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        false,
      ),

    getDocument: (ownerId, id) =>
      withDb((db) => db.documents.find((d) => d.id === id && d.ownerId === ownerId) ?? null, false),

    setDocumentShared: (ownerId, id, shared) =>
      withDb((db) => {
        const d = db.documents.find((x) => x.id === id && x.ownerId === ownerId);
        if (!d) return null;
        d.sharedWithCareTeam = shared;
        return d;
      }, true),

    deleteDocument: (ownerId, id) =>
      withDb((db) => {
        const i = db.documents.findIndex((d) => d.id === id && d.ownerId === ownerId);
        if (i === -1) return null;
        return db.documents.splice(i, 1)[0];
      }, true),

    claimNotification: (record, at, maxAttempts) =>
      withDb((db) => {
        const existing = db.notifications.find(
          (n) => n.recipientId === record.recipientId && n.date === record.date && n.key === record.key,
        );
        const next = decideClaim(existing, record, at, maxAttempts);
        if (!next) return null;
        if (existing) Object.assign(existing, next);
        else db.notifications.push(next);
        return { ...next };
      }, true),

    finishNotification: (recipientId, date, key, status, at, errorCode) =>
      withDb((db) => {
        const n = db.notifications.find((x) => x.recipientId === recipientId && x.date === date && x.key === key);
        if (!n) return;
        n.status = status;
        n.updatedAt = at;
        if (status === "failed") n.lastErrorCode = errorCode ?? "UNKNOWN";
        else delete n.lastErrorCode;
      }, true),

    listNotifications: (recipientId, date) =>
      withDb((db) => db.notifications.filter((n) => n.recipientId === recipientId && n.date === date), false),
  };
}

export const localJsonRepository: Repository = createLocalJsonRepository();
