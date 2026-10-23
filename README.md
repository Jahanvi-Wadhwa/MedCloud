# MedCloud

MedCloud is a medicine management and reminder web app built for the UCS531 cloud-computing assignment. Users create an account, add their medicines with dose times, record each dose as taken or skipped, and review their history. Data can be stored in **Amazon DynamoDB**.

> MedCloud records what you enter. It does not give medical advice.

## Features

- **Accounts**: sign up, sign in, sign out; passwords hashed with bcrypt; signed, HTTP-only session cookie (7 days); sign-in rate limiting.
- **Authorization**: every page and server action re-checks the session, and every data call is scoped to the signed-in user (see [Security](#security)).
- **Medicines**: add, view, edit, delete (with confirmation); name, dosage, instructions, notes, frequency, dose times, start and end date; search and filter by status.
- **Today dashboard**: today's doses, coming-up doses, 7-day adherence, empty states.
- **Dose tracking**: mark taken / skipped, undo; one record per dose (no duplicates); timestamps recorded.
- **History**: last 7/14/30 days, filter by medicine and status, adherence summary, past doses can be corrected for 30 days.
- **In-app reminders**: a banner when a dose is due and optional browser notifications. **These only work while MedCloud is open in a browser tab.** There is no background push, email or SMS (see [Not implemented](#not-implemented)).
- Time-zone aware (uses the browser's time zone), responsive layout, keyboard and screen-reader friendly forms.

## Tech stack

Next.js 16 (App Router, Server Actions), React 19, TypeScript, Tailwind CSS 4, `jose` (JWT sessions), `bcryptjs`, AWS SDK v3 (`@aws-sdk/lib-dynamodb`). Tests use Node's built-in test runner with `tsx`; `dynalite` is a dev-only DynamoDB emulator.

## Architecture

```
Browser ──HTTPS/HTTP──▶ Next.js server (EC2 or your laptop)
                          │  proxy.ts      redirects visitors without a valid session
                          │  pages/actions requireUser() → userId on every request
                          ▼
                    Repository interface  (src/lib/repository/types.ts)
                     ├─ local-json.ts   .data/medcloud.json   (development only, NOT cloud)
                     └─ dynamodb.ts     Amazon DynamoDB       (DATA_BACKEND=dynamodb)
```

The UI and business logic never talk to a database directly; they use the `Repository` interface, so the storage backend is a single environment variable. The active backend is shown at the bottom of the Today page, so you always know where your data lives.

### DynamoDB design (single table, on-demand billing)

| pk | sk | item |
|---|---|---|
| `USER#<id>` | `PROFILE` | user (name, email, bcrypt hash) |
| `USER#<id>` | `MED#<medicineId>` | medicine |
| `USER#<id>` | `DOSE#<date>#<HH:mm>#<medicineId>` | recorded dose |
| `EMAIL#<lowercase email>` | `EMAIL` | `{ userId }`, a conditional write makes emails unique |

All of a user's data shares one partition key, so a query can only ever return that user's items. A dose's sort key is deterministic, so recording the same dose twice replaces it instead of creating a duplicate, and a date range is a single `BETWEEN` query. No scans, no indexes, no transactions.

## Run locally

Requires Node.js 20.9+ (tested on 22) and npm.

```bash
git clone https://github.com/Jahanvi-Wadhwa/MedCloud.git
cd MedCloud
npm install
cp .env.example .env.local        # then set SESSION_SECRET (openssl rand -hex 32)
npm run dev                       # http://localhost:3000
```

With the default `DATA_BACKEND=local`, data is stored in `.data/medcloud.json` (git-ignored). This is for development and is **not** AWS.

### Environment variables

See [`.env.example`](.env.example). `.env.local` is git-ignored; never commit it.

| Variable | Required | Purpose |
|---|---|---|
| `SESSION_SECRET` | yes | ≥ 32 random characters, signs session cookies |
| `DATA_BACKEND` | no | `local` (default) or `dynamodb` |
| `DYNAMODB_TABLE`, `AWS_REGION` | for `dynamodb` | table name and region |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | local dev only | temporary AWS Academy keys; on EC2 the instance role supplies credentials |
| `DEFAULT_TIME_ZONE` | no | fallback IANA zone before the browser reports one |
| `COOKIE_SECURE` | no | set `false` only when serving over plain `http://` |
| `DYNAMODB_ENDPOINT` | no | emulator only, never for real AWS |

## Tests and checks

```bash
npm test          # 36 tests: scheduling, validation, repository contract (local file + DynamoDB emulator)
npm run lint
npm run typecheck
npm run build
```

The repository contract suite runs the same assertions (ownership isolation, duplicate-email, dose upsert/undo, cascading delete, date ranges) against both backends. The DynamoDB run uses the real AWS SDK against the in-process `dynalite` emulator, so it validates the key design and queries without needing AWS access.

## AWS Academy setup guide

AWS Academy Learner Lab gives a temporary account with a pre-made `LabRole`. You usually cannot create IAM roles, and credentials expire when the lab stops, so this guide uses only DynamoDB (and optionally EC2). Both are inexpensive; there are no NAT gateways, load balancers or other always-on paid resources.

### 1. Create the DynamoDB table

Pick one:

- **Console**: DynamoDB → Create table → name `medcloud`, partition key `pk` (String), sort key `sk` (String), **Capacity mode: On-demand**.
- **Script** (uses your current credentials): `DYNAMODB_TABLE=medcloud AWS_REGION=us-east-1 npm run db:create-table`
- **CLI**: `aws dynamodb create-table --table-name medcloud --billing-mode PAY_PER_REQUEST --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE`

### 2. Option A: run on your laptop against the real table

In the lab page choose **AWS Details → Show** next to *AWS CLI*, and copy the three values into `.env.local` (this file is git-ignored):

```
DATA_BACKEND=dynamodb
DYNAMODB_TABLE=medcloud
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_SESSION_TOKEN=...
SESSION_SECRET=...
```

Run `npm run dev`. The Today page should say *Storage: Amazon DynamoDB table "medcloud"*. The keys expire when the lab ends; paste fresh ones next session.

### 3. Option B: deploy on EC2

1. EC2 → Launch instance: Amazon Linux 2023, `t3.micro`, **IAM instance profile `LabInstanceProfile`** (it supplies AWS credentials, so no keys are stored on the server). Security group: allow inbound TCP 22 from your IP and TCP 3000 (or 80) from anywhere.
2. SSH in and install Node 22 and git:
   ```bash
   sudo dnf install -y git nodejs22 nodejs22-npm   # if the package isn't found, use nodejs20 / nodejs20-npm
   ```
3. Get the code and configure it:
   ```bash
   git clone https://github.com/Jahanvi-Wadhwa/MedCloud.git && cd MedCloud
   npm ci
   cat > .env.production <<EOF
   DATA_BACKEND=dynamodb
   DYNAMODB_TABLE=medcloud
   AWS_REGION=us-east-1
   SESSION_SECRET=$(openssl rand -hex 32)
   COOKIE_SECURE=false
   EOF
   ```
   `COOKIE_SECURE=false` is needed only because a plain `http://<ec2-ip>:3000` demo has no HTTPS; browsers reject Secure cookies on http. Remove it if you put HTTPS in front.
4. Build and start: `npm run build && npm start` (add `-- -p 80` with `sudo` for port 80, or keep 3000). To keep it running after you log out: `sudo npm i -g pm2 && pm2 start npm --name medcloud -- start`.
5. Open `http://<EC2 public IP>:3000`, sign up, add a medicine, then check **DynamoDB → Tables → medcloud → Explore items** to see your data.

Stop the EC2 instance when you are done; the lab also stops resources when it ends. The table has no cost while idle.

### Least-privilege IAM

[`infra/iam-policy.json`](infra/iam-policy.json) lists the only DynamoDB actions the app uses, scoped to the one table. In Learner Lab you cannot attach custom policies to `LabRole`; in a normal AWS account, attach this policy to the instance role instead of broad access.

## Security

- Passwords: bcrypt hashes, 72-byte limit enforced rather than silently truncated; timing-equalised checks for unknown emails; sign-in attempts are rate limited (in memory, per server process).
- Sessions: signed HS256 JWT in an `HttpOnly`, `SameSite=Lax` cookie, `Secure` in production.
- Authorization: `proxy.ts` redirects visitors without a valid session (optimistic check only). The real checks are `requireUser()` in every protected page and server action, plus a `userId` on every repository call. Medicine and dose actions re-validate the id, date and time against the user's own medicines, so a forged request can't write another user's data.
- Secrets: nothing is hardcoded. `.env*` is git-ignored except `.env.example`. AWS credentials come from the environment or an IAM role.

## Not implemented

- **Background reminders** (EventBridge + Lambda + SNS email/SMS). Not built: it needs resources and permissions that are unreliable in Learner Lab (SNS subscriptions need confirmation, Lambda roles can't be created), and it could not be tested here. In-app reminders work only while the app is open.
- Password reset, email verification, account deletion, multiple profiles.
- Rate limiting is per process, so it resets on restart and isn't shared across multiple instances.

## Verification status

| Item | Status |
|---|---|
| Lint, type-check, production build | passing |
| 36 unit and contract tests (incl. DynamoDB via emulator) | passing |
| Browser end-to-end run (sign-up, CRUD, doses, isolation, persistence, mobile width) | passing on both the local-file backend and the DynamoDB emulator |
| Connection to a **real** AWS account / table | **not verified.** No AWS credentials were available while building. Follow the setup guide to verify. |
| Deployment on EC2 | **not performed** |

## Project structure

```
src/app/(app)/     Today, Medicines (list/new/detail/edit), History
src/app/(auth)/    sign-in, get-started
src/components/    AppShell, reminders, forms, dose controls
src/lib/           auth, scheduling logic, validation, repository (local + DynamoDB)
scripts/           create-table.mjs
infra/             iam-policy.json
tests/             node:test suites
```

## License

Educational use.
