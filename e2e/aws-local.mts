// Browser run of the S3 + SES code paths against LOCAL STAND-INS (tests/aws-stubs.ts). Not AWS.
// It starts the stubs and a production server (`npm run build` first), then drives sign-up email
// verification, invitation email, document storage in "S3", and a reminder email in "SES".
//   npx tsx e2e/aws-local.mts        (needs Google Chrome, or PLAYWRIGHT_CHROMIUM_PATH)
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { startS3Stub, startSesStub } from "../tests/aws-stubs";

const PORT = 3112;
const BASE = `http://localhost:${PORT}`;
const ROOT = process.cwd();
const PW = "Str0ng-Passw0rd!x";
const stamp = Date.now();
const dataDir = mkdtempSync(path.join(tmpdir(), "medcloud-awslocal-"));

const s3 = await startS3Stub("meds-bucket");
const ses = await startSesStub();

// A clean environment: fake credentials only, whatever the shell has.
const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: "production",
  SESSION_SECRET: "e".repeat(48),
  CRON_SECRET: "k".repeat(48),
  MEDCLOUD_DATA_DIR: dataDir,
  APP_BASE_URL: BASE,
  COOKIE_SECURE: "false",
  SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR: "1000",
  DOCUMENT_STORE: "s3",
  S3_BUCKET: "meds-bucket",
  S3_ENDPOINT: s3.endpoint,
  NOTIFY_CHANNEL: "ses",
  SES_ENDPOINT: ses.endpoint,
  EMAIL_FROM: "MedCloud <reminders@example.org>",
  AWS_REGION: "ap-south-1",
  AWS_ACCESS_KEY_ID: "test-key-id",
  AWS_SECRET_ACCESS_KEY: "test-secret",
};

const server = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: ROOT, env, stdio: "ignore" });
const stop = async () => {
  server.kill();
  spawnSync("sh", ["-c", `ps -eo pid,args | grep "[n]ext-server" | awk '{print $1}' | xargs -r kill`]);
  await s3.close();
  await ses.close();
};
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(`${BASE}/sign-in`)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 500));
}

const launch: Parameters<typeof chromium.launch>[0] = { headless: true };
if (process.env.PLAYWRIGHT_CHROMIUM_PATH) launch.executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
else launch.channel = "chrome";
if (process.env.E2E_NO_SANDBOX) launch.args = ["--no-sandbox"];
const browser = await chromium.launch(launch);

let pass = 0;
const failures: string[] = [];
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    pass++;
    console.log("PASS", name);
  } catch (err) {
    failures.push(name);
    console.log("FAIL", name, "\n     ", String((err as Error).message).split("\n")[0]);
  }
}
const is = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };

async function signUp(name: string) {
  const ctx = await browser.newContext({ timezoneId: "Asia/Kolkata" });
  const page = await ctx.newPage();
  const email = `${name.toLowerCase()}${stamp}@example.com`;
  await page.goto(`${BASE}/get-started`);
  await page.fill('input[name="name"]', name);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', PW);
  await page.click('main button[type="submit"]');
  await page.waitForURL("**/dashboard");
  await page.waitForTimeout(800);
  return { name, email, page, ctx };
}
const mailTo = (email: string) => ses.sent.filter((m) => (m as { Destination: { ToAddresses: string[] } }).Destination.ToAddresses[0] === email).map((m) => {
  const c = (m as { Content: { Simple: { Subject: { Data: string }; Body: { Text: { Data: string } } } } }).Content.Simple;
  return { subject: c.Subject.Data, text: c.Body.Text.Data };
});
const linkIn = (text: string, part: string) => new RegExp(`${BASE.replace(/\./g, "\\.")}/${part}/\\S+`).exec(text)?.[0] ?? "";
const istDate = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

const pdf = () => Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

