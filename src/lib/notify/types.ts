export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Notifier {
  /** "outbox" writes to a local file (simulation); "ses" sends real email through Amazon SES. */
  readonly channel: "outbox" | "ses";
  /** True only when a message can actually reach someone's inbox. */
  readonly delivers: boolean;
  send(message: EmailMessage): Promise<void>;
}

/** A delivery failure with a short machine code. Provider messages are deliberately not kept. */
export class NotifyError extends Error {
  constructor(public readonly code: string) {
    super(`Notification failed: ${code}`);
    this.name = "NotifyError";
  }
}
