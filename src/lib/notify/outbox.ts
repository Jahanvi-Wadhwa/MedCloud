import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { EmailMessage, Notifier } from "./types";

/**
 * Local simulation: appends each message as one JSON line to .data/outbox.jsonl. Nothing is sent
 * to anyone. Use it to see exactly what *would* be emailed. The file is git-ignored.
 */
export function createOutboxNotifier(
  dataDir: string = process.env.MEDCLOUD_DATA_DIR ?? path.join(process.cwd(), ".data"),
): Notifier {
  const file = path.join(dataDir, "outbox.jsonl");
  return {
    channel: "outbox",
    delivers: false,
    async send(message: EmailMessage) {
      await mkdir(dataDir, { recursive: true });
      await appendFile(file, JSON.stringify({ at: new Date().toISOString(), ...message }) + "\n", "utf8");
    },
  };
}
