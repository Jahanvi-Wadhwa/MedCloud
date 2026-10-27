# Requirements status

"Verified locally" means automated tests and/or the browser suite (`e2e/`) passed against the local-file
repository **and** the DynamoDB **emulator** (dynalite). **Nothing has been run against a real AWS account,
a real S3 bucket or a real email provider.**

| # | Original requirement | Status | How it is met | Not verified / limits |
|---|---|---|---|---|
| 1 | Patient app: medicines, dosages, schedules | **Done, verified locally** | Medicine CRUD, frequency and times, start/end dates, instructions, notes, search/filter, delete confirmation | none |
| 2 | Automated reminders (push / email / SMS) | **Done for email, simulated locally** | Background worker (`src/lib/reminders/run.ts`) uses each user's stored schedule and time zone; one notification per dose and recipient; retries; daily cap; trigger via `POST /api/cron/reminders`, `npm run reminders:run`, or an optional EventBridge→Lambda | **Real delivery needs Amazon SES** (verified sender; sandbox restrictions). Verified only with the simulated outbox and a fake SES client. **No SMS and no push channel exist.** The in-app banner works only while a tab is open |
| 3 | Adherence dashboard: taken / missed / skipped | **Done, verified locally** | Today stats, 7/14-day breakdown per day and per medicine, one shared definition of "missed" (`src/lib/schedule.ts`), history filters | Percentages treat "skipped" as not taken, and say so |
| 4 | Caregiver / family sharing and alerts | **Done, verified locally** | Email invitations (hashed, single-use, 7-day tokens bound to the invited address), read-only caregiver view, revoke, per-caregiver consent for missed-dose alerts, activity log | Invitation **emails** are simulated unless SES is configured; in development the inviter is shown the one-time link instead |
| 5 | Doctor / pharmacist dashboard and remote prescription updates | **Done, verified locally** | Administrator-issued, single-use activation codes (`npm run admin`); patient must invite the professional and choose view-only or prescribe; adherence summary and history; prescriptions marked "Prescribed by…"; every change audited with before→after | **MedCloud does not verify medical licences or prescriptions and gives no clinical advice.** The administrator who issues a code vouches for the person |
| 6 | Secure storage for prescriptions and reports | **Done locally; S3 adapter untested** | Storage abstraction with local-folder and private-S3 adapters; content sniffing (PDF/PNG/JPEG only), 5 MB limit, server-generated keys, authorized streaming (no public or pre-signed URLs), per-document sharing, integrity hash, audit of care-team views | Local files are **not** cloud storage and not encrypted. The S3 adapter was tested only against a fake client. No malware scanning |

## Known limitations and risks
- Rate limiting is in memory and per process (resets on restart, not shared across servers).
- The reminder trigger is only as reliable as whatever calls it; nothing here deploys a scheduler.
- Documents are streamed through the app (simple and authorized, but bounded by the 5 MB limit and server memory).
- No password reset, account deletion, or MFA. Email verification exists but only works with a real email channel (SES); it has not been tried against real SES (see the README table).
- Files over 5 MB are blocked with a clear message by the browser check and again by the server action; a request larger than the framework's 6 MB body limit is refused by Next.js before the app sees it (its error page is generic, not tested).
- Caregivers and professionals can stop viewing a patient themselves ("Stop viewing"), and patients can remove anyone.
- "Missed" uses a fixed 1-hour window after the scheduled time.
- Server time zone follows each user's last-synced browser zone; a user who never opens the app after setting medicines is treated as UTC (or `DEFAULT_TIME_ZONE`).
