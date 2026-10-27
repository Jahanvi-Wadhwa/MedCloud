// End-to-end browser checks for MedCloud's sharing, professional, document and reminder features.
// Needs a RUNNING app (npm run build && npm start) and the SAME environment variables for this script
// as for the server, because it calls the admin and reminder CLIs against the same data. See e2e/README.md.
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3111";
const DATA_DIR = process.env.MEDCLOUD_DATA_DIR ?? path.join(process.cwd(), ".data");
const CRON_SECRET = process.env.CRON_SECRET ?? "";
const TZ = "Asia/Kolkata";
const PW = "Str0ng-Passw0rd!x";
const stamp = Date.now();

const launch = { headless: true };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) launch.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
else launch.channel = "chrome";
if (process.env.E2E_NO_SANDBOX) launch.args = ["--no-sandbox"];
const browser = await chromium.launch(launch);

let pass = 0;
const failures = [];
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error("condition was false");
    pass++;
    console.log("PASS", name);
  } catch (err) {
    // Screenshot every open page so a failure can be inspected instead of guessed at.
    let n = 0;
    for (const c of ctxs) for (const pg of c.pages()) {
      await pg.screenshot({ path: `e2e-fail-${failures.length + 1}-${++n}.png`, fullPage: true }).catch(() => undefined);
    }
    failures.push(name);
    console.log("FAIL", name, "\n     ", String(err.message ?? err).split("\n")[0]);
  }
}
const is = (cond, msg) => { if (!cond) throw new Error(msg ?? "assertion failed"); return true; };
const ctxs = [];
async function newContext(viewport) {
  const ctx = await browser.newContext({ timezoneId: TZ, viewport: viewport ?? { width: 1280, height: 900 } });
  ctxs.push(ctx);
  return ctx;
}

async function signUp(name) {
  const ctx = await newContext();
  const page = await ctx.newPage();
  const email = `${name.toLowerCase()}${stamp}@example.com`;
  await page.goto(`${BASE}/get-started`);
  await page.fill('input[name="name"]', name);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', PW);
  await page.click('main button[type="submit"]');
  await page.waitForURL("**/dashboard");
  await page.waitForTimeout(800); // let the browser's time zone sync
  const user = { name, email, page, ctx };
  user.id = null;
  return user;
}
const submitMain = 'main form[novalidate] button[type="submit"]';

async function addMedicine(page, name, time = "08:00", dosage = "500 mg") {
  await page.goto(`${BASE}/medicines/new`);
  await page.fill("#name", name);
  await page.fill("#dosage", dosage);
  await page.locator('input[name="times"]').first().fill(time);
  await page.click(submitMain);
  await page.waitForURL("**/medicines?notice=added");
}
async function medicineId(page, name) {
  await page.goto(`${BASE}/medicines`);
  const href = await page.getByRole("link", { name, exact: true }).first().getAttribute("href");
  return href.split("/").pop();
}
async function invite(page, email, kind, opts = {}) {
  await page.goto(`${BASE}/sharing`);
  await page.fill("#invite-email", email);
  await page.selectOption("#invite-kind", kind);
  if (kind === "caregiver" && opts.alert) await page.check('input[name="alertOnMissed"]');
  if (kind === "professional" && opts.prescribe) await page.check('input[name="permission"]');
  await page.getByRole("button", { name: "Send invitation" }).click();
  return page;
}
async function devLink(page) {
  const input = page.locator('input[aria-label="Invitation link"]');
  await input.waitFor();
  return input.inputValue();
}

