import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Access } from "../src/lib/access-core";
import { auditDetail, describeChanges, mayPrescribe } from "../src/lib/prescribing/rules";
import type { Medicine, Share } from "../src/lib/types";

const share = (permission: Share["permission"], kind: Share["kind"]): Share => ({
  id: "s", patientId: "p", granteeId: "g", kind, permission, alertOnMissed: false, status: "active", createdAt: "",
});
const med: Medicine = {
  id: "m", userId: "p", name: "Metformin", dosage: "500 mg", frequency: "twice_daily", times: ["08:00", "20:00"],
  startDate: "2026-10-01", trackFrom: "2026-10-01", instructions: "with food", notes: "private note", createdAt: "", updatedAt: "",
};
const input = (over: Record<string, unknown> = {}) => {
  const { id: _i, userId: _u, createdAt: _c, updatedAt: _a, trackFrom: _t, ...rest } = med;
  void _i; void _u; void _c; void _a; void _t;
  return { ...rest, ...over } as Parameters<typeof describeChanges>[1];
};

describe("who may prescribe", () => {
  it("allows only an active professional share with the prescribe permission", () => {
    const cases: [string, Access | null, boolean][] = [
      ["no access", null, false],
      ["the patient themselves", { kind: "self" }, false],
      ["a caregiver", { kind: "caregiver", share: share("read", "caregiver"), canPrescribe: false }, false],
      ["a view-only professional", { kind: "professional", share: share("read", "professional"), canPrescribe: false }, false],
      ["a prescribing professional", { kind: "professional", share: share("prescribe", "professional"), canPrescribe: true }, true],
    ];
    for (const [label, access, expected] of cases) assert.equal(mayPrescribe(access), expected, label);
  });
});

describe("prescription audit text", () => {
  it("lists exactly what changed, before and after", () => {
    const changes = describeChanges(med, input({ dosage: "850 mg", times: ["09:00", "21:00"] }));
    assert.deepEqual(changes, ["dosage 500 mg → 850 mg", "dose times 8:00 am, 8:00 pm → 9:00 am, 9:00 pm"]);
  });
  it("reports nothing when nothing changed", () => {
    assert.deepEqual(describeChanges(med, input()), []);
    assert.match(auditDetail("updated", "Metformin", []), /no field changes/);
  });
  it("says free text changed without copying it into the log", () => {
    const changes = describeChanges(med, input({ notes: "secret clinical details", instructions: "new" }));
    assert.deepEqual(changes, ["instructions changed", "notes changed"]);
    assert.ok(!JSON.stringify(changes).includes("secret"));
  });
  it("shows a cleared end date as 'none'", () => {
    assert.deepEqual(describeChanges({ ...med, endDate: "2026-12-01" }, input()), ["end date 2026-12-01 → none"]);
  });
  it("keeps entries short", () => {
    assert.ok(auditDetail("updated", "x", Array(200).fill("dosage a → b")).length <= 500);
  });
});
