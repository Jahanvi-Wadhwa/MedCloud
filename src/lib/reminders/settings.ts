export const MISSED_AFTER_CHOICES = [30, 60, 120] as const;

export function parseReminderSettings(formData: FormData): { emailEnabled: boolean; missedAfterMinutes: number } | null {
  const minutes = Number(formData.get("missedAfterMinutes"));
  if (!(MISSED_AFTER_CHOICES as readonly number[]).includes(minutes)) return null;
  return { emailEnabled: formData.get("emailEnabled") === "on", missedAfterMinutes: minutes };
}
