# Requirements audit

Status of the six original requirements, verified against the code. Updated at the end of each phase.
"Locally verified" means automated tests and/or browser runs against the local-file repository and the
DynamoDB **emulator**. Nothing here has been run against a real AWS account.

| # | Requirement | Status at start of this work | Gap |
|---|---|---|---|
| 1 | Patient app: medicines, dosages, schedules | **Implemented** (CRUD, times, start/end, instructions, notes) | none |
| 2 | Automated reminders via push/email/SMS | **Partial**: in-app banner and browser alerts only while a tab is open | no background delivery; user time zone only in a cookie |
| 3 | Adherence dashboard: taken / missed / skipped | **Partial**: 7-day percent and per-day history | no explicit taken/missed/skipped/upcoming breakdown; no per-medicine adherence |
| 4 | Caregiver/family sharing and alerts | **Missing** | no relationships, invitations, caregiver view, or alerts |
| 5 | Doctor/pharmacist dashboard, remote prescription updates | **Missing** | no professional role, authorization model, audit trail |
| 6 | Secure storage for prescriptions and reports | **Missing** | no document model or storage |

## Existing limitations and risks found
- Sign-in rate limiting is in memory, per process (resets on restart, not shared across servers).
- Only one account type; every authorization check is "is this my own userId".
- The user's time zone lives only in a browser cookie, so a server job cannot know it.
- No security response headers configured.
- CSRF: Server Actions are protected by Next.js's built-in Origin/Host comparison; the session cookie is `SameSite=Lax`.
- The repository interface has no concept of relationships, audit records, documents or notification state.
