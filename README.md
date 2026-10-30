# MedCloud

MedCloud is a medicine management and reminder web app built for the UCS531 cloud-computing assignment.
People track medicines and doses, share read-only access with family, let a doctor or pharmacist review adherence
and update prescriptions, keep prescriptions and reports in private storage, and get reminders by email.

> MedCloud records what people enter. It does not verify prescriptions or professional licences and gives no medical advice.

## What works, and what is only simulated

| Area | Status |
|---|---|
| Accounts, medicines, schedules, dose tracking, history, adherence | Working. Verified by tests and a browser suite |
| Caregiver sharing (invite, accept, read-only, revoke, activity log) | Working. Verified locally |
| Doctor/pharmacist access (admin-issued activation, patient-authorized, prescribing with audit) | Working. Verified locally. **No licence or prescription verification** |
| Documents (upload, view, download, share, delete) | Working with **local folder storage**. The S3 adapter exists but is untested against real S3 |
| Background email reminders and caregiver missed-dose alerts | Worker, deduplication, retries, consent and caps are working and tested. **Emails are simulated** (written to a local outbox file) until Amazon SES is configured. No SMS or push |
| Email address verification | Groundwork only. Needs real email delivery (SES). With the local outbox, no address is ever marked verified, and no verification email is sent. When SES is on, an address is confirmed by opening the emailed link, or by accepting an invitation that was delivered only by email; unverified accounts cannot send invitations or switch on email reminders |
| Cloud integration boundaries (S3, SES, scheduler trigger) | Exercised with the real AWS SDK against **local stand-ins**, not real AWS. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#what-is-tested-and-how-read-before-trusting-any-aws-claim). `npm run config:check` validates your settings offline |
| Amazon DynamoDB | Repository tested against an **emulator**. **Not tested against a real AWS account** |
| Deployment | **Not deployed.** See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

Full detail: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md). Design and security boundaries: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Features
- **Patients**: add/edit/delete medicines (confirmation before delete), set frequency and dose times, mark doses taken/skipped/undo, Today view, 7/14/30-day history and a taken/missed/skipped/upcoming breakdown per day and per medicine, reminders, documents.
- **Caregivers and family**: invited by email, must sign in with that address, **read-only**, optional missed-dose email alerts the patient switches on per person. They can stop viewing a patient themselves at any time.
- **Doctors and pharmacists**: activated by an administrator-issued code, then invited by each patient (view only, or view and prescribe). Prescriptions they write are labelled and every change is logged with before and after.
- **Documents**: PDF/PNG/JPEG up to 5 MB, content-checked, never public, shareable per document with your care team.
- **Safety nets**: one notification per dose and recipient, retry on failure, daily cap per recipient, no medicine names in caregiver emails, no personal data in logs.

## Run it on your computer (Windows PowerShell; macOS/Linux are similar)
Requires Node.js 20.9 or newer and npm.

```powershell
git clone https://github.com/Jahanvi-Wadhwa/MedCloud.git
cd MedCloud
npm install
Copy-Item .env.example .env.local
# put a random value after SESSION_SECRET= in .env.local:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm run dev            # http://localhost:3000
```
Data goes to `.data/` (git-ignored). This is development storage, **not** cloud storage.

### Quickest demo: one command of ready-made data
```powershell
npm run demo:seed      # creates three accounts, two weeks of dose history, a prescription and a document
npm run dev            # http://localhost:3000
```
All three accounts use the password `Demo-pass-123`; use a separate private window for each:

| Account | What to show |
|---|---|
| `asha.demo@example.com` (patient) | Today, History (taken, skipped and missed doses), Medicines (one labelled as prescribed by the doctor), Care team, Documents, Reminders |
| `ravi.demo@example.com` (caregiver) | **Shared with me**: read-only view of Asha, with no buttons to change anything; missed-dose alerts are on |
| `dr.mehta.demo@example.com` (doctor) | **Patients**: Asha's plan, **Prescribe a medicine** and Edit, which the patient then sees labelled and logged |

The seed prints the exact reminder command; it looks like `npm run reminders:run -- --at <time>`. Run it and open `.data/outbox.jsonl`: a reminder for Asha and a minimal alert for Ravi (simulated, nothing is sent). Run it again and nothing new is written.
The seed refuses to run against real AWS and changes nothing if the demo data already exists. To start over, stop the app and delete the `.data` folder.

