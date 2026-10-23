import { formatDate, formatTime } from "../dates";
import type { Medicine } from "../types";
import { FREQUENCIES } from "./validation";

export const frequencyLabel = (f: Medicine["frequency"]) => FREQUENCIES.find((x) => x.value === f)?.label ?? f;
export const timesLabel = (times: string[]) => times.map(formatTime).join(", ");
export const rangeLabel = (m: Pick<Medicine, "startDate" | "endDate">) =>
  m.endDate ? `${formatDate(m.startDate)} – ${formatDate(m.endDate)}` : `From ${formatDate(m.startDate)}, ongoing`;
