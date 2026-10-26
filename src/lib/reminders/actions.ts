"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "../auth/current-user";
import { mayUseEmailFeatures, UNVERIFIED_MESSAGE } from "../auth/email-verification";
import { isValidTimeZone } from "../dates";
import { getNotifier } from "../notify";
import { getRepository } from "../repository";
import { parseReminderSettings } from "./settings";

export interface SettingsState {
  error?: string;
  saved?: boolean;
}

export async function saveReminderSettingsAction(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const user = await requireUser();
  const parsed = parseReminderSettings(formData);
  if (!parsed) return { error: "Choose how long to wait before alerting caregivers." };
  // Switching ON emails to yourself needs a confirmed address when emails are really delivered.
  if (parsed.emailEnabled && !user.reminders?.emailEnabled && !mayUseEmailFeatures(user, getNotifier().delivers)) {
    return { error: UNVERIFIED_MESSAGE };
  }
  try {
    await getRepository().updateUser(user.id, { reminders: parsed });
  } catch (err) {
    console.error("[reminders] save failed:", err);
    return { error: "Something went wrong on our side. Please try again." };
  }
  revalidatePath("/settings/reminders");
  return { saved: true };
}

/** Called by the browser when its time zone differs from the stored one, so the background worker uses the right clock. */
export async function saveTimeZoneAction(timeZone: string): Promise<void> {
  const user = await requireUser();
  if (!isValidTimeZone(timeZone) || timeZone === user.timeZone) return;
  await getRepository().updateUser(user.id, { timeZone });
}
