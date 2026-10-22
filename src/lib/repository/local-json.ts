import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DoseLog, Medicine, User } from "../types";
import { DuplicateEmailError } from "./errors";
import type { Repository } from "./types";

interface Db {
  users: User[];
  medicines: Medicine[];
  doseLogs: DoseLog[];
}

const emptyDb = (): Db => ({ users: [], medicines: [], doseLogs: [] });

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
  };
}

export const localJsonRepository: Repository = createLocalJsonRepository();
