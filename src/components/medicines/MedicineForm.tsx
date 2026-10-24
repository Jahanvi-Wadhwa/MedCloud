"use client";

import { useActionState, useState, useSyncExternalStore, useTransition } from "react";
import type { MedicineFormState } from "../../lib/medicines/actions";
import { FREQUENCIES, LIMITS, MAX_CUSTOM_TIMES, type MedicineFormValues } from "../../lib/medicines/validation";
import { btnPrimary, btnSecondary } from "../ui";
import { FormError } from "../auth/fields";
import Link from "next/link";

const DEFAULT_TIMES = ["08:00", "14:00", "20:00"];
const input =
  "block w-full rounded-md border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 aria-[invalid=true]:border-missed";

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-missed">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-sm text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function MedicineForm({
  action,
  initial,
  id,
  hidden,
  submitLabel,
  cancelHref,
}: {
  action: (prev: MedicineFormState, formData: FormData) => Promise<MedicineFormState>;
  initial: MedicineFormValues;
  id?: string;
  /** Extra hidden fields the action needs (for example the patient a professional is prescribing for). */
  hidden?: Record<string, string>;
  submitLabel: string;
  cancelHref: string;
}) {
  const [state, formAction, actionPending] = useActionState(action, { values: initial });
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  // False during server rendering and until React has attached the submit handler. Without this a
  // very early click would fall back to a native GET submit and put the form fields in the URL.
  const hydrated = useSyncExternalStore(() => () => undefined, () => true, () => false);
  const v = state.values ?? initial;
  const fe = state.fieldErrors ?? {};
  const [frequency, setFrequency] = useState(v.frequency);
  const [times, setTimes] = useState<string[]>(v.times.length ? v.times : [DEFAULT_TIMES[0]]);

  function changeFrequency(next: string) {
    setFrequency(next);
    const count = FREQUENCIES.find((f) => f.value === next)?.times;
    if (count == null) return;
    setTimes((cur) => Array.from({ length: count }, (_, i) => cur[i] ?? DEFAULT_TIMES[i] ?? "12:00"));
  }
  const isCustom = frequency === "custom";

  // Submitting through a transition (not form action=) stops React from resetting the form after
  // a failed validation, which would desync the controlled frequency/time fields from the DOM.
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      <FormError message={state.error} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {hidden ? Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="name" label="Medicine name" error={fe.name}>
          <input id="name" name="name" defaultValue={v.name} maxLength={LIMITS.name} required disabled={pending}
            aria-invalid={fe.name ? true : undefined} aria-describedby={fe.name ? "name-error" : undefined}
            autoComplete="off" className={input} />
        </Field>
        <Field id="dosage" label="Dosage" error={fe.dosage} hint="For example “500 mg” or “1 tablet”.">
          <input id="dosage" name="dosage" defaultValue={v.dosage} maxLength={LIMITS.dosage} required disabled={pending}
            aria-invalid={fe.dosage ? true : undefined} aria-describedby={fe.dosage ? "dosage-error" : undefined}
            autoComplete="off" className={input} />
        </Field>
      </div>

      <Field id="frequency" label="How often" error={fe.frequency}>
        <select id="frequency" name="frequency" value={frequency} onChange={(e) => changeFrequency(e.target.value)}
          disabled={pending} className={input} aria-invalid={fe.frequency ? true : undefined}>
          <option value="" disabled>Choose…</option>
          {FREQUENCIES.map((f) => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
        </select>
      </Field>

      <fieldset aria-describedby={fe.times ? "times-error" : undefined}>
        <legend className="mb-1.5 text-sm font-medium text-ink">Dose times</legend>
        <div className="space-y-2">
          {times.map((t, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type="time" name="times" value={t} required disabled={pending}
                aria-label={`Dose time ${i + 1}`}
                onChange={(e) => setTimes((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                aria-invalid={fe.times ? true : undefined} className={`${input} max-w-[11rem]`} />
              {isCustom && times.length > 1 ? (
                <button type="button" onClick={() => setTimes((cur) => cur.filter((_, j) => j !== i))}
                  className={btnSecondary} aria-label={`Remove dose time ${i + 1}`}>
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {isCustom && times.length < MAX_CUSTOM_TIMES ? (
          <button type="button" onClick={() => setTimes((cur) => [...cur, "12:00"])} className={`${btnSecondary} mt-2`}>
            Add a time
          </button>
        ) : null}
        {fe.times ? <p id="times-error" className="mt-1.5 text-sm text-missed">{fe.times}</p> : null}
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="startDate" label="Start date" error={fe.startDate}>
          <input id="startDate" name="startDate" type="date" defaultValue={v.startDate} required disabled={pending}
            aria-invalid={fe.startDate ? true : undefined} className={input} />
        </Field>
        <Field id="endDate" label="End date (optional)" error={fe.endDate} hint="Leave blank for an ongoing medicine.">
          <input id="endDate" name="endDate" type="date" defaultValue={v.endDate} disabled={pending}
            aria-invalid={fe.endDate ? true : undefined} className={input} />
        </Field>
      </div>

      <Field id="instructions" label="Instructions (optional)" error={fe.instructions} hint="For example “with food”.">
        <input id="instructions" name="instructions" defaultValue={v.instructions} maxLength={LIMITS.instructions}
          disabled={pending} aria-invalid={fe.instructions ? true : undefined} className={input} />
      </Field>
      <Field id="notes" label="Notes (optional)" error={fe.notes}>
        <textarea id="notes" name="notes" defaultValue={v.notes} maxLength={LIMITS.notes} rows={3}
          disabled={pending} aria-invalid={fe.notes ? true : undefined} className={input} />
      </Field>

      <div className="flex flex-wrap gap-3 pt-1">
        <button type="submit" disabled={pending || !hydrated} className={btnPrimary}>
          {pending ? "Saving…" : submitLabel}
        </button>
        <Link href={cancelHref} className={btnSecondary}>Cancel</Link>
      </div>
    </form>
  );
}
