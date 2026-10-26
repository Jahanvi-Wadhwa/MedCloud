# MedCloud security review

Date: 2026-10-26. Branch: `feature/care-team-reminders-documents`, commit `60a2461`.
Scope: read-only review. No application code was changed, nothing was deployed, no AWS was contacted, no dependency was installed.

## Read this first: how independent is this review?
**It is not independent.** The sub-agent reviewer hit a usage limit twice and returned nothing, so this review was done in the main session by the same assistant that wrote most of the code. It reads the code only. It did not run a live attack, a fuzzer or a penetration test. Treat it as a careful self-review, and get a second reviewer (a person, or a fresh agent session) before relying on it.

## Summary
| Severity | Confirmed | Potential |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 2 (M1, M2) | 1 (M3) |
| Low | 7 | 1 (L7) |
| Informational | 6 | — |

"Confirmed" means the flaw is visible in the code as written. "Potential" means it depends on deployment, a failure at the wrong moment, or an assumption I could not test. I found no way for one patient to read or change another patient's data without a share, and no way to become a professional without an admin-issued code.

## Checks run
- `npm audit --omit=dev`: 0 vulnerabilities (this queries the npm registry and installs nothing).
- `tsx --test tests/sharing tests/prescribing tests/documents tests/reminders`: 64 tests, 64 pass. The tests cover the access rules, invitation rules, prescribing authorization, upload validation, path traversal and the reminder worker.
- Pattern search for `dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML`, `child_process` and `exec(` in `src/` and `scripts/`: no matches.
- Tracked files: only `.env.example` among env files. `.env*` and `.data/` are git-ignored. A search of git history for a non-empty `SESSION_SECRET=` value found nothing.

## Fix status (updated after the M1 and M2 work; not yet committed)
- **M1: fixed in code, tested on the DynamoDB emulator and the local file.** Not tested against real AWS. Revoke is still two separate writes and is **not** claimed to be atomic. What changed: `/shared` now confirms every entry against the authoritative record (`listActiveGrants`), and `revokeShare` can be retried to finish a half-done revoke (it rewrites the stale copy instead of reporting "nothing to do"). Tests: `tests/share-revocation.test.ts`.
- **M2: partly fixed.** Done: sign-up throttling; verification groundwork; no invitation emails or reminders to unconfirmed addresses when a real email channel is configured; fixed invitation subject; per-mailbox invitation cap. **Still unavailable:** actually delivering verification emails needs SES (`NOTIFY_CHANNEL=ses`, verified sender), which has not been set up or tested. With the local outbox nothing is ever marked verified, and nothing that could mislead is shown. Tests: `tests/signup-verification.test.ts`.
- **Follow-up review concerns 1–3 (fixed in code, not committed):** (1) sign-up throttling no longer trusts the first `X-Forwarded-For` entry: it uses `TRUSTED_PROXY_HOPS` and the entry that many places from the end, and fails closed in production when the client is unknown; (2) the limiter is bounded per key namespace with least-used eviction and no clear-all, and the overall sign-up ceiling has its own namespace; (3) the per-mailbox invitation quota is reserved first and given back for duplicates and failures. Tests: `tests/limiter.test.ts`, `tests/signup-limit.test.ts`, `tests/invite-quota.test.ts`. Not verified against a real proxy. `src/lib/auth/rate-limit.ts` (sign-in lockouts) still clears its whole map above 10,000 keys; that is unchanged.
- Not touched: M3 and all Low and Informational findings. Sign-up throttling is in memory per process (M3), and the per-client part relies on `X-Forwarded-For` from a proxy you control.

## Findings

### Medium

**M1. A revoked caregiver or professional can keep seeing the patient in "Shared with me" if the second revoke write fails. (Confirmed logic; the failure itself not reproduced)**
- Where: `src/lib/repository/dynamodb.ts:366-390` (`revokeShare`), same pattern in `setShareAlert` (`:392-420`); `src/app/(app)/shared/page.tsx:16-28`.
- What happens: revoking writes the authoritative share (`USER#patient / SHARE#…`) first, then rewrites the discovery copy (`GRANTEE#grantee / SHARE#…`) in a second, separate call. If the second call fails (throttling, timeout), the action errors, but a retry cannot repair it: the first update has a condition `status = active`, which now fails, so `revokeShare` returns `null` and never rewrites the copy. The copy then stays `active` permanently.
- Impact: the detail pages and the document route re-check the authoritative record, so they deny correctly. But `/shared` trusts the copy and shows the patient's name and a 7-day adherence summary (taken/missed/skipped counts) to someone whose access was revoked. That is a leak of health-related data after the patient believed access was removed. The local file backend is not affected (single write).
- Fix: (1) In `/shared/page.tsx`, confirm each row with `getShare(s.patientId, user.id, s.kind)` and require `status === "active"` before reading anything. (2) In `revokeShare` and `setShareAlert`, when the conditional update fails, still re-read the authoritative share and rewrite the copy from it, so a retry heals. (3) Better: use one `TransactWriteItems` for both writes.

