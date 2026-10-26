import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, dateRange, isValidDate, nowInZone } from "../src/lib/dates";
import { adherence, adherenceBreakdown, dosesForDate, historyForDate, medicineStatus, stateOf, summarize, upcomingDoses } from "../src/lib/schedule";
import type { DoseLog, Medicine } from "../src/lib/types";

const med = (over: Partial<Medicine> = {}): Medicine => ({
  id: "m1", userId: "u", name: "Metformin", dosage: "500 mg", frequency: "twice_daily",
  times: ["08:00", "20:00"], startDate: "2026-10-01", trackFrom: "2026-10-01",
  createdAt: "", updatedAt: "", ...over,
});
const log = (date: string, time: string, status: "taken" | "skipped", id = "m1"): DoseLog => ({
  id: `${id}|${date}|${time}`, userId: "u", medicineId: id, date, time, status, recordedAt: "2026-10-22T00:00:00Z",
});

describe("dates", () => {
  it("validates calendar dates", () => {
    assert.ok(isValidDate("2026-02-28"));
    assert.ok(!isValidDate("2026-02-30"));
    assert.ok(!isValidDate("2026-2-3"));
  });
  it("adds days across month and year ends", () => {
    assert.equal(addDays("2026-10-31", 1), "2026-11-01");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
    assert.deepEqual(dateRange("2026-10-30", "2026-11-01"), ["2026-10-30", "2026-10-31", "2026-11-01"]);
  });
  it("resolves the date in the user's time zone, not UTC", () => {
    // 20:00 UTC on 22 Oct is 01:30 on 23 Oct in India.
    const at = new Date("2026-10-22T20:00:00Z");
    assert.deepEqual(nowInZone("Asia/Calcutta", at), { date: "2026-10-23", time: "01:30" });
    assert.deepEqual(nowInZone("UTC", at), { date: "2026-10-22", time: "20:00" });
  });
});

describe("dose state", () => {
  it("is upcoming, due, then overdue through the day", () => {
    assert.equal(stateOf(undefined, "2026-10-22", "08:00", "2026-10-22", "07:59"), "upcoming");
    assert.equal(stateOf(undefined, "2026-10-22", "08:00", "2026-10-22", "08:00"), "due");
    assert.equal(stateOf(undefined, "2026-10-22", "08:00", "2026-10-22", "09:00"), "due");
    assert.equal(stateOf(undefined, "2026-10-22", "08:00", "2026-10-22", "09:01"), "overdue");
  });
  it("is missed on an earlier day and upcoming on a later one", () => {
    assert.equal(stateOf(undefined, "2026-10-21", "08:00", "2026-10-22", "00:01"), "missed");
    assert.equal(stateOf(undefined, "2026-10-23", "08:00", "2026-10-22", "23:59"), "upcoming");
  });
  it("recorded status always wins", () => {
    const l = log("2026-10-21", "08:00", "taken");
    assert.equal(stateOf(l, "2026-10-21", "08:00", "2026-10-22", "10:00"), "taken");
  });
});