function cli(args) {
  const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", ...args], { cwd: ROOT, env: process.env, encoding: "utf8", shell: process.platform === "win32" });
  return { out: (r.stdout ?? "") + (r.stderr ?? ""), status: r.status };
}
const outbox = () => {
  const f = path.join(DATA_DIR, "outbox.jsonl");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const istDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const pdf = (extra = "") => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n${extra}`);

console.log(`Running against ${BASE} (data dir ${DATA_DIR})\n`);

// ---------- people ----------
const P = await signUp("Pat");      // patient
const C = await signUp("Cara");     // caregiver
const D = await signUp("Dan");      // unrelated user
const Q = await signUp("Quinn");    // professional
const R = await signUp("Rae");      // second patient

// ---------- Phase 2: caregiver sharing ----------
await addMedicine(P.page, "Metformin", "08:00");
const metId = await medicineId(P.page, "Metformin");

await check("invite validation: self, bad email", async () => {
  await invite(P.page, P.email, "caregiver");
  await P.page.getByText("You can't invite yourself.").waitFor();
  await P.page.fill("#invite-email", "not-an-email");
  await P.page.getByRole("button", { name: "Send invitation" }).click();
  // type=email blocks submit natively, or the server says so; either way nothing is sent
  is((await P.page.locator('input[aria-label="Invitation link"]').count()) === 0, "no link for a bad address");
});

let caregiverLink;
await check("patient invites caregiver (dev mode shows a one-time link, says nothing was sent)", async () => {
  await invite(P.page, C.email, "caregiver", { alert: true });
  caregiverLink = await devLink(P.page);
  await P.page.getByText("no email was sent").waitFor();
  is(caregiverLink.startsWith(`${new URL(BASE).origin}/invite/`) || caregiverLink.includes("/invite/"), "invite link shape");
});
await check("duplicate pending invitation is refused", async () => {
  await invite(P.page, C.email, "caregiver");
  await P.page.getByText(/already a pending invitation/).waitFor();
});
await check("invitation link needs sign-in and returns to the invitation afterwards", async () => {
  await C.page.getByRole("button", { name: "Sign out" }).click();
  await C.page.waitForURL("**/sign-in");
  await C.page.goto(caregiverLink);
  await C.page.waitForURL(/\/sign-in\?next=/);
  await C.page.fill('input[name="email"]', C.email);
  await C.page.fill('input[name="password"]', PW);
  await C.page.click('main button[type="submit"]');
  await C.page.waitForURL(/\/invite\//);
  await C.page.getByRole("heading", { name: "Pat invited you" }).waitFor();
});
await check("someone with the link but the wrong account learns nothing", async () => {
  await D.page.goto(caregiverLink);
  await D.page.getByText("This invitation can’t be used").waitFor();
  const body = await D.page.locator("main").innerText();
  is(!body.includes("Pat"), "must not reveal who invited");
});
await check("an altered or random token is refused", async () => {
  await C.page.goto(caregiverLink.slice(0, -3) + "xyz");
  await C.page.getByText("This invitation can’t be used").waitFor();
  await C.page.goto(caregiverLink);
});
let patId;
await check("caregiver accepts and sees the patient read-only", async () => {
  await C.page.getByRole("button", { name: "Accept" }).click();
  await C.page.waitForURL(/\/shared\/[0-9a-f-]{36}$/);
  patId = C.page.url().split("/").pop();
  await C.page.getByRole("heading", { name: "Pat", exact: true }).waitFor();
  await C.page.getByText("Read-only view").waitFor();
  await C.page.getByText("Metformin").first().waitFor();
  is((await C.page.getByRole("button", { name: /as taken|as skipped|Undo/ }).count()) === 0, "no dose buttons");
  is((await C.page.getByRole("link", { name: /Prescribe|Edit/ }).count()) === 0, "no edit/prescribe links");
  await C.page.screenshot({ path: "e2e-caregiver.png", fullPage: true });
});
await check("used invitation cannot be accepted again", async () => {
  await C.page.goto(caregiverLink);
  await C.page.getByText("This invitation can’t be used").waitFor();
});
await check("caregiver URL tampering: other pages, ids and unknown patients are denied", async () => {
  await C.page.goto(`${BASE}/medicines/${metId}`);
  await C.page.getByText("Page not found").waitFor();
  await C.page.goto(`${BASE}/medicines/${metId}/edit`);
  await C.page.getByText("Page not found").waitFor();
  await C.page.goto(`${BASE}/shared/${patId}/medicines/new`);
  await C.page.getByText("You don’t have access to this").waitFor();
  await C.page.goto(`${BASE}/shared/${patId}/medicines/${metId}/edit`);
  await C.page.getByText("You don’t have access to this").waitFor();
  await C.page.goto(`${BASE}/shared/00000000-0000-4000-8000-000000000000`);
  await C.page.getByText("You don’t have access to this").waitFor();
  await D.page.goto(`${BASE}/shared/${patId}`);
  await D.page.getByText("You don’t have access to this").waitFor();
});
await check("caregiver's own data stays separate (own empty dashboard, not the patient's)", async () => {
  await C.page.goto(`${BASE}/dashboard`);
  await C.page.getByText("Add your first medicine").waitFor();
});
await check("patient lists active caregiver, with alerts on", async () => {
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByText("Cara").first().waitFor();
  await P.page.getByText("Missed-dose alerts: on").waitFor();
  await P.page.getByText("Pat accepted caregiver access").or(P.page.getByText(/accepted caregiver access/)).first().waitFor();
});

// ---------- Phase 3: reminders and alerts ----------
await check("reminder settings can be saved, and the page is honest about simulation", async () => {
  await P.page.goto(`${BASE}/settings/reminders`);
  await P.page.getByText("Email delivery is not configured here").waitFor();
  await P.page.check('input[name="emailEnabled"]');
  await P.page.selectOption("#missedAfterMinutes", "60");
  await P.page.getByRole("button", { name: "Save settings" }).click();
  await P.page.getByText("Settings saved.").waitFor();
});
const at = `${istDate()}T09:30:00+05:30`; // 08:00 dose is 90 minutes old in the patient's own zone
const before = outbox().length;
await check("worker sends the patient a reminder and the consenting caregiver a minimal alert", async () => {
  const r = cli(["scripts/run-reminders.ts", "--at", at]);
  is(r.status === 0, `worker exited ${r.status}: ${r.out}`);
  const fresh = outbox().slice(before);
  const own = fresh.find((m) => m.to === P.email && /Time for your medicine/.test(m.subject));
  const alert = fresh.find((m) => m.to === C.email && /may have missed/.test(m.subject));
  is(own && /Metformin/.test(own.text), "patient reminder names the medicine");
  is(alert, "caregiver alert sent");
  is(!/Metformin|500 mg/.test(alert.text), "caregiver alert must not name the medicine or dose");
});
await check("running the worker again sends nothing new (no duplicates)", async () => {
  const n = outbox().length;
  cli(["scripts/run-reminders.ts", "--at", at]);
  cli(["scripts/run-reminders.ts", "--at", at]);
  is(outbox().length === n, "outbox grew on re-run");
});
await check("delivery status is visible to the recipient", async () => {
  await P.page.goto(`${BASE}/settings/reminders`);
  await P.page.getByText("Dose reminder").first().waitFor();
});
await check("recorded doses stop notifications", async () => {
  await P.page.goto(`${BASE}/dashboard`);
  await addMedicine(P.page, "Vitamin", "07:00", "1 tablet");
  await P.page.goto(`${BASE}/dashboard`);
  await P.page.getByRole("button", { name: /Mark Vitamin.*as taken/ }).first().click();
  await P.page.getByText("Marked as taken.").waitFor();
  const n = outbox().length;
  cli(["scripts/run-reminders.ts", "--at", at]);
  is(outbox().slice(n).every((m) => !/Vitamin/.test(m.text)), "no reminder for a taken dose");
});
await check("cron endpoint: disabled/unauthorised without the secret, works with it", async () => {
  const api = P.ctx.request;
  const noAuth = await api.post(`${BASE}/api/cron/reminders`);
  is([401, 503].includes(noAuth.status()), `no auth -> ${noAuth.status()}`);
  const bad = await api.post(`${BASE}/api/cron/reminders`, { headers: { authorization: "Bearer wrong-wrong-wrong-wrong-wrong-wrong" } });
  is([401, 503].includes(bad.status()), `bad secret -> ${bad.status()}`);
  if (CRON_SECRET) {
    const ok = await api.post(`${BASE}/api/cron/reminders`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });
    is(ok.status() === 200, `good secret -> ${ok.status()}`);
    const j = await ok.json();
    is(typeof j.sent === "number" && typeof j.usersChecked === "number", "summary shape");
  }
});

// ---------- revocation ----------
await check("patient revokes the caregiver: access ends at once and alerts stop", async () => {
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByRole("button", { name: "Remove access for Cara" }).click();
  await P.page.getByText("Nobody has access yet").waitFor();
  await C.page.goto(`${BASE}/shared/${patId}`);
  await C.page.getByText("You don’t have access to this").waitFor();
  await C.page.goto(`${BASE}/shared`);
  await C.page.getByText("Nobody has shared anything with you yet").waitFor();
  const n = outbox().length;
  await P.page.goto(`${BASE}/medicines`);
  await addMedicine(P.page, "Zinc", "06:00", "1 tablet");
  cli(["scripts/run-reminders.ts", "--at", at]);
  is(outbox().slice(n).every((m) => m.to !== C.email), "no alert to a revoked caregiver");
});
await check("withdrawn invitation cannot be used", async () => {
  await invite(P.page, C.email, "caregiver");
  const link = await devLink(P.page);
  await P.page.getByRole("button", { name: "Withdraw" }).click();
  await C.page.goto(link);
  await C.page.getByText("This invitation can’t be used").waitFor();
});

// ---------- Phase 4: professional ----------
await check("professional access cannot be self-assigned (no role choice at sign-up)", async () => {
  const page = await (await newContext()).newPage();
  await page.goto(`${BASE}/get-started`);
  is((await page.locator('select, input[type="radio"]').count()) === 0, "sign-up has no role selector");
  await page.goto(`${BASE}/professional/activate`);
  await page.waitForURL(/sign-in/);
});
await check("activation: wrong code, code for another email, then the right code works once", async () => {
  await Q.page.goto(`${BASE}/professional/activate`);
  await Q.page.fill("#code", "mcp_" + "A".repeat(43));
  await Q.page.getByRole("button", { name: "Activate" }).click();
  await Q.page.getByText(/isn’t valid for this account/).waitFor();
  const other = cli(["scripts/admin.ts", "invite-professional", `someone-else${stamp}@example.com`, "doctor"]);
  const otherCode = other.out.match(/mcp_[A-Za-z0-9_-]+/)?.[0];
  is(otherCode, `admin CLI gave no code: ${other.out}`);
  await Q.page.fill("#code", otherCode);
  await Q.page.getByRole("button", { name: "Activate" }).click();
  await Q.page.getByText(/isn’t valid for this account/).waitFor();
  const mine = cli(["scripts/admin.ts", "invite-professional", Q.email, "doctor"]);
  const code = mine.out.match(/mcp_[A-Za-z0-9_-]+/)?.[0];
  is(code, `admin CLI gave no code: ${mine.out}`);
  await Q.page.fill("#code", code);
  await Q.page.getByRole("button", { name: "Activate" }).click();
  await Q.page.waitForURL("**/shared");
  await Q.page.getByRole("heading", { name: "Patients" }).waitFor();
  // single use: another account (even if it somehow had the code) is refused
  await D.page.goto(`${BASE}/professional/activate`);
  await D.page.fill("#code", code);
  await D.page.getByRole("button", { name: "Activate" }).click();
  await D.page.getByText(/isn’t valid for this account/).waitFor();
});
await check("a non-professional cannot accept a professional invitation", async () => {
  await invite(P.page, D.email, "professional", { prescribe: true });
  const link = await devLink(P.page);
  await D.page.goto(link);
  await D.page.getByText(/has not been activated for professional access/).waitFor();
});
await check("InviteForm keeps the 'who' selector and its options in sync after sending", async () => {
  await invite(P.page, `pro-check${stamp}@example.com`, "professional", { prescribe: true });
  await P.page.getByText(/Invitation created|Invitation emailed/).waitFor();
  const kind = await P.page.locator("#invite-kind").inputValue();
  const showsPrescribe = (await P.page.locator('input[name="permission"]').count()) > 0;
  is((kind === "professional") === showsPrescribe, `select shows "${kind}" but prescribe option visible=${showsPrescribe}`);
});
let proLink;
await check("patient invites the professional with permission to prescribe; professional accepts", async () => {
  await invite(P.page, Q.email, "professional", { prescribe: true });
  proLink = await devLink(P.page);
  await Q.page.goto(proLink);
  await Q.page.getByRole("heading", { name: "Pat invited you" }).waitFor();
  await Q.page.getByText(/add or update their prescribed medicines/).waitFor();
  await Q.page.getByRole("button", { name: "Accept" }).click();
  await Q.page.waitForURL(/\/shared\/[0-9a-f-]{36}$/);
  await Q.page.getByText(/update their prescriptions/).waitFor();
});
await check("professional sees adherence summary and history, and cannot record doses", async () => {
  await Q.page.getByText(/Adherence/i).first().waitFor();
  is((await Q.page.getByRole("button", { name: /as taken|as skipped|Undo/ }).count()) === 0, "no dose buttons");
});
await check("professional prescribes; patient sees it labelled and the change is audited", async () => {
  await Q.page.getByRole("link", { name: "Prescribe a medicine" }).click();
  await Q.page.fill("#name", "Amoxicillin");
  await Q.page.fill("#dosage", "250 mg");
  await Q.page.locator('input[name="times"]').first().fill("09:00");
  await Q.page.getByRole("button", { name: "Prescribe" }).click();
  await Q.page.waitForURL(/notice=prescription_created/);
  await Q.page.getByText("Prescribed by Quinn (doctor)").waitFor();
  await P.page.goto(`${BASE}/medicines`);
  await P.page.getByText("Amoxicillin").first().waitFor();
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByText(/Prescribed Amoxicillin/).waitFor();
});
await check("professional update records what changed (before → after)", async () => {
  const amoxId = await medicineId(P.page, "Amoxicillin");
  await Q.page.goto(`${BASE}/shared/${patId}/medicines/${amoxId}/edit`);
  await Q.page.fill("#dosage", "500 mg");
  await Q.page.getByRole("button", { name: "Save prescription" }).click();
  await Q.page.waitForURL(/notice=prescription_updated/);
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByText(/dosage 250 mg → 500 mg/).waitFor();
});
await check("patient edit of a prescribed medicine is allowed but flagged in the log", async () => {
  const amoxId = await medicineId(P.page, "Amoxicillin");
  await P.page.goto(`${BASE}/medicines/${amoxId}/edit`);
  await P.page.fill("#dosage", "250 mg");
  await P.page.click(submitMain);
  await P.page.waitForURL(/notice=updated/);
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByText(/edited Amoxicillin, prescribed by Quinn/).waitFor();
});
await check("view-only professional cannot prescribe, even by direct URL", async () => {
  await addMedicine(R.page, "Aspirin", "10:00", "75 mg");
  await invite(R.page, Q.email, "professional", { prescribe: false });
  const link = await devLink(R.page);
  await Q.page.goto(link);
  await Q.page.getByRole("button", { name: "Accept" }).click();
  await Q.page.waitForURL(/\/shared\/[0-9a-f-]{36}$/);
  const rId = Q.page.url().split("/").pop();
  await Q.page.getByText("Read-only view").waitFor();
  is((await Q.page.getByRole("link", { name: /Prescribe|Edit/ }).count()) === 0, "no prescribe/edit links");
  await Q.page.goto(`${BASE}/shared/${rId}/medicines/new`);
  await Q.page.getByText("You don’t have access to this").waitFor();
  R.id = rId;
});
await check("forged form: professional cannot redirect a prescription to another patient or medicine", async () => {
  await Q.page.goto(`${BASE}/shared/${patId}/medicines/new`);
  await Q.page.fill("#name", "Sneaky");
  await Q.page.fill("#dosage", "1 tablet");
  await Q.page.locator('input[name="patientId"]').evaluate((el, id) => { el.value = id; }, R.id); // R only allowed view
  await Q.page.getByRole("button", { name: "Prescribe" }).click();
  await Q.page.getByText(/permission to change this patient/).waitFor();
  // and an edit that points at R's medicine id while claiming P as the patient
  const rMed = await medicineId(R.page, "Aspirin");
  await Q.page.goto(`${BASE}/shared/${patId}/medicines/${(await medicineId(P.page, "Amoxicillin"))}/edit`);
  await Q.page.locator('input[name="id"]').evaluate((el, id) => { el.value = id; }, rMed);
  await Q.page.fill("#dosage", "9999 mg");
  await Q.page.getByRole("button", { name: "Save prescription" }).click();
  await Q.page.getByText(/no longer exists/).waitFor();
  await R.page.goto(`${BASE}/medicines`);
  is((await R.page.getByText("Sneaky").count()) === 0, "R got a prescription");
  await R.page.goto(`${BASE}/medicines/${rMed}`);
  await R.page.getByText("75 mg").first().waitFor();
});

await check("a professional can stop viewing a patient: confirmation, access ends, patient's log records it, others unaffected", async () => {
  await Q.page.goto(`${BASE}/shared/${R.id}`);
  await Q.page.getByRole("button", { name: /Stop viewing/ }).click();
  await Q.page.getByText(/You will need a new invitation/).waitFor();
  await Q.page.getByRole("button", { name: "Cancel" }).click();
  await Q.page.getByRole("button", { name: /Stop viewing/ }).click();
  await Q.page.getByRole("button", { name: "Yes, stop viewing" }).click();
  await Q.page.waitForURL(/notice=left_share/);
  await Q.page.getByText(/You stopped viewing that patient/).waitFor();
  await Q.page.goto(`${BASE}/shared/${R.id}`);
  is((await Q.page.getByText("Aspirin").count()) === 0, "still sees R's medicine");
  await R.page.goto(`${BASE}/sharing`);
  await R.page.getByText(/Quinn stopped viewing as a doctor or pharmacist/).first().waitFor();
  await Q.page.goto(`${BASE}/shared/${patId}`); // Quinn's access to Pat is untouched
  await Q.page.getByRole("heading", { name: "Pat", exact: true }).waitFor();
});

// ---------- Phase 5: documents ----------
let docUrl;
await check("owner uploads a PDF; it appears private by default", async () => {
  await P.page.goto(`${BASE}/documents`);
  await P.page.fill("#doc-title", "Blood test report");
  await P.page.selectOption("#doc-kind", "report");
  await P.page.setInputFiles("#doc-file", { name: "report.pdf", mimeType: "application/pdf", buffer: pdf() });
  await P.page.getByRole("button", { name: "Upload" }).click();
  await P.page.waitForURL(/notice=document_uploaded/);
  await P.page.getByText("Blood test report").waitFor();
  await P.page.getByText("Private", { exact: true }).first().waitFor();
  docUrl = await P.page.getByRole("link", { name: "View" }).first().getAttribute("href");
});
await check("a file that only pretends to be a PDF is rejected", async () => {
  await P.page.fill("#doc-title", "Fake");
  await P.page.setInputFiles("#doc-file", { name: "evil.pdf", mimeType: "application/pdf", buffer: Buffer.from("<script>alert(1)</script>") });
  await P.page.getByRole("button", { name: "Upload" }).click();
  await P.page.getByText("Only PDF, PNG and JPEG files can be uploaded.").first().waitFor();
});
await check("an oversized file is blocked with a clear message", async () => {
  await P.page.setInputFiles("#doc-file", { name: "big.pdf", mimeType: "application/pdf", buffer: pdf("x".repeat(5 * 1024 * 1024 + 10)) });
  await P.page.getByText(/too large/).first().waitFor();
  is(await P.page.getByRole("button", { name: "Upload" }).isDisabled(), "upload button disabled");
});
await check("owner can open it; response is private, non-sniffable, not cached", async () => {
  const res = await P.ctx.request.get(BASE + docUrl);
  is(res.status() === 200, `status ${res.status()}`);
  const h = res.headers();
  is(h["content-type"] === "application/pdf", "content-type");
  is(h["x-content-type-options"] === "nosniff", "nosniff");
  is(/no-store/.test(h["cache-control"]), "no-store");
  is((await res.body()).subarray(0, 5).toString() === "%PDF-", "bytes intact");
});
await check("strangers and signed-out visitors cannot open it (uniform 404 / 401)", async () => {
  is((await D.ctx.request.get(BASE + docUrl)).status() === 404, "stranger");
  const anon = await (await newContext()).request.get(BASE + docUrl);
  is(anon.status() === 401, `anonymous ${anon.status()}`);
  const random = await P.ctx.request.get(`${BASE}/api/documents/${patId}/00000000-0000-4000-8000-000000000000`);
  is(random.status() === 404, "unknown id");
  const traversal = await P.ctx.request.get(`${BASE}/api/documents/${patId}/..%2F..%2Fetc%2Fpasswd`);
  is(traversal.status() === 404, `traversal ${traversal.status()}`);
});
await check("a care-team member sees it only after the owner shares it, and loses it on unshare/revoke", async () => {
  // Quinn is an active professional for Pat
  is((await Q.ctx.request.get(BASE + docUrl)).status() === 404, "not shared yet");
  await P.page.goto(`${BASE}/documents`);
  await P.page.getByRole("button", { name: "Share with care team" }).click();
  await P.page.getByText("Shared with your care team").waitFor();
  const ok = await Q.ctx.request.get(BASE + docUrl);
  is(ok.status() === 200, `shared -> ${ok.status()}`);
  await Q.page.goto(`${BASE}/shared/${patId}`);
  await Q.page.getByText("Blood test report").waitFor();
  await P.page.getByRole("button", { name: "Stop sharing" }).click();
  await P.page.getByText("Private", { exact: true }).first().waitFor();
  is((await Q.ctx.request.get(BASE + docUrl)).status() === 404, "unshared");
  await P.page.getByRole("button", { name: "Share with care team" }).click();
  await P.page.getByText("Shared with your care team").waitFor();
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByRole("button", { name: "Remove access for Quinn" }).click();
  await P.page.getByRole("button", { name: "Remove access for Quinn" }).waitFor({ state: "detached" });
  is((await Q.ctx.request.get(BASE + docUrl)).status() === 404, "revoked");
});
await check("access to a shared document is recorded in the owner's activity log", async () => {
  await P.page.goto(`${BASE}/sharing`);
  await P.page.getByText(/Quinn opened “Blood test report”/).first().waitFor();
});
await check("owner deletes the document after confirming; the link then 404s", async () => {
  await P.page.goto(`${BASE}/documents`);
  await P.page.getByRole("button", { name: "Delete Blood test report" }).click();
  await P.page.getByText(/cannot be undone/).waitFor();
  await P.page.getByRole("button", { name: "Cancel" }).click();
  await P.page.getByText("Blood test report").waitFor();
  await P.page.getByRole("button", { name: "Delete Blood test report" }).click();
  await P.page.getByRole("button", { name: "Yes, delete" }).click();
  await P.page.waitForURL(/notice=document_deleted/);
  is((await P.ctx.request.get(BASE + docUrl)).status() === 404, "gone");
});

// ---------- Phase 6: dashboard / responsive ----------
await check("patient dashboard and history show taken / missed / skipped / upcoming consistently", async () => {
  await P.page.goto(`${BASE}/history?days=7`);
  const text = await P.page.locator("main").innerText();
  is(/taken/i.test(text) && /missed/i.test(text) && /skipped/i.test(text), "breakdown words present");
  await P.page.goto(`${BASE}/dashboard`);
  const dash = await P.page.locator("main").innerText();
  is(/Taken|taken/.test(dash) && /Missed|missed/.test(dash), "dashboard breakdown");
});
await check("key pages have no horizontal overflow at phone width", async () => {
  const ctx = await newContext({ width: 375, height: 800 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/sign-in`);
  await page.fill('input[name="email"]', P.email);
  await page.fill('input[name="password"]', PW);
  await page.click('main button[type="submit"]');
  await page.waitForURL("**/dashboard");
  for (const p of ["/dashboard", "/medicines", "/history", "/sharing", "/documents", "/settings/reminders", `/medicines/${metId}`]) {
    await page.goto(BASE + p);
    await page.waitForTimeout(300);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    is(over <= 1, `${p} overflows by ${over}px`);
  }
  await page.goto(`${BASE}/sharing`);
  await page.screenshot({ path: "e2e-mobile-sharing.png", fullPage: true });
});

for (const c of ctxs) await c.close();
await browser.close();
console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) { console.log("Failed:\n - " + failures.join("\n - ")); process.exit(1); }
console.log("ALL PASSED");