**M2. Email abuse: no email verification, no sign-up limit, user-controlled text in outgoing mail. (Confirmed absence of controls; abuse depends on SES being enabled)**
- Where: `src/lib/auth/actions.ts:signUp` (no verification, no throttle); `src/lib/sharing/actions.ts:92-96` (invitation subject and body contain the inviter's chosen `user.name`, up to 80 characters); `src/lib/limiter.ts` (limit is per user id, in memory).
- Impact: anyone can create unlimited accounts with any email address, then send 10 invitation emails per hour per account to arbitrary recipients, with attacker-chosen wording in the subject ("<name> invited you…"). Once `NOTIFY_CHANNEL=ses` is on, this is a phishing and spam channel sent from the project's verified sender, which can damage the SES sender reputation or get the account suspended. The same missing verification lets someone register another person's email address first (pre-squatting) and then switch on reminder emails that go to that address. Daily caps (12 per recipient) limit but do not remove this.
- Fix: verify email ownership before the account can send invitations or enable reminders; rate-limit sign-up and invitations by client IP as well as user, in shared storage; use a fixed subject ("You have an invitation on MedCloud") and quote the inviter's name only in the body; add a per-recipient daily cap for invitations.

**M3. Rate limiting is in memory and per process; sign-in lockout is keyed on email only. (Potential in deployment; lockout DoS confirmed)**
- Where: `src/lib/auth/rate-limit.ts`, `src/lib/limiter.ts`.
- Impact: with more than one server instance, a serverless host, or any restart, counters reset or split, so the sign-in (5 per 15 minutes), activation-code (5 per hour), invite, upload and download limits are weaker than they look. Separately, because the key is only the email, anyone who knows an email address can lock that person out of sign-in for 15 minutes by sending 5 wrong passwords, repeatedly. The code documents the in-memory limitation but not the lockout.
- Fix: keep counters in DynamoDB (atomic counter with TTL) or an edge/WAF rate rule; key sign-in on email plus client IP, and add a separate high ceiling per IP.

### Low

**L1. Sessions are stateless and cannot be revoked. (Confirmed)**
`src/lib/auth/session.ts`. A 7-day HS256 JWT holds only the user id. Signing out deletes the cookie, but a copied token stays valid until it expires, and there is no password change or reset to cut it off. Claims have no `iss` or `aud`. `secure` is off unless `NODE_ENV=production` or `COOKIE_SECURE=true`, which is fine for the documented HTTP demo but must not be used for a real deployment.
Fix: store a per-user `sessionVersion` (checked in `getCurrentUser`) and bump it on sign-out-everywhere or password change; shorten the lifetime; set `iss`/`aud`.

**L2. Account and relationship enumeration. (Confirmed, accepted trade-off)**
`signUp` returns "An account with this email already exists" (`actions.ts`), and `inviteAction` returns "That person already has access" (`sharing/actions.ts:62`). The second is visible only to a signed-in inviter. The sign-in path itself is uniform and timing-equalised (good).
Fix: if enumeration matters, send a neutral "check your email" response and handle the duplicate by email.

**L3. Malformed invitation token returns a server error. (Confirmed)**
`src/app/(app)/invite/[token]/page.tsx:15,40,43` calls `decodeURIComponent` on the path segment without a try/catch, so a token such as `%E0%A4%A` throws a `URIError` and shows the generic error page. No data is exposed. Fix: wrap it and treat failure as an invalid invitation.

**L4. A prescriber sees the patient's private notes. (Confirmed)**
`src/app/(app)/shared/[patientId]/medicines/[id]/edit/page.tsx` passes `notes: m.notes` into the form, and `prescribeAction` overwrites `notes` with whatever the form sends. The read-only shared page deliberately hides notes, so the prescribe form is inconsistent with that. Impact is limited to professionals the patient explicitly allowed to prescribe.
Fix: do not render `notes` in the professional form and keep the stored value on the server when a prescriber saves.

**L5. Development data files use default permissions. (Confirmed, development only)**
`src/lib/repository/local-json.ts:76` writes `db.json` (password hashes, share records) without a restrictive mode, and the outbox (`.data/outbox.jsonl`) contains invitation links with live tokens. Both are in the git-ignored `.data/`. Fix: write with mode `0o600`; document that the outbox holds secrets.

**L6. Professional activation is not atomic and there is no way to remove it. (Confirmed)**
`src/lib/professional/actions.ts:30-33` consumes the code and then updates the user in a second step. A failure between them burns the code without activating the account (admin must issue a new one). `scripts/admin.ts` has no command to revoke professional status or list issued codes. Fix: do both in one transaction, or make `consumeProfessionalCode` idempotent for the same user; add `revoke-professional`.

**L7. Upload validation checks only the first bytes. (Potential)**
`src/lib/documents/validation.ts`. A file that starts with `%PDF-`, a PNG or a JPEG signature is accepted, even if it carries embedded scripts or trailing data, and nothing scans for malware. Mitigations that are present and good: the served type is the sniffed one, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, server-generated keys, owner-only upload, 5 MB limit. Residual risk is a malicious PDF opened in a viewer by a care-team member. Fix: add malware scanning before sharing is allowed (for example S3 + a scanner), or serve shared documents as attachments only.

**L8. The invitation token is copied into the sign-in URL. (Confirmed)**
`src/proxy.ts:35-38`: an unauthenticated visit to `/invite/<token>` redirects to `/sign-in?next=/invite/<token>`, so the secret appears in that URL, in browser history and in any request log. `Referrer-Policy: no-referrer` stops it leaking to other sites. The token is single-use, bound to one email address and expires in 7 days, which limits the damage. Fix: keep the return path in a short-lived HttpOnly cookie instead of the query string, and scrub tokens from access logs.

### Informational
- **I1. No Content-Security-Policy or HSTS on HTML pages.** `next.config.ts` sets `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` and `Permissions-Policy` only. React escapes all output and no raw HTML sinks were found, so XSS risk is low, but a CSP would be defence in depth. HSTS belongs on the real host or CDN.
- **I2. CSRF.** Mutations are Next.js Server Actions (framework origin check) with a `SameSite=Lax` cookie. The only API routes are `GET /api/documents/...` (read, with an audit-log write for non-owners) and `POST /api/cron/reminders` (Bearer secret, not cookie-based). No state-changing GET was found. Not tested with a live cross-origin request. Behind a reverse proxy that rewrites `Host`, set `serverActions.allowedOrigins` deliberately rather than loosening the check.
- **I3. Cron endpoint.** Disabled below a 32-character secret, constant-time comparison, no user data in the response or logs. Not rate-limited; protect it at the network layer.
- **I4. Passwords.** bcrypt cost 12, 72-byte limit enforced, uniform sign-in error, dummy hash for unknown accounts. Minimum length 8 with no breached-password check.
- **I5. Dependencies.** `npm audit` is clean today; that can change. Run it in CI.
- **I6. Controls that held up under review** (read in code and covered by tests):
  - every server action calls `requireUser()`; every patient lookup is scoped to the signed-in user's id or to an id confirmed by `resolveAccess` from the authoritative share record;
  - `resolveAccess` returns one denial for "no such patient" and "not shared";
  - the professional flag is read from the database and set only by an admin-issued, email-bound, single-use, expiring code (hash stored);
  - invitation tokens are 256-bit random, hashed at rest, email-bound, expire in 7 days, and are accepted atomically (one acceptor wins);
  - caregivers are read-only everywhere (the dose and medicine actions only ever act on `user.id`);
  - prescribing re-derives permission on every call and audits before/after;
  - documents have no public or presigned URL; the route authorizes per request, verifies a SHA-256, and returns the same 404 for every denial; storage keys are server-built and regex-checked, with a path-containment check locally;
  - DynamoDB keys use fixed prefixes and no scans, so a user-supplied id cannot reach another user's partition;
  - logs carry codes and counts only.

## What could not be verified
- Anything against **real AWS**: DynamoDB conditional-write behaviour under throttling (M1's failure path), IAM policy sufficiency, S3 bucket settings (Block Public Access, encryption), SES behaviour, EventBridge scheduling.
- **Live attack testing**: no real cross-site request, no malformed multipart uploads, no concurrent acceptance race, no timing measurements.
- A real **browser** check of the `Content-Security-Policy: sandbox` effect on inline PDF viewing.
- Production configuration (TLS, `COOKIE_SECURE`, `APP_BASE_URL`, reverse proxy headers, log retention): none of it exists yet.

## Where to resume
Read and checked: `src/lib/auth/*`, `src/proxy.ts`, `next.config.ts`, `src/lib/access*.ts`, `src/lib/sharing/*`, `src/lib/professional/*`, `src/lib/prescribing/*`, `src/lib/documents/*`, the documents route, the cron route, `src/lib/reminders/*`, `src/lib/notify/*`, `scripts/admin.ts`, the invite page, the shared pages, the medicine actions, DynamoDB key layout and the share/code/document sections of `dynamodb.ts`.

**Not read, so not reviewed:** `src/components/**` (client forms, `DoseRow`), `src/app/(app)/{documents,history,dashboard,settings}` pages, `src/lib/medicines/validation.ts` beyond the first lines, `src/lib/schedule.ts` and `src/lib/dates.ts`, the rest of `local-json.ts` and `dynamodb.ts` (users, medicines, doses, notifications), `scripts/create-table.mjs`, `infra/iam-policy.json` and `e2e/run.mjs`. Resume with those, starting with the client components and the documents page.

Fixes were not made in this step, as requested. Suggested order: M1, M2, L3, L4, M3, then the rest.
