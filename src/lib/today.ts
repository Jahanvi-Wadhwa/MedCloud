import "server-only";
import { cache } from "react";
import { getClock } from "./app-context";
import { getRepository } from "./repository";
import { dosesForDate, isPending, type ScheduledDose } from "./schedule";
import type { Medicine } from "./types";

/** Medicines, today's doses and the clock for one user, loaded once per request. */
export const getTodayData = cache(async (userId: string) => {
  const clock = await getClock();
  const repo = getRepository();
  const [medicines, logs] = await Promise.all([
    repo.listMedicines(userId),
    repo.listDoseLogs(userId, clock.today, clock.today),
  ]);
  const doses: ScheduledDose[] = dosesForDate(medicines, logs, clock.today, clock.today, clock.nowTime);
  const pending = doses.filter((d) => isPending(d.state));
  return { ...clock, medicines: medicines as Medicine[], doses, pending };
});
