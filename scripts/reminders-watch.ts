// Runs the reminder worker on a timer, in one long-lived process. For a single host with no cron,
// EventBridge or Lambda:   npm run reminders:watch
// REMINDER_INTERVAL_SECONDS (default 300, clamped to 60..3600). Stop with Ctrl+C or SIGTERM.
// Needs the same environment as the app. With the local-file backend run it only for demos: that
// backend is not safe for two processes writing at once. Use DATA_BACKEND=dynamodb for anything else.
import { getNotifier } from "../src/lib/notify";
import { parseIntervalSeconds, runLoop } from "../src/lib/reminders/loop";
import { runReminders } from "../src/lib/reminders/run";
import { getRepository } from "../src/lib/repository";

async function main() {
  const intervalSeconds = parseIntervalSeconds(process.env.REMINDER_INTERVAL_SECONDS);
  const repo = getRepository();
  const notifier = getNotifier();
  console.log(JSON.stringify({ app: "medcloud", event: "watch_started", intervalSeconds, channel: notifier.channel, delivers: notifier.delivers }));
  console.log(`Backend: ${repo.description}`);
  if (!notifier.delivers) console.log("Channel: outbox (simulation, nothing is delivered)");

  const stop = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => stop.abort());

  const runs = await runLoop({
    intervalMs: intervalSeconds * 1000,
    signal: stop.signal,
    // The worker logs codes and counts only; the summary below has no names, addresses or medicines either.
    runOnce: async () => {
      const summary = await runReminders({ repo, notifier });
      console.log(JSON.stringify({ app: "medcloud", event: "watch_run", ...summary }));
    },
    onError: (name) => console.error(JSON.stringify({ app: "medcloud", event: "watch_run_failed", error: name })),
  });
  console.log(JSON.stringify({ app: "medcloud", event: "watch_stopped", runs }));
}

main().catch((err) => {
  console.error(`Failed: ${(err as Error).message}`);
  process.exit(1);
});
