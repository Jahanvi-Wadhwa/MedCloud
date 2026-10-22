import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DoseLog, Medicine, User } from "../types";
import type { Repository } from "./types";

interface Db {
  users: User[];
  medicines: Medicine[];
  doseLogs: DoseLog[];
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "medcloud.json");

// Serialises all read-modify-write cycles so concurrent requests don't clobber each other.
let queue: Promise<unknown> = Promise.resolve();

function withDb<T>(fn: (db: Db) => T | Promise<T>, write: boolean): Promise<T> {
  const run = queue.then(async () => {
    let db: Db = { users: [], medicines: [], doseLogs: [] };
    try {
      db = JSON.parse(await readFile(DATA_FILE, "utf8")) as Db;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    const result = await fn(db);
    if (write) {
      await mkdir(DATA_DIR, { recursive: true });
      const tmp = `${DATA_FILE}.tmp`;
      await writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
      await rename(tmp, DATA_FILE);
    }
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

const now = () => new Date().toISOString();

export const localJsonRepository: Repository = {
  backend: "local",

  findUserByEmail: (email) =>
    withDb(
      (db) =>
        db.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null,
      false,
    ),

  findUserById: (id) =>
    withDb((db) => db.users.find((u) => u.id === id) ?? null, false),

  createUser: (input) =>
    withDb((db) => {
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
    withDb(
      (db) => db.medicines.find((m) => m.id === id && m.userId === userId) ?? null,
      false,
    ),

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
      const existing = db.medicines.find((m) => m.id === id && m.userId === userId);
      if (!existing) return null;
      Object.assign(existing, input, { updatedAt: now() });
      return existing;
    }, true),

  deleteMedicine: (userId, id) =>
    withDb((db) => {
      const before = db.medicines.length;
      db.medicines = db.medicines.filter((m) => !(m.id === id && m.userId === userId));
      if (db.medicines.length === before) return false;
      db.doseLogs = db.doseLogs.filter(
        (l) => !(l.medicineId === id && l.userId === userId),
      );
      return true;
    }, true),

  listDoseLogs: (userId, from, to) =>
    withDb(
      (db) =>
        db.doseLogs.filter(
          (l) => l.userId === userId && l.date >= from && l.date <= to,
        ),
      false,
    ),

  recordDose: (userId, input) =>
    withDb((db) => {
      const owns = db.medicines.some(
        (m) => m.id === input.medicineId && m.userId === userId,
      );
      if (!owns) return null;
      const existing = db.doseLogs.find(
        (l) =>
          l.userId === userId &&
          l.medicineId === input.medicineId &&
          l.date === input.date &&
          l.time === input.time,
      );
      if (existing) {
        existing.status = input.status;
        existing.recordedAt = now();
        return existing;
      }
      const log: DoseLog = { ...input, id: randomUUID(), userId, recordedAt: now() };
      db.doseLogs.push(log);
      return log;
    }, true),
};
