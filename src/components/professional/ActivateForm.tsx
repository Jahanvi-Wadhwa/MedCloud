"use client";

import { useActionState } from "react";
import { activateProfessionalAction, type ActivateState } from "../../lib/professional/actions";
import { FormError } from "../auth/fields";
import { btnPrimary } from "../ui";

export function ActivateForm() {
  const [state, action, pending] = useActionState<ActivateState, FormData>(activateProfessionalAction, {});
  return (
    <form action={action} className="space-y-4">
      <FormError message={state.error} />
      <div>
        <label htmlFor="code" className="mb-1.5 block text-sm font-medium text-ink">Activation code</label>
        <input id="code" name="code" required autoComplete="off" spellCheck={false} disabled={pending}
          className="block w-full rounded-md border border-line bg-surface px-3.5 py-2.5 font-mono text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25" />
      </div>
      <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Checking…" : "Activate"}</button>
    </form>
  );
}
