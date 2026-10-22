import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateMedicine, type MedicineFormValues } from "../src/lib/medicines/validation";
import { validateEmail, validateNewPassword } from "../src/lib/auth/validation";

const ok: MedicineFormValues = {
  name: "Metformin", dosage: "500 mg", frequency: "twice_daily", times: ["20:00", "08:00"],
  startDate: "2026-10-22", endDate: "", instructions: "", notes: "",
};

describe("medicine validation", () => {
  it("accepts a valid medicine and sorts times", () => {
    const r = validateMedicine(ok);
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual(r.value.times, ["08:00", "20:00"]);
  });
  it("requires name, dosage and dates", () => {
    const r = validateMedicine({ ...ok, name: "", dosage: "", startDate: "" });
    assert.ok(!r.ok);
    if (!r.ok) assert.deepEqual(Object.keys(r.fieldErrors).sort(), ["dosage", "name", "startDate"]);
  });
  it("enforces the dose count for fixed frequencies", () => {
    const r = validateMedicine({ ...ok, frequency: "three_times_daily" });
    assert.ok(!r.ok && r.fieldErrors.times);
  });
  it("rejects duplicate and malformed times", () => {
    assert.ok(!validateMedicine({ ...ok, times: ["08:00", "08:00"] }).ok);
    assert.ok(!validateMedicine({ ...ok, times: ["8am", "20:00"] }).ok);
    assert.ok(!validateMedicine({ ...ok, times: ["24:00", "20:00"] }).ok);
  });
  it("rejects an end date before the start date and impossible dates", () => {
    assert.ok(!validateMedicine({ ...ok, endDate: "2026-10-01" }).ok);
    assert.ok(!validateMedicine({ ...ok, startDate: "2026-02-30" }).ok);
  });
  it("allows custom times and caps their number", () => {
    assert.ok(validateMedicine({ ...ok, frequency: "custom", times: ["06:00", "10:00", "14:00", "18:00"] }).ok);
    const nine = Array.from({ length: 9 }, (_, i) => `0${i}:00`);
    assert.ok(!validateMedicine({ ...ok, frequency: "custom", times: nine }).ok);
  });
  it("rejects over-long text", () => {
    assert.ok(!validateMedicine({ ...ok, name: "x".repeat(81) }).ok);
    assert.ok(!validateMedicine({ ...ok, notes: "x".repeat(1001) }).ok);
  });
});

describe("auth validation", () => {
  it("validates email and password", () => {
    assert.equal(validateEmail("a@b.co"), null);
    assert.ok(validateEmail("nope"));
    assert.ok(validateNewPassword("short"));
    assert.equal(validateNewPassword("a-long-enough-password-1"), null);
  });
});
