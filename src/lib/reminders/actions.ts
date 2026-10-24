"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "../auth/current-user";
import { isValidTimeZone } from "../dates";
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
