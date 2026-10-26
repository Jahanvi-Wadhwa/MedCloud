import "server-only";
import { appBaseUrl, getNotifier } from "../notify";
import { createVerificationToken } from "./email-verification";

/**
 * Emails a verification link. Returns false (and sends nothing) when no real email channel is
 * configured: a link that was never delivered must never be shown as if it proved anything.
 */
export async function sendVerificationEmail(user: { id: string; email: string }): Promise<boolean> {
  const notifier = getNotifier();
  if (!notifier.delivers) return false;
  const secret = process.env.SESSION_SECRET ?? "";
  const token = await createVerificationToken(secret, user.id, user.email);
  await notifier.send({
    to: user.email,
    subject: "Confirm your email address for MedCloud",
    text: `Open this link while signed in to MedCloud to confirm this email address:\n${appBaseUrl()}/verify-email/${token}\n\nThe link expires in 24 hours. If you did not create a MedCloud account, ignore this email.`,
  });
  return true;
}
