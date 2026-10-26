// OPTIONAL, NOT DEPLOYED, NOT TESTED AGAINST AWS.
// A minimal AWS Lambda handler that an EventBridge Scheduler rule (e.g. rate(5 minutes)) can invoke
// to trigger the reminder worker running inside your deployed MedCloud app.
//
// Environment variables on the function:
//   MEDCLOUD_URL  e.g. https://your-app.example.com
//   CRON_SECRET   the same value as the app's CRON_SECRET (prefer Secrets Manager / SSM over a plain env var)
export const handler = async () => {
  const res = await fetch(`${process.env.MEDCLOUD_URL}/api/cron/reminders`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    signal: AbortSignal.timeout(25_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Reminder run failed with HTTP ${res.status}`);
  return { statusCode: res.status, body };
};
