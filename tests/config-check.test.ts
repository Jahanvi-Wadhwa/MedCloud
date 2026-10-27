import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkConfig, hasErrors, parseEnvFile } from "../src/lib/config-check";

const GOOD = { SESSION_SECRET: "s".repeat(40) };
const levels = (env: Record<string, string>, area: string) => checkConfig(env).filter((f) => f.area === area).map((f) => f.level);

describe("config check", () => {
  it("accepts the local defaults with only a session secret", () => {
    assert.equal(hasErrors(checkConfig(GOOD)), false);
  });
  it("flags missing or short secrets without echoing them", () => {
    assert.equal(hasErrors(checkConfig({})), true);
    const short = checkConfig({ SESSION_SECRET: "tooshort", CRON_SECRET: "alsoshort" });
    assert.ok(short.some((f) => f.level === "error" && f.area === "session"));
    assert.ok(short.some((f) => f.level === "error" && f.area === "scheduler"));
    assert.ok(short.every((f) => !f.message.includes("tooshort") && !f.message.includes("alsoshort")));
  });
  it("requires table, region, bucket and sender for the AWS modes", () => {
    assert.ok(levels({ ...GOOD, DATA_BACKEND: "dynamodb" }, "data").includes("error"));
    assert.deepEqual(levels({ ...GOOD, DATA_BACKEND: "dynamodb", DYNAMODB_TABLE: "t", AWS_REGION: "ap-south-1" }, "data").filter((l) => l === "error"), []);
    assert.ok(levels({ ...GOOD, DOCUMENT_STORE: "s3" }, "documents").includes("error"));
    assert.ok(levels({ ...GOOD, NOTIFY_CHANNEL: "ses" }, "email").includes("error"));
    assert.equal(hasErrors(checkConfig({ ...GOOD, NOTIFY_CHANNEL: "ses", EMAIL_FROM: "a@b.example", AWS_REGION: "x", APP_BASE_URL: "https://m.example" })), false);
  });
  it("rejects unknown modes", () => {
    for (const k of ["DATA_BACKEND", "DOCUMENT_STORE", "NOTIFY_CHANNEL"]) assert.equal(hasErrors(checkConfig({ ...GOOD, [k]: "mongo" })), true, k);
  });
  it("warns that emulator endpoints are not AWS, and that SES with a localhost link is broken", () => {
    assert.ok(levels({ ...GOOD, DATA_BACKEND: "dynamodb", DYNAMODB_TABLE: "t", AWS_REGION: "r", DYNAMODB_ENDPOINT: "http://127.0.0.1:8000" }, "data").includes("warn"));
    assert.ok(levels({ ...GOOD, NOTIFY_CHANNEL: "ses", EMAIL_FROM: "a@b.example", AWS_REGION: "r", APP_BASE_URL: "http://localhost:3000" }, "links").includes("error"));
  });
  it("says outbox email is simulated and that real AWS is untested", () => {
    assert.ok(checkConfig(GOOD).some((f) => f.area === "email" && /SIMULATED/.test(f.message)));
    assert.ok(checkConfig({ ...GOOD, DOCUMENT_STORE: "s3", S3_BUCKET: "b", AWS_REGION: "r" }).some((f) => /not been tested/.test(f.message)));
  });
  it("production warnings: insecure cookies and static keys", () => {
    assert.ok(levels({ ...GOOD, NODE_ENV: "production", COOKIE_SECURE: "false" }, "cookies").includes("warn"));
    assert.ok(levels({ ...GOOD, AWS_ACCESS_KEY_ID: "AKIAXXXXXXXXXXXXXXXX" }, "aws").includes("warn"));
    assert.ok(checkConfig({ ...GOOD, AWS_ACCESS_KEY_ID: "AKIAXXXXXXXXXXXXXXXX" }).every((f) => !f.message.includes("AKIAXXXX")));
  });
  it("validates TRUSTED_PROXY_HOPS", () => {
    assert.ok(levels({ ...GOOD, TRUSTED_PROXY_HOPS: "abc" }, "proxy").includes("warn"));
    assert.deepEqual(levels({ ...GOOD, TRUSTED_PROXY_HOPS: "1" }, "proxy"), []);
  });
  it("parses env files without overriding existing variables and strips quotes and comments", () => {
    const env: Record<string, string | undefined> = { KEEP: "original" };
    parseEnvFile('# c\nA=1\nB="two words"\nKEEP=changed\nC=3 # trailing\n  \nbad line\n', env);
    assert.deepEqual(env, { KEEP: "original", A: "1", B: "two words", C: "3" });
  });
});
