import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { NotifyError, type EmailMessage, type Notifier } from "./types";

type SendFn = (input: ConstructorParameters<typeof SendEmailCommand>[0]) => Promise<unknown>;

/**
 * Real email through Amazon SES v2. Needs a verified sender identity (`EMAIL_FROM`) and, while the
 * SES account is in the sandbox, verified recipients. Credentials come from the AWS provider chain.
 * `send` can be injected for tests.
 */
export function createSesNotifier(options: {
  from: string;
  region: string;
  /** Only for a local SES emulator on your own machine. Never set against real AWS. */
  endpoint?: string;
  send?: SendFn;
}): Notifier {
  const client = options.send
    ? undefined
    : new SESv2Client({ region: options.region, ...(options.endpoint ? { endpoint: options.endpoint } : {}) });
  const send: SendFn = options.send ?? ((input) => client!.send(new SendEmailCommand(input)));
  return {
    channel: "ses",
    delivers: true,
    async send(message: EmailMessage) {
      try {
        await send({
           ConfigurationSetName: "medcloud-debug",
          FromEmailAddress: options.from,
          Destination: { ToAddresses: [message.to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject, Charset: "UTF-8" },
              Body: { Text: { Data: message.text, Charset: "UTF-8" } },
            },
          },
        });
      } catch (err) {
        const name = (err as { name?: string }).name ?? "UNKNOWN";
        throw new NotifyError(`SES_${name}`.slice(0, 60));
      }
    },
  };
}
