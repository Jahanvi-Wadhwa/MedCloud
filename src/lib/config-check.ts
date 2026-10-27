// Offline configuration checker. It only LOOKS at environment values: it makes no network call, never
// contacts AWS, and never prints a secret (only whether a value is present, long enough, or sane).
export type Level = "error" | "warn" | "info" | "ok";
export interface Finding {
  level: Level;
  area: string;
  message: string;
}

type Env = Record<string, string | undefined>;
const MIN_SECRET = 32;

export function checkConfig(env: Env): Finding[] {
  const out: Finding[] = [];
  const add = (level: Level, area: string, message: string) => out.push({ level, area, message });
  const has = (k: string) => Boolean(env[k]?.trim());
  const region = env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim();
  const production = env.NODE_ENV === "production";

  // Sessions
  if (!has("SESSION_SECRET")) add("error", "session", "SESSION_SECRET is not set. Sign-in cannot work.");
  else if ((env.SESSION_SECRET as string).length < MIN_SECRET) add("error", "session", `SESSION_SECRET is shorter than ${MIN_SECRET} characters.`);
  else add("ok", "session", "SESSION_SECRET is set and long enough.");

  // Data
  const backend = env.DATA_BACKEND?.trim() || "local";
  if (backend === "local") {
    add("info", "data", "DATA_BACKEND=local: data is kept in a file on this machine (development storage, not DynamoDB).");
  } else if (backend === "dynamodb") {
    if (!has("DYNAMODB_TABLE")) add("error", "data", 'DATA_BACKEND="dynamodb" needs DYNAMODB_TABLE.');
    if (!region) add("error", "data", 'DATA_BACKEND="dynamodb" needs AWS_REGION.');
    if (has("DYNAMODB_ENDPOINT")) add("warn", "data", "DYNAMODB_ENDPOINT is set: this targets an emulator, not real AWS. Remove it for AWS.");
    else add("info", "data", "DynamoDB against real AWS has not been tested by this project. Use a throwaway table first.");
  } else {
    add("error", "data", `Unknown DATA_BACKEND "${backend}". Use "local" or "dynamodb".`);
  }

  // Documents
  const store = env.DOCUMENT_STORE?.trim() || "local";
  if (store === "local") {
    add("info", "documents", "DOCUMENT_STORE=local: files are kept in a folder on this machine (not cloud storage, not encrypted).");
  } else if (store === "s3") {
    if (!has("S3_BUCKET")) add("error", "documents", 'DOCUMENT_STORE="s3" needs S3_BUCKET.');
    if (!region) add("error", "documents", 'DOCUMENT_STORE="s3" needs AWS_REGION.');
    if (has("S3_ENDPOINT")) add("warn", "documents", "S3_ENDPOINT is set: this targets an emulator, not real S3. Remove it for AWS.");
    else add("info", "documents", "S3 against real AWS has not been tested by this project. The bucket must have Block Public Access on.");
  } else {
    add("error", "documents", `Unknown DOCUMENT_STORE "${store}". Use "local" or "s3".`);
  }

  // Email
  const channel = env.NOTIFY_CHANNEL?.trim() || "outbox";
  if (channel === "outbox") {
    add("info", "email", "NOTIFY_CHANNEL=outbox: emails are SIMULATED and nobody receives them. Email verification cannot complete.");
  } else if (channel === "ses") {
    if (!has("EMAIL_FROM")) add("error", "email", 'NOTIFY_CHANNEL="ses" needs EMAIL_FROM (an address or domain verified in SES).');
    if (!region) add("error", "email", 'NOTIFY_CHANNEL="ses" needs AWS_REGION.');
    if (has("SES_ENDPOINT")) add("warn", "email", "SES_ENDPOINT is set: this targets an emulator, not real SES. Remove it for AWS.");
    else add("info", "email", "SES against real AWS has not been tested by this project. A sandbox account can only send to verified recipients.");
  } else {
    add("error", "email", `Unknown NOTIFY_CHANNEL "${channel}". Use "outbox" or "ses".`);
  }

  // Links in emails
  const base = env.APP_BASE_URL?.trim();
  if (!base) add(channel === "ses" ? "error" : "info", "links", "APP_BASE_URL is not set; links in emails would point at http://localhost:3000.");
  else if (channel === "ses" && /^http:\/\/(localhost|127\.)/i.test(base)) add("error", "links", "APP_BASE_URL points at localhost, so emailed links would not work for anyone else.");
  else if (production && !/^https:\/\//i.test(base)) add("warn", "links", "APP_BASE_URL is not https while NODE_ENV=production.");
  else add("ok", "links", "APP_BASE_URL is set.");

  // Scheduler
  if (!has("CRON_SECRET")) add("warn", "scheduler", "CRON_SECRET is not set: the reminder endpoint is disabled (the CLI worker still works).");
  else if ((env.CRON_SECRET as string).length < MIN_SECRET) add("error", "scheduler", `CRON_SECRET is shorter than ${MIN_SECRET} characters; the endpoint refuses to run.`);
  else add("ok", "scheduler", "CRON_SECRET is set and long enough.");

  // Cookies and proxy
  if (production && env.COOKIE_SECURE === "false") add("warn", "cookies", "COOKIE_SECURE=false in production: session cookies are sent over plain HTTP.");
  const hops = env.TRUSTED_PROXY_HOPS?.trim();
  if (hops !== undefined && hops !== "" && !/^(\d|10)$/.test(hops)) add("warn", "proxy", `TRUSTED_PROXY_HOPS="${hops}" is not a whole number from 0 to 10, so it is treated as 0.`);
  else if (production && !hops) add("info", "proxy", "TRUSTED_PROXY_HOPS is unset: in production all visitors share one sign-up bucket (10 per hour by default).");

  // Credentials
  if (has("AWS_ACCESS_KEY_ID") || has("AWS_SECRET_ACCESS_KEY")) {
    add("warn", "aws", "Static AWS keys are in the environment. Prefer an instance role; never commit keys. AWS Academy session tokens expire.");
  }
  return out;
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((f) => f.level === "error");
}

/** Minimal .env parser (KEY=VALUE, # comments, optional quotes). Existing variables win. */
export function parseEnvFile(text: string, into: Env): void {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith("#")) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    if (into[m[1]] === undefined) into[m[1]] = v;
  }
}
