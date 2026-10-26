"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { allow } from "../limiter";
import { getNotifier } from "../notify";
import { getRepository } from "../repository";
import { requireUser } from "./current-user";
import { readVerificationToken } from "./email-verification";
import { sendVerificationEmail } from "./verification-mail";

export interface VerificationState {
  error?: string;
  message?: string;
}

export async function resendVerificationAction(): Promise<VerificationState> {
  const user = await requireUser();
  if (user.emailVerifiedAt) return { message: "Your email address is already confirmed." };
  if (!getNotifier().delivers) {
    return { error: "Email delivery is not configured in this environment, so verification emails cannot be sent." };
  }
  if (!allow(`verify-mail:${user.id}`, 3, 60 * 60 * 1000)) {
    return { error: "Please wait a while before requesting another email." };
  }
  try {
    const sent = await sendVerificationEmail(user);
    return sent ? { message: `A confirmation link was sent to ${user.email}. It expires in 24 hours.` } : { error: "Email delivery is not configured." };
  } catch (err) {
    console.error("[auth] verification email failed:", (err as { name?: string }).name);
    return { error: "The email could not be sent. Please try again later." };
  }
}

/** The signed-in user confirms the address named in a link that was emailed to it. */
export async function confirmEmailAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const token = String(formData.get("token") ?? "");
  const secret = process.env.SESSION_SECRET ?? "";
  const claim = secret.length >= 32 ? await readVerificationToken(secret, token) : null;
  if (claim && claim.userId === user.id && claim.email === user.email.trim().toLowerCase()) {
    if (!user.emailVerifiedAt) await getRepository().updateUser(user.id, { emailVerifiedAt: new Date().toISOString() });
    revalidatePath("/settings/reminders");
    redirect("/settings/reminders");
  }
  redirect(`/verify-email/${encodeURIComponent(token)}`);
}
