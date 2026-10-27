// Offline configuration check. Reads .env.local (if present) plus the environment. Makes NO network
// calls and never prints secret values.   npm run config:check
import { existsSync, readFileSync } from "node:fs";
import { checkConfig, hasErrors, parseEnvFile } from "../src/lib/config-check";

const env: Record<string, string | undefined> = { ...process.env };
const file = ".env.local";
if (existsSync(file)) {
  parseEnvFile(readFileSync(file, "utf8"), env);
  console.log(`Read ${file} (values are not printed).`);
} else {
  console.log(`No ${file} found; checking the environment only.`);
}

const mark = { error: "ERROR", warn: "WARN ", info: "INFO ", ok: "OK   " } as const;
const findings = checkConfig(env);
for (const f of findings) console.log(`${mark[f.level]} [${f.area}] ${f.message}`);
console.log("\nThis check is offline. It cannot tell you whether AWS accepts your credentials or permissions.");
process.exit(hasErrors(findings) ? 1 : 0);
