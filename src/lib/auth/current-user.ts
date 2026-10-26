import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getRepository } from "../repository";
import type { ProfessionalRole, ReminderSettings } from "../types";
import { readSessionUserId } from "./session";

/** The only user shape that ever leaves the server: no password hash. */
export interface SafeUser {
  id: string;
  email: string;
  name: string;
  timeZone?: string;
  /** Present only after an administrator-issued activation code was redeemed. */
  professional?: { role: ProfessionalRole };
  reminders?: ReminderSettings;
  /** ISO time the email address was confirmed through an emailed link; absent if never confirmed. */
  emailVerifiedAt?: string;
}

export const getCurrentUser = cache(async (): Promise<SafeUser | null> => {
  const userId = await readSessionUserId();
  if (!userId) return null;
  const user = await getRepository().findUserById(userId);
  if (!user) return null; // account deleted since the cookie was issued
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timeZone: user.timeZone,
    professional: user.professional ? { role: user.professional.role } : undefined,
    reminders: user.reminders,
    emailVerifiedAt: user.emailVerifiedAt,
  };
});

/** Use at the top of every protected page and server action. */
export async function requireUser(): Promise<SafeUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  return user;
}