### Demo script from scratch (about 10 minutes)
1. Sign up, add a medicine (e.g. Metformin, twice a day), mark a dose taken on **Today**, look at **History**.
2. **Care team** → invite a second email as *Caregiver*, tick the alert box. In development no email is sent, so the page shows a one-time link. Open it in a private window, sign up/in with that email, **Accept**. You see a read-only view with no buttons to change anything. Remove access from the first account and refresh the second.
3. **Reminders** → tick "Email me when a dose is due". Simulate a moment 30–90 minutes after one of your dose times (UTC, e.g. a dose at 08:00 India time is 02:30 UTC, so use `--at 2026-10-26T03:30:00Z`; use today's or tomorrow's date): `npm run reminders:run -- --at 2026-10-26T03:30:00Z`, then open `.data/outbox.jsonl`: one reminder for you and a minimal alert for the caregiver. Run it again and nothing new is written. For a long-running host without cron, `npm run reminders:watch` repeats the run on a timer (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#7-scheduled-reminders)).
4. **Documents** → upload a PDF, open it, share it with the care team, and confirm the caregiver can open it only while it is shared.
5. Professional: `npm run admin -- invite-professional doctor@example.com doctor` prints a code. Sign up as that email, open `/professional/activate`, redeem it. The patient invites that email as *Doctor or pharmacist* with "allow prescribing"; after accepting, the doctor can add a prescription, and the patient sees it labelled and logged.

## Environment variables
See [.env.example](.env.example). Never commit `.env.local` or real values.

| Variable | Needed | Purpose |
|---|---|---|
| `SESSION_SECRET` | always | 32+ random characters, signs sessions |
| `DATA_BACKEND` | no | `local` (default) or `dynamodb` |
| `DYNAMODB_TABLE`, `AWS_REGION` | with `dynamodb` | table and region |
| `DOCUMENT_STORE`, `S3_BUCKET` | no | `local` (default) or `s3` |
| `S3_ENDPOINT`, `SES_ENDPOINT` | no | local emulator addresses for tests only. Never set against real AWS |
| `NOTIFY_CHANNEL`, `EMAIL_FROM` | no | `outbox` (simulation, default) or `ses` |
| `APP_BASE_URL` | no | public URL used in emailed links |
| `CRON_SECRET` | for the reminder endpoint | 32+ characters; endpoint is disabled without it |
| `TRUSTED_PROXY_HOPS` | no (default 0) | how many reverse proxies **you** run in front of the app; the client address is taken from the matching position at the **end** of `X-Forwarded-For`. 0 trusts no header. See below |
| `SIGNUP_MAX_PER_CLIENT_PER_HOUR`, `SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR`, `SIGNUP_MAX_PER_HOUR` | no | sign-up throttling: per known client (10), shared bucket when the client is unknown in production (10), overall (200). In memory, per process |
| `MEDCLOUD_DATA_DIR` | no | where local data, documents and the outbox live |
| `DEFAULT_TIME_ZONE`, `COOKIE_SECURE`, `DYNAMODB_ENDPOINT` | no | see `.env.example` |
| `AWS_ACCESS_KEY_ID` etc. | local dev against real AWS only | prefer an instance role on a server |

### Sign-up throttling and your proxy setup
MedCloud does not know how you host it, and the Next.js server cannot see the caller's network address by itself, so it only believes `X-Forwarded-For` entries added by proxies **you** declare.
- **No proxy (laptop, or a bare EC2 host on port 3000):** leave `TRUSTED_PROXY_HOPS` unset. In development (`npm run dev`) sign-ups are never limited per client. In production (`npm start`) everyone is "unknown" and shares **one** bucket of 10 sign-ups an hour (`SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR`); raise it for a demo.
- **One proxy that appends the client address (nginx with `$proxy_add_x_forwarded_for`, an ALB):** set `TRUSTED_PROXY_HOPS=1`, and make the app reachable **only** through the proxy, otherwise a caller can send the header themselves.
- **Wrong count:** too low trusts a client-made value; too high makes the address unknown, which fails closed (the shared bucket), it never fails open.
This was written without a deployed proxy in this project (see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), which does not require one), so the proxy settings above are unverified against a real proxy. The limits are in memory per process (see the security review, M3).

## Tests and checks
```powershell
npm run lint
npm run typecheck
npm test               # unit + repository contract tests (local file AND DynamoDB emulator)
npm run build
npm run config:check   # offline check of your .env.local / environment (no AWS calls)
npm run e2e            # optional browser suite, needs a running app: see e2e/README.md
```

## External credentials or permissions still required
- AWS: permission to create a DynamoDB table (and optionally an S3 bucket, an SES verified sender, and a scheduler). Unconfirmed for your AWS Academy sandbox; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before creating anything.
- A host to run the app (your laptop is enough for a demo).

## Known limitations
See [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md#known-limitations-and-risks). In short: rate limiting is in memory; no password reset, MFA or malware scanning; the S3, SES and DynamoDB adapters are untested against real AWS.

## License
Educational use.
