# Architecture

```
Browser ──▶ Next.js app (server components, Server Actions, 2 route handlers)
              │  src/proxy.ts           optimistic redirect for signed-out visitors
              │  requireUser()          real authentication, on every page and action
              │  getAccess()            who may see which patient (shares), on every page and action
              ▼
        Repository interface ───────────────┬─▶ local-json.ts   (.data/medcloud.json, development)
        src/lib/repository/types.ts         └─▶ dynamodb.ts     (Amazon DynamoDB)
        ObjectStore interface ──────────────┬─▶ local-store.ts  (.data/objects, development)
        src/lib/documents/store.ts          └─▶ s3-store.ts     (private S3 bucket)
        Notifier interface ─────────────────┬─▶ outbox.ts       (simulation: .data/outbox.jsonl)
        src/lib/notify/types.ts             └─▶ ses.ts          (Amazon SES)

Scheduler (cron / EventBridge→Lambda) ─POST /api/cron/reminders (Bearer CRON_SECRET)─▶ runReminders()
CLI: npm run reminders:run, npm run admin
```

Every external dependency sits behind an interface with a local implementation, so the whole system
runs and is tested offline; the cloud adapters are the only parts that need real credentials.

## Roles are relationships, not account types
Every user is the patient of their own data. Other people get access only through a **share**:

| Share | Who | Can | Created by |
|---|---|---|---|
| caregiver | any account | read medicines, schedule, adherence, documents the patient marked as shared | patient invites an email address; invitee accepts |
| professional, `read` | account activated as doctor/pharmacist | the same | same, plus the account must be activated |
| professional, `prescribe` | same | additionally add and edit medicines (marked as prescribed, audited) | patient chooses this when inviting |

* Nobody can pick a professional role. An administrator runs `npm run admin -- invite-professional <email> <doctor|pharmacist>`,
  which prints a single-use code bound to that email. Redeeming it activates the account; it still sees no patient until a patient invites it.
* A caregiver can never be granted `prescribe`: `validateInvite` only ever produces `read` for caregivers, and acceptance copies the stored invitation's permission (tested with forged form values).
* Nobody except the patient can record or undo a dose.
* The authoritative record is the share under the patient's partition; `resolveAccess` (`src/lib/access-core.ts`)
  reads it on every request. Denials for "no such patient" and "not shared with you" are identical.

## Data flow examples
1. **Invitation**: patient submits email → server validates, creates a 256-bit token, stores only its SHA-256, emails the link (or, in
   development, shows it once to the inviter) → invitee signs in with that address → server re-checks token, expiry, status and email →
   atomically marks the invitation used → creates the share → writes an audit event.
2. **Prescription**: professional submits the form with a `patientId` → server derives access from the stored share (the form's id is only a claim)
   → validates → writes the medicine under the **patient's** id with `source: professional` and the prescriber → writes an audit event with before→after.
3. **Reminder run**: scheduler calls the endpoint → worker lists users with reminder settings → for each, computes "now" in the user's stored zone →
   finds due, unrecorded doses of current medicines → atomically *claims* a notification record keyed by kind, patient, medicine, date and time → sends →
   marks sent or failed (retried up to 3 times on later runs). Caregivers are alerted only for patients who enabled it for them, only after the
   patient's chosen delay, and the message contains no medicine name or dose.
4. **Document download**: request → authenticate → resolve access to the document's owner → document must exist and (if not the owner) be shared →
   read bytes → verify SHA-256 → stream with `nosniff`, `no-store`, and a sandboxing CSP. Every denial is the same 404.

## DynamoDB design (single table, on-demand)
All keys start with a partition the caller already owns, so queries cannot return another user's items.

| pk | sk | item |
|---|---|---|
| `USER#<id>` | `PROFILE`, `MED#<id>`, `DOSE#<date>#<time>#<medId>`, `SHARE#<kind>#<grantee>`, `INVITE#<id>`, `AUDIT#<iso>#<id>`, `DOC#<id>` | patient data |
| `EMAIL#<email>` | `EMAIL` | unique-email lock |
| `INVITE#<sha256>` | `INVITE` | token → invitation lookup |
| `GRANTEE#<id>` | `SHARE#<patient>#<kind>` | discovery copy for "shared with me" (never used for authorization) |
| `REMINDERS` | `USER#<id>` | work list for the reminder worker (no table scan) |
| `NOTIF#<recipient>#<date>` | `<dedupe key>` | delivery status |
| `PROCODE#<sha256>` | `CODE` | single-use professional activation code |

No scans and no transactions. Uniqueness and single-use rules rely on conditional writes.

## Security boundaries
* **Server only**: password hashes, session secret, `CRON_SECRET`, AWS credentials, SES/S3 clients. Client components receive only the `SafeUser` shape.
* **Authentication**: bcrypt; HS256 JWT in an `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookie; sign-in is rate limited.
* **CSRF**: Server Actions use Next.js's Origin/Host check plus `SameSite=Lax`; the only state-changing route handler (cron) uses a bearer secret and ignores cookies; document routes are GET-only.
* **Headers**: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` (invitation links carry a secret), restrictive `Permissions-Policy`.
* **Logging**: only error codes and counts; never names, emails, medicines, tokens or provider messages (tested in `tests/reminders.test.ts`).
* **Audit**: sharing changes, consent changes, prescriptions, edits to prescribed medicines, document sharing and care-team document views are recorded per patient and shown to the patient.
* **Not covered**: malware scanning, MFA, brute-force protection beyond the in-memory limiter, encryption of the local development files.

## Local-only vs. real services
| Capability | Locally verified | Real AWS |
|---|---|---|
| DynamoDB repository | contract tests + browser suite on dynalite | **untested** (credentials, IAM, latency) |
| S3 document store | unit tests with a fake client | **untested** |
| SES email | unit tests with a fake client; simulated outbox | **untested** (needs a verified sender) |
| EventBridge → Lambda trigger | endpoint tested; `infra/lambda/invoke-reminders.mjs` is an unexecuted sample | **not deployed, untested** |
