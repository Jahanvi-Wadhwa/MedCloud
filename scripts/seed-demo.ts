// Creates ready-made demo accounts and data so the whole demonstration works in one command.
//   npm run demo:seed
// Local development only: it refuses to touch real AWS (a real DynamoDB table or S3 bucket).
// Safe to run twice: if the demo patient already exists it changes nothing.
import { createHash, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { addDays, nowInZone } from "../src/lib/dates";
import { getObjectStore } from "../src/lib/documents";
import { buildStorageKey } from "../src/lib/documents/validation";
import { auditDetail } from "../src/lib/prescribing/rules";
import { getRepository } from "../src/lib/repository";
import { hashToken, newSecretToken } from "../src/lib/tokens";
import type { Medicine, NewMedicine } from "../src/lib/types";

export const DEMO_PASSWORD = "Demo-pass-123";
const ZONE = "Asia/Calcutta";

const PEOPLE = {
  patient: { name: "Asha Verma", email: "asha.demo@example.com" },
  caregiver: { name: "Ravi Verma", email: "ravi.demo@example.com" },
  doctor: { name: "Meera Mehta", email: "dr.mehta.demo@example.com" },
};

function refuseRealAws(): void {
  const problems: string[] = [];
  if ((process.env.DATA_BACKEND ?? "local") === "dynamodb" && !process.env.DYNAMODB_ENDPOINT) {
    problems.push("DATA_BACKEND=dynamodb without DYNAMODB_ENDPOINT would write to a real DynamoDB table.");
  }
  if ((process.env.DOCUMENT_STORE ?? "local") === "s3" && !process.env.S3_ENDPOINT) {
    problems.push("DOCUMENT_STORE=s3 without S3_ENDPOINT would write to a real S3 bucket.");
  }
  if (problems.length) {
    console.error(`Refusing to seed demo data:\n- ${problems.join("\n- ")}\nUnset those variables to use the local development storage.`);
    process.exit(1);
  }
}

/** A tiny but valid one-page PDF, so the demo document opens in any viewer. */
function demoPdf(lines: string[]): Uint8Array {
  const text = lines.map((l, i) => `BT /F1 14 Tf 72 ${760 - i * 22} Td (${l.replace(/[()\\]/g, "")}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

async function main() {
  refuseRealAws();
  const repo = getRepository();
  const now = new Date();

  if (await repo.findUserByEmail(PEOPLE.patient.email)) {
    console.log("Demo data already exists, nothing changed.");
    printGuide(now);
    return;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const verifiedAt = now.toISOString();
  const patient = await repo.createUser({ ...PEOPLE.patient, passwordHash, timeZone: ZONE });
  const caregiver = await repo.createUser({ ...PEOPLE.caregiver, passwordHash, timeZone: ZONE });
  const doctor = await repo.createUser({
    ...PEOPLE.doctor,
    passwordHash,
    timeZone: ZONE,
    professional: { role: "doctor", activatedAt: verifiedAt },
  });

  // --- Patient's own medicines, started two weeks ago so History has something to show. ---
  const today = nowInZone(ZONE, now).date;
  const start = addDays(today, -14);
  const base = { startDate: start, trackFrom: start, endDate: undefined } as const;
  const own = async (m: Omit<NewMedicine, "trackFrom" | "startDate">): Promise<Medicine> =>
    repo.createMedicine(patient.id, { ...m, ...base });
  const metformin = await own({ name: "Metformin", dosage: "500 mg", frequency: "twice_daily", times: ["08:00", "20:00"], instructions: "Take with food." });
  const amlodipine = await own({ name: "Amlodipine", dosage: "5 mg", frequency: "daily", times: ["09:00"] });
  const vitamin = await own({ name: "Vitamin D3", dosage: "1 capsule", frequency: "daily", times: ["13:00"], notes: "Sample entry for the demo." });

  // --- Prescription written by the doctor (labelled and audited). ---
  const prescriber = { userId: doctor.id, name: doctor.name, role: "doctor" as const };
  const statin = await repo.createMedicine(patient.id, {
    name: "Atorvastatin",
    dosage: "10 mg",
    frequency: "daily",
    times: ["21:00"],
    startDate: addDays(today, -3),
    trackFrom: addDays(today, -3),
    instructions: "Take at night.",
    source: "professional",
    prescribedBy: prescriber,
  });

  // --- Dose history for the last 7 days: mostly taken, a few skipped, a few left unrecorded (= missed). ---
  const record = async (medicineId: string, date: string, time: string, status: "taken" | "skipped") => {
    await repo.recordDose(patient.id, { medicineId, date, time, status });
  };
  for (let back = 7; back >= 1; back--) {
    const date = addDays(today, -back);
    await record(metformin.id, date, "08:00", back === 5 ? "skipped" : "taken");
    if (back !== 3 && back !== 6) await record(metformin.id, date, "20:00", "taken"); // 3 and 6 days ago: missed
    if (back !== 2) await record(amlodipine.id, date, "09:00", "taken"); // 2 days ago: missed
    if (back !== 4) await record(vitamin.id, date, "13:00", "taken"); // 4 days ago: missed
    if (back <= 3) await record(statin.id, date, "21:00", back === 1 ? "skipped" : "taken");
  }

  // --- Care team: caregiver (alerts on) and doctor (may prescribe), both already accepted. ---
  const t = now.toISOString();
  await repo.upsertShare({ id: randomUUID(), patientId: patient.id, granteeId: caregiver.id, kind: "caregiver", permission: "read", alertOnMissed: true, status: "active", createdAt: t });
  await repo.upsertShare({ id: randomUUID(), patientId: patient.id, granteeId: doctor.id, kind: "professional", permission: "prescribe", alertOnMissed: false, status: "active", createdAt: t });
  await repo.updateUser(patient.id, { reminders: { emailEnabled: true, missedAfterMinutes: 60 } });
  const audit = (actor: { id: string; name: string }, action: Parameters<typeof repo.appendAudit>[0]["action"], detail: string) =>
    repo.appendAudit({ patientId: patient.id, actorId: actor.id, actorName: actor.name, action, detail });
  await audit(patient, "invite_sent", `Caregiver invitation (view only) sent to ${caregiver.email}.`);
  await audit(caregiver, "access_granted", `${caregiver.name} accepted caregiver access (view only).`);
  await audit(patient, "alert_consent_changed", `Missed-dose alerts turned on for ${caregiver.name}.`);
  await audit(patient, "invite_sent", `Professional invitation (can update prescriptions) sent to ${doctor.email}.`);
  await audit(doctor, "access_granted", `${doctor.name} accepted professional access (can update prescriptions).`);
  await audit(doctor, "prescription_created", auditDetail("created", statin.name, []));

  // --- One shared sample document (a generated PDF, not a real prescription). ---
  const bytes = demoPdf(["MedCloud demo document", "Sample prescription summary - not a real prescription.", `Patient: ${patient.name}`, "Atorvastatin 10 mg, once daily at night."]);
  const docId = randomUUID();
  const storageKey = buildStorageKey(patient.id, docId, "pdf");
  await getObjectStore().put(storageKey, bytes, "application/pdf");
  await repo.createDocument({
    id: docId,
    ownerId: patient.id,
    title: "Sample prescription (demo)",
    kind: "prescription",
    originalName: "sample-prescription.pdf",
    contentType: "application/pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    storageKey,
    sharedWithCareTeam: true,
    createdAt: t,
  });

  // A spare, unused activation code lets the demo show the admin step without extra setup.
  const code = `mcp_${newSecretToken()}`;
  await repo.createProfessionalCode({
    tokenHash: hashToken(code),
    email: "pharmacist.demo@example.com",
    role: "pharmacist",
    status: "pending",
    expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    createdAt: t,
  });

  console.log("Demo data created.");
  printGuide(now);
}

function printGuide(now: Date) {
  // 70 minutes after today's 08:00 dose, in India time (UTC+5:30, no daylight saving), as a UTC instant.
  const date = nowInZone(ZONE, now).date;
  const at = new Date(`${date}T09:10:00+05:30`).toISOString();
  console.log(`
Accounts (same password for all): ${DEMO_PASSWORD}
  Patient    ${PEOPLE.patient.email}
  Caregiver  ${PEOPLE.caregiver.email}   (read-only, missed-dose alerts on)
  Doctor     ${PEOPLE.doctor.email}      (activated, may prescribe)

Start the app:        npm run dev      then open http://localhost:3000
Trigger reminders:    npm run reminders:run -- --at ${at}
Then read the emails: .data/outbox.jsonl   (simulated; nothing is really sent)
Sign in with each account in a separate browser profile or private window.
`);
}

main().catch((err) => {
  console.error(`Failed: ${(err as Error).message}`);
  process.exit(1);
});
