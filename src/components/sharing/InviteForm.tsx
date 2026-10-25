"use client";

import { useActionState, useState, useTransition } from "react";
import { inviteAction, type InviteState } from "../../lib/sharing/actions";
import { btnPrimary } from "../ui";

const input =
  "block w-full rounded-md border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25";

export function InviteForm({ canInviteProfessional }: { canInviteProfessional: boolean }) {
  const [state, formAction, actionPending] = useActionState<InviteState, FormData>(inviteAction, {});
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  const [kind, setKind] = useState("caregiver");

  // Submitting through a transition (instead of form action=) stops React from resetting the form
  // afterwards, which would snap the controlled "They are a" select back to its first option while
  // `kind` still says "professional" and the wrong set of options stays on screen.
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" aria-describedby="invite-status">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="invite-email" className="mb-1.5 block text-sm font-medium text-ink">Their email address</label>
          <input id="invite-email" name="email" type="email" required autoComplete="off" disabled={pending} className={input} />
        </div>
        <div>
          <label htmlFor="invite-kind" className="mb-1.5 block text-sm font-medium text-ink">They are a</label>
          <select id="invite-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} disabled={pending} className={input}>
            <option value="caregiver">Caregiver or family member (view only)</option>
            {canInviteProfessional ? <option value="professional">Doctor or pharmacist</option> : null}
          </select>
        </div>
      </div>

      {kind === "caregiver" ? (
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" name="alertOnMissed" className="mt-1" />
          <span>Alert them by email if I miss a dose. <span className="text-muted">You can turn this off at any time.</span></span>
        </label>
      ) : (
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" name="permission" value="prescribe" className="mt-1" />
          <span>Also allow them to add and change my prescribed medicines. <span className="text-muted">Every change is recorded below.</span></span>
        </label>
      )}

      <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Sending…" : "Send invitation"}</button>

      <div id="invite-status" role="status" aria-live="polite">
        {state.error ? <p role="alert" className="text-sm text-missed">{state.error}</p> : null}
        {state.message ? <p className="text-sm text-taken">{state.message}</p> : null}
        {state.devLink ? (
          <div className="mt-3 rounded-md border border-skipped/40 bg-skipped-soft p-3 text-sm text-ink">
            <p className="font-medium">Development mode: no email was sent</p>
            <p className="mt-1 text-muted">
              Give this one-time link to the invitee yourself. It only works when they sign in with the invited email address, and it expires in 7 days.
            </p>
            <input readOnly value={state.devLink} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" className={`${input} mt-2 font-mono text-xs`} />
          </div>
        ) : null}
      </div>
    </form>
  );
}
