# Browser end-to-end checks

`run.mjs` drives a real browser through sharing, professional access, documents and reminders. It is
optional (it is not part of `npm test`) and needs a **running** app.

Run it from the **repository root**. The script and the server must use the **same** environment, because the script calls the admin and
reminder command-line tools against the same data.

## Windows (PowerShell), local-file storage

```powershell
$env:SESSION_SECRET = (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
$env:CRON_SECRET    = (node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
$env:MEDCLOUD_DATA_DIR = "$PWD\.data-e2e"
$env:APP_BASE_URL   = "http://localhost:3111"
$env:SIGNUP_MAX_UNKNOWN_CLIENT_PER_HOUR = "1000"   # one run creates 5 accounts; `npm start` is production, so without a proxy every visitor shares one bucket of 10 sign-ups/hour. Raise it if you run the suite repeatedly
npm run build
Start-Process powershell -ArgumentList "-NoExit","-Command","npm start -- -p 3111"
# wait for "Ready", then:
npm run e2e
```

It uses your installed Google Chrome. To use another Chromium, set `PLAYWRIGHT_CHROMIUM_PATH`.
Against DynamoDB (emulator or real), also set `DATA_BACKEND=dynamodb`, `DYNAMODB_TABLE`, `AWS_REGION`
(and `DYNAMODB_ENDPOINT` for an emulator) for **both** the server and the script.
Use a throwaway data directory and table: the script creates users such as `pat<timestamp>@example.com`.

## `aws-local.mts`: S3 and SES code paths against local stand-ins

`npm run build`, then `npm run e2e:aws-local` (no environment setup; it starts its own server on port 3112 and its own stand-ins). It drives sign-up email verification, an invitation delivered only by email, document storage through the real S3 client and a reminder through the real SES client.

**This is not AWS.** The stand-ins (`tests/aws-stubs.ts`) understand only the few calls MedCloud makes. It proves request shapes, error handling and app wiring. It says nothing about IAM, bucket policy, encryption at rest, SES sandbox/identity rules, throttling or real delivery. It uses fake credentials and ignores any AWS keys in your shell.