try {
  const pat = await signUp("Pat");
  const care = await signUp("Care");

  await check("sign-up emails a verification link through SES, and the account starts unconfirmed", async () => {
    const mails = mailTo(pat.email);
    is(mails.length === 1 && mails[0].subject === "Confirm your email address for MedCloud", `expected one verification email, got ${JSON.stringify(mails.map((m) => m.subject))}`);
    await pat.page.goto(`${BASE}/settings/reminders`);
    await pat.page.getByText("not confirmed").waitFor();
  });

  await check("an unconfirmed account cannot send invitations", async () => {
    await pat.page.goto(`${BASE}/sharing`);
    await pat.page.fill("#invite-email", care.email);
    await pat.page.selectOption("#invite-kind", "caregiver");
    await pat.page.getByRole("button", { name: "Send invitation" }).click();
    await pat.page.getByText("Confirm your email address first").waitFor();
    is(mailTo(care.email).every((m) => !/invitation/i.test(m.subject)), "an invitation was emailed");
  });

  await check("opening the emailed link and confirming marks the address confirmed", async () => {
    const link = linkIn(mailTo(pat.email)[0].text, "verify-email");
    is(link, "no verification link in the email");
    await pat.page.goto(link);
    await pat.page.getByRole("button", { name: "Confirm email" }).click();
    await pat.page.waitForURL("**/settings/reminders");
    await pat.page.getByText("is confirmed").waitFor();
  });

  await check("someone else cannot use Pat's verification link", async () => {
    const link = linkIn(mailTo(pat.email)[0].text, "verify-email");
    await care.page.goto(link);
    await care.page.getByRole("heading", { name: "This link can’t be used" }).waitFor();
    await care.page.goto(`${BASE}/settings/reminders`);
    await care.page.getByText("not confirmed").waitFor();
  });

  let inviteLink = "";
  await check("the invitation goes out by email with a fixed subject and no link shown on screen", async () => {
    await pat.page.goto(`${BASE}/sharing`);
    await pat.page.fill("#invite-email", care.email);
    await pat.page.selectOption("#invite-kind", "caregiver");
    await pat.page.getByRole("button", { name: "Send invitation" }).click();
    await pat.page.getByText(`Invitation emailed to ${care.email}`).waitFor();
    is((await pat.page.locator('input[aria-label="Invitation link"]').count()) === 0, "the secret link was displayed to the inviter");
    const invite = mailTo(care.email).find((m) => m.subject === "You have an invitation on MedCloud");
    is(invite, "no invitation email with the fixed subject");
    is(!/Pat/.test(invite!.subject), "the inviter's name is in the subject");
    inviteLink = linkIn(invite!.text, "invite");
    is(inviteLink, "no invitation link in the email");
  });

  await check("accepting the emailed invitation also confirms the caregiver's address", async () => {
    await care.page.goto(inviteLink);
    await care.page.getByRole("button", { name: "Accept" }).click();
    await care.page.waitForURL(/\/shared\//);
    await care.page.goto(`${BASE}/settings/reminders`);
    await care.page.getByText("is confirmed").waitFor();
  });

  let docUrl = "";
  await check("an uploaded PDF is stored in 'S3' encrypted, under a server-made key, and reads back identical", async () => {
    await pat.page.goto(`${BASE}/documents`);
    await pat.page.fill("#doc-title", "Blood test report");
    await pat.page.selectOption("#doc-kind", "report");
    await pat.page.setInputFiles("#doc-file", { name: "../../evil name.pdf", mimeType: "application/pdf", buffer: pdf() });
    await pat.page.getByRole("button", { name: "Upload" }).click();
    await pat.page.waitForURL(/notice=document_uploaded/);
    is(s3.objects.size === 1, `expected 1 object, found ${s3.objects.size}`);
    const [key, obj] = [...s3.objects.entries()][0];
    is(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/.test(key), `unexpected key ${key}`);
    is(obj.headers["x-amz-server-side-encryption"] === "AES256", "object was not sent with server-side encryption");
    is(!JSON.stringify([...s3.requests.map((r) => r.url)]).includes("evil"), "the uploaded file name reached the storage key");
    docUrl = (await pat.page.getByRole("link", { name: "View" }).first().getAttribute("href")) ?? "";
    const res = await pat.ctx.request.get(BASE + docUrl);
    is(res.status() === 200, `owner download status ${res.status()}`);
    is(Buffer.compare(await res.body(), pdf()) === 0, "downloaded bytes differ from the upload");
    is(res.headers()["cache-control"]?.includes("no-store") === true, "download is cacheable");
  });

  await check("the caregiver is refused until the owner shares the document, and refused again after unsharing", async () => {
    const asCare = () => care.ctx.request.get(BASE + docUrl);
    is((await asCare()).status() === 404, "caregiver could open an unshared document");
    await pat.page.goto(`${BASE}/documents`);
    await pat.page.getByRole("button", { name: "Share with care team" }).click();
    await pat.page.getByText("Shared with your care team").waitFor();
    is((await asCare()).status() === 200, "caregiver could not open a shared document");
    await pat.page.getByRole("button", { name: "Stop sharing" }).click();
    await pat.page.getByText("Private", { exact: true }).first().waitFor();
    is((await asCare()).status() === 404, "caregiver could still open the document after unsharing");
  });

  await check("a reminder is emailed through SES exactly once, to the confirmed address", async () => {
    await pat.page.goto(`${BASE}/medicines/new`);
    await pat.page.fill("#name", "Metformin");
    await pat.page.fill("#dosage", "500 mg");
    await pat.page.locator('input[name="times"]').first().fill("08:00");
    await pat.page.click('main form[novalidate] button[type="submit"]');
    await pat.page.waitForURL("**/medicines?notice=added");
    await pat.page.goto(`${BASE}/settings/reminders`);
    await pat.page.check('input[name="emailEnabled"]');
    await pat.page.getByRole("button", { name: "Save settings" }).click();
    await pat.page.getByText("Settings saved.").waitFor();
    const at = `${istDate()}T09:30:00+05:30`;
    // Async on purpose: the SES stand-in lives in THIS process, so a blocking spawn would starve it.
    const run = () => new Promise<{ status: number | null; out: string }>((resolve) => {
      const child = spawn("npx", ["tsx", "scripts/run-reminders.ts", "--at", at], { cwd: ROOT, env });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", (status) => resolve({ status, out }));
    });
    const before = mailTo(pat.email).filter((m) => m.subject === "Time for your medicine").length;
    const first = await run();
    is(first.status === 0, `worker failed (status ${first.status}): ${first.out}`.slice(0, 400));
    const second = await run();
    is(second.status === 0, "second worker run failed");
    const after = mailTo(pat.email).filter((m) => m.subject === "Time for your medicine").length;
    is(after - before === 1, `expected exactly one reminder, got ${after - before}`);
  });

  await check("deleting the document removes the object from 'S3'", async () => {
    await pat.page.goto(`${BASE}/documents`);
    await pat.page.getByRole("button", { name: "Delete Blood test report" }).click();
    await pat.page.getByRole("button", { name: "Yes, delete" }).click();
    await pat.page.waitForURL(/notice=document_deleted/);
    is(s3.objects.size === 0, `object still stored (${s3.objects.size})`);
  });

  await check("no secrets or health data in the server's own request log to the stand-ins", async () => {
    const all = [...s3.requests, ...ses.requests].map((r) => `${r.url}`).join("\n");
    is(!/Metformin|test-secret/.test(all), "sensitive text appeared in a request URL");
  });
} finally {
  await browser.close();
  await stop();
}

console.log(`\n${pass} passed, ${failures.length} failed`);
console.log("Reminder: this ran against local stand-ins, not AWS.");
process.exit(failures.length ? 1 : 0);
