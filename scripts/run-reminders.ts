// Runs the reminder worker once. For local testing and demos.
//   npm run reminders:run                       # now, with the configured backend and channel
//   npm run reminders:run -- --at 2026-10-24T03:30:00Z   # pretend it is that instant (UTC)
// With NOTIFY_CHANNEL unset (outbox), nothing is emailed: messages are appended to .data/outbox.jsonl.
import { getNotifier } from "../src/lib/notify";
import { runReminders } from "../src/lib/reminders/run";
import { getRepository } from "../src/lib/repository";

async function main() {
const atIndex = process.argv.indexOf("--at");
const now = atIndex > -1 ? new Date(process.argv[atIndex + 1]) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error('Invalid --at value. Use an ISO instant, e.g. --at 2026-10-24T03:30:00Z');
  process.exit(1);
}
const notifier = getNotifier();
console.log(`Backend: ${getRepository().description}`);
console.log(`Channel: ${notifier.channel}${notifier.delivers ? "" : " (simulation, nothing is delivered)"}`);
console.log(`Clock:   ${now.toISOString()}`);
const summary = await runReminders({ repo: getRepository(), notifier, now, log: () => undefined });
console.log("Result: ", summary);
}

main().catch((err) => {
  console.error(`Failed: ${(err as Error).message}`);
  process.exit(1);
});
