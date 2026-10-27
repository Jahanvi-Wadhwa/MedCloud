# Deployment guide (manual, for later)

**Nothing in this repository creates, deploys or changes AWS resources, and nothing here has been run
against a real AWS account.** Follow this only after you have confirmed with your instructor that your
AWS Academy environment allows it, that you understand what each service costs, and that the account
is suitable (an Academy sandbox is temporary: credentials and resources disappear when the lab ends).
Never paste AWS keys into chat, issues or Git.

## 0. What you can do for free, today
Everything works locally with no AWS account: local-file data, local document folder, simulated email.
The DynamoDB code is tested against an emulator (`npm test`, `npm run e2e`). See the README.

## 1. Decide what you actually need
| Component | Needed for | Cost note (check current pricing yourself) |
|---|---|---|
| Host for the Next.js app (EC2 instance, or your own machine) | running the app | an EC2 instance is billed while running; stop it when idle |
| DynamoDB table (on-demand) | cloud data | pay per request; idle cost is near zero but storage is billed |
| S3 bucket | cloud documents | optional; storage and requests billed |
| SES | real email | optional; sandbox accounts can only email verified addresses |
| EventBridge Scheduler + Lambda | scheduled reminders | optional; a plain `crontab` on the host does the same job |

Skip anything you don't need. Avoid NAT gateways and load balancers; they cost money even when idle.

## 2. DynamoDB table
Console: create table `medcloud`, partition key `pk` (String), sort key `sk` (String), on-demand capacity.
Or `npm run db:create-table` with `DYNAMODB_TABLE`, `AWS_REGION` and credentials set. Safe to re-run.
Set `DATA_BACKEND=dynamodb`, `DYNAMODB_TABLE`, `AWS_REGION`.

## 3. Private S3 bucket (optional)
1. Create a bucket with **Block all public access = on** (all four options), default encryption on.
2. Set `DOCUMENT_STORE=s3`, `S3_BUCKET`, `AWS_REGION`.
3. The app uploads with server-side encryption and no ACL, and streams downloads after checking permissions, so the bucket needs no public policy and no CORS.

## 4. Credentials and least privilege
Use an **instance role** (on EC2 attach it to the instance; AWS Academy usually provides `LabInstanceProfile`) so no keys live on the server.
In a normal AWS account, grant only what `infra/iam-policy.json` lists: DynamoDB item operations on the one table, and optionally S3 object operations
on the one bucket and `ses:SendEmail` for the one verified sender. Academy roles cannot usually be edited; that is a platform limit, not a reason to widen anything yourself.

## 5. Email (optional)
Verify a sender in SES, set `NOTIFY_CHANNEL=ses`, `EMAIL_FROM`, `AWS_REGION`, and `APP_BASE_URL` to the public URL of the app (invitation and alert links use it).
In the SES sandbox you can only send to verified addresses. Without this, the app stays in simulation mode and says so on the Reminders page.

## 6. Run the app on a host
```bash
git clone https://github.com/Jahanvi-Wadhwa/MedCloud.git && cd MedCloud
npm ci
# create .env.production from .env.example: SESSION_SECRET, CRON_SECRET, DATA_BACKEND, ...
npm run build
npm start            # port 3000
```
Use HTTPS in front of it for anything real. If you serve plain `http://` for a classroom demo, set `COOKIE_SECURE=false` (otherwise sign-in silently fails) and understand that traffic is unencrypted.

## 7. Scheduled reminders
The worker is triggered by an authenticated request: `POST <APP_BASE_URL>/api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>`. The endpoint is disabled unless `CRON_SECRET` has at least 32 characters.
* Simplest: a crontab line on the same host, every 5 minutes: `*/5 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/reminders`.
* One host, no cron: `npm run reminders:watch` keeps one process running that calls the worker immediately and then every `REMINDER_INTERVAL_SECONDS` (default 300, clamped to 60-3600), never overlapping runs, surviving a failed run, and stopping cleanly on Ctrl+C or SIGTERM. It logs counts and codes only. Run it under `systemd` or `pm2` so it restarts. Use it with `DATA_BACKEND=dynamodb`: the local-file backend is not safe for two processes (the web server and the watcher) writing at once. Tested locally (the loop, and a manual start/stop); not tested as a service on a real host.
* Optional: an EventBridge rule invoking `infra/lambda/invoke-reminders.mjs`. The sample's call to the endpoint is tested locally (`tests/aws-boundaries.test.ts`), but nothing has been deployed: EventBridge, the Lambda, its network path and secret storage are untested. Keep the secret in Secrets Manager or SSM, not plain environment text.

Reminders are sent within 2 hours of the scheduled time, so a 5-minute interval is plenty; running more often is harmless (every notification is deduplicated).

## 8. Create a professional account
There is no web page for this on purpose. On the server (with the same environment variables as the app):
`npm run admin -- invite-professional doctor@example.com doctor` prints a single-use code. Give it privately to that person; they sign up with that email and open `/professional/activate`.

## 9. Before you rely on it
- [ ] Table exists, app shows "Amazon DynamoDB" on the Today page.
- [ ] Sign up, add a medicine, reload, confirm the item appears in the table.
- [ ] Invite a second account as caregiver and check it can only read.
- [ ] If using S3: upload, view, delete a document; confirm the bucket is not public.
- [ ] If using SES: trigger a reminder and confirm it arrives (this is the first time email is truly tested).
- [ ] Stop or delete resources you no longer need.

## What is tested, and how (read before trusting any AWS claim)
| Piece | Verified by | Not verified |
|---|---|---|
| DynamoDB repository | repository contract suite against the **dynalite emulator** (and browser suite) | real DynamoDB: IAM, throttling, billing, consistency under load |
| S3 document store | the **real AWS SDK client against a local stand-in** (`tests/aws-boundaries.test.ts`): signed requests, `AES256` header, no ACL, NoSuchKey/AccessDenied mapping, key checks | a real bucket: IAM, Block Public Access, encryption at rest, real errors |
| SES email | the **real AWS SDK client against a local stand-in**: request shape, error-to-code mapping, reminder worker retries and no duplicates | real delivery, sender verification, sandbox limits, bounce handling |
| Scheduled reminders | Lambda sample -> `/api/cron/reminders` -> worker, all local | EventBridge Scheduler, a deployed Lambda, networking and secrets handling |
Run `npm run config:check` before pointing the app at AWS. It is offline: it looks at your environment values only and cannot tell whether AWS will accept them.
Emulator endpoints (`DYNAMODB_ENDPOINT`, `S3_ENDPOINT`, `SES_ENDPOINT`) exist for local stand-ins only. Never set them against real AWS.