describe("scheduling", () => {
  it("schedules every time on active days only", () => {
    const m = med({ startDate: "2026-10-10", endDate: "2026-10-12" });
    const at = (d: string) => dosesForDate([m], [], d, "2026-10-22", "12:00").length;
    assert.equal(at("2026-10-09"), 0);
    assert.equal(at("2026-10-10"), 2);
    assert.equal(at("2026-10-12"), 2);
    assert.equal(at("2026-10-13"), 0);
  });
  it("does not invent missed doses before trackFrom (e.g. after back-dating a start date)", () => {
    const m = med({ startDate: "2026-10-01", trackFrom: "2026-10-22" });
    const d = dosesForDate([m], [], "2026-10-15", "2026-10-22", "12:00");
    assert.equal(d.length, 0);
    assert.equal(dosesForDate([m], [], "2026-10-22", "2026-10-22", "12:00").length, 2);
  });
  it("keeps a recorded dose in history even if the schedule was edited afterwards", () => {
    const m = med({ times: ["09:00"] });
    const l = log("2026-10-20", "08:00", "taken");
    assert.equal(dosesForDate([m], [l], "2026-10-20", "2026-10-22", "12:00").length, 1);
    const hist = historyForDate([m], [l], "2026-10-20", "2026-10-22", "12:00");
    assert.deepEqual(hist.map((d) => `${d.time}:${d.state}`), ["08:00:taken", "09:00:missed"]);
  });
  it("sums a day", () => {
    const doses = dosesForDate([med()], [log("2026-10-22", "08:00", "taken")], "2026-10-22", "2026-10-22", "10:00");
    assert.deepEqual(summarize(doses), { total: 2, taken: 1, skipped: 0, pending: 1 });
  });
  it("calculates adherence over due doses only", () => {
    const logs = [log("2026-10-21", "08:00", "taken"), log("2026-10-21", "20:00", "skipped"), log("2026-10-22", "08:00", "taken")];
    const a = adherence([med()], logs, "2026-10-22", "12:00", 2);
    // 21st: 2 counted (1 taken, 1 skipped); 22nd 08:00 taken, 20:00 not yet due.
    assert.deepEqual({ ...a }, { counted: 3, taken: 2, skipped: 1, missed: 0, percent: 67 });
  });
  it("does not count a dose inside its due window as missed, but does once overdue", () => {
    // 08:00 dose: due until 09:00, overdue from 09:01.
    const due = adherence([med({ times: ["08:00"] })], [], "2026-10-22", "08:30", 1);
    assert.deepEqual({ ...due }, { counted: 0, taken: 0, skipped: 0, missed: 0, percent: null });
    const overdue = adherence([med({ times: ["08:00"] })], [], "2026-10-22", "09:30", 1);
    assert.equal(overdue.missed, 1);
  });
  it("breaks adherence down per day and per medicine without mixing missed, skipped and future", () => {
    const m2 = med({ id: "m2", name: "Aspirin", times: ["09:00"] });
    const logs = [log("2026-10-21", "08:00", "taken"), log("2026-10-21", "20:00", "skipped"), log("2026-10-22", "09:00", "taken", "m2")];
    const b = adherenceBreakdown([med(), m2], logs, "2026-10-22", "12:00", 2);
    assert.deepEqual(b.perDay, [
      { date: "2026-10-21", taken: 1, skipped: 1, missed: 1, pending: 0 }, // Aspirin 21st unrecorded -> missed
      { date: "2026-10-22", taken: 1, skipped: 0, missed: 1, pending: 1 }, // Metformin 08:00 overdue; 20:00 pending
    ]);
    assert.deepEqual({ ...b.totals }, { counted: 5, taken: 2, skipped: 1, missed: 2, percent: 40 });
    assert.deepEqual(b.perMedicine.map((x) => [x.name, x.taken, x.skipped, x.missed, x.percent]), [
      ["Aspirin", 1, 0, 1, 50],
      ["Metformin", 1, 1, 1, 33],
    ]);
  });
  it("reports null adherence when nothing has come due", () => {
    assert.equal(adherence([med()], [], "2026-10-01", "00:00", 1).percent, null);
  });
  it("lists upcoming doses across days in order", () => {
    const up = upcomingDoses([med()], [], "2026-10-22", "12:00", 3);
    assert.deepEqual(up.map((d) => `${d.date} ${d.time}`), ["2026-10-22 20:00", "2026-10-23 08:00", "2026-10-23 20:00"]);
  });
  it("classifies medicine status", () => {
    assert.equal(medicineStatus(med({ startDate: "2026-11-01" }), "2026-10-22"), "upcoming");
    assert.equal(medicineStatus(med({ endDate: "2026-10-01" }), "2026-10-22"), "ended");
    assert.equal(medicineStatus(med(), "2026-10-22"), "active");
  });
});
