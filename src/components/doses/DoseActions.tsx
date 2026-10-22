"use client";

import { useState, useTransition } from "react";
import { recordDoseAction, undoDoseAction } from "../../lib/medicines/actions";
import type { DoseState } from "../../lib/schedule";
import { btnPrimary, btnSecondary, btnSmall } from "../ui";

interface Props {
  medicineId: string;
  date: string;
  time: string;
  state: DoseState;
  name: string;
}

export function DoseActions({ medicineId, date, time, state, name }: Props) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const key = { medicineId, date, time };
  const recorded = state === "taken" || state === "skipped";

  function run(fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) {
    setMessage(null);
    startTransition(async () => {
      const r = await fn();
      setMessage(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    });
  }

  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <div className="flex gap-2">
        {recorded ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => undoDoseAction(key))}
            className={`${btnSecondary} ${btnSmall}`}
            aria-label={`Undo ${state} for ${name}`}
          >
            {pending ? "Working…" : "Undo"}
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => recordDoseAction({ ...key, status: "taken" }))}
              className={`${btnPrimary} ${btnSmall}`}
              aria-label={`Mark ${name} at ${time} as taken`}
            >
              {pending ? "Saving…" : "Taken"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => recordDoseAction({ ...key, status: "skipped" }))}
              className={`${btnSecondary} ${btnSmall}`}
              aria-label={`Mark ${name} at ${time} as skipped`}
            >
              Skip
            </button>
          </>
        )}
      </div>
      <p role={message?.ok === false ? "alert" : "status"} className={`text-xs ${message?.ok === false ? "text-missed" : "text-muted"}`}>
        {message?.text}
      </p>
    </div>
  );
}
