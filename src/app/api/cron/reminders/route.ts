import { getNotifier } from "../../../../lib/notify";
import { runReminders } from "../../../../lib/reminders/run";
import { getRepository } from "../../../../lib/repository";
import { safeEqual } from "../../../../lib/tokens";

export const dynamic = "force-dynamic";

/**
 * Trigger for the reminder worker (EventBridge Scheduler, cron, or a manual curl).
 * Authenticated by a shared secret in CRON_SECRET, not by a user session. If the secret is not
 * configured the route is disabled rather than open.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) {
    return Response.json({ error: "Reminder endpoint is not configured." }, { status: 503 });
  }
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!safeEqual(given, secret)) return Response.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const summary = await runReminders({ repo: getRepository(), notifier: getNotifier() });
    return Response.json(summary);
  } catch (err) {
    console.error("[reminders] run failed:", (err as { name?: string }).name);
    return Response.json({ error: "Reminder run failed." }, { status: 500 });
  }
}
