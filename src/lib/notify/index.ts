import { createOutboxNotifier } from "./outbox";
import { createSesNotifier } from "./ses";
import type { Notifier } from "./types";

export type { EmailMessage, Notifier } from "./types";
export { NotifyError } from "./types";

let cached: Notifier | undefined;

/**
 * NOTIFY_CHANNEL=outbox (default): simulation, nothing is delivered.
 * NOTIFY_CHANNEL=ses: real email via Amazon SES (needs EMAIL_FROM and AWS_REGION).
 */
export function getNotifier(): Notifier {
  if (cached) return cached;
  const channel = process.env.NOTIFY_CHANNEL ?? "outbox";
  if (channel === "outbox") return (cached = createOutboxNotifier());
  if (channel === "ses") {
    const from = process.env.EMAIL_FROM;
    const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    if (!from || !region) throw new Error('NOTIFY_CHANNEL="ses" needs EMAIL_FROM and AWS_REGION.');
    return (cached = createSesNotifier({ from, region, endpoint: process.env.SES_ENDPOINT || undefined }));
  }
  throw new Error(`Unknown NOTIFY_CHANNEL="${channel}". Use "outbox" or "ses".`);
}

export function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}
