import { formatRecordedAt, formatTime } from "../../lib/dates";
import type { ScheduledDose } from "../../lib/schedule";
import { DoseBadge } from "../ui";
import { DoseActions } from "./DoseActions";

/** One scheduled dose. `editable` shows the taken/skip/undo controls. */
export function DoseRow({
  dose,
  timeZone,
  editable = true,
}: {
  dose: ScheduledDose;
  timeZone: string;
  editable?: boolean;
}) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-4">
        <p className="w-20 shrink-0 pt-0.5 text-sm font-medium tabular-nums text-ink">{formatTime(dose.time)}</p>
        <div>
          <p className="font-medium text-ink">
            {dose.name} <span className="font-normal text-muted">· {dose.dosage}</span>
          </p>
          {dose.instructions ? <p className="mt-0.5 text-sm text-muted">{dose.instructions}</p> : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <DoseBadge state={dose.state} />
            {dose.recordedAt ? (
              <span className="text-xs text-muted">Recorded {formatRecordedAt(dose.recordedAt, timeZone)}</span>
            ) : null}
          </div>
        </div>
      </div>
      {editable ? (
        <DoseActions
          medicineId={dose.medicineId}
          date={dose.date}
          time={dose.time}
          state={dose.state}
          name={dose.name}
        />
      ) : null}
    </li>
  );
}
