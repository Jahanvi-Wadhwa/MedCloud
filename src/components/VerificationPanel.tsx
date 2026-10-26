"use client";

import { useActionState } from "react";
import { resendVerificationAction, type VerificationState } from "../lib/auth/verification-actions";
import { btnSecondary } from "./ui";

/** Shows whether the account's email address has been confirmed, and lets the user request a link. */
export function VerificationPanel({ email, verified }: { email: string; verified: boolean }) {
  const [state, action, pending] = useActionState<VerificationState, FormData>(() => resendVerificationAction(), {});
  if (verified) {
    return <p className="text-sm text-taken">Your email address ({email}) is confirmed.</p>;
  }
  return (
    <form action={action} className="space-y-2">
      <p className="text-sm text-ink">
        Your email address ({email}) is <span className="font-medium">not confirmed</span>. Until you confirm it, you can’t send invitations or
        switch on emails.
      </p>
      <button type="submit" disabled={pending} className={btnSecondary}>{pending ? "Sending…" : "Send verification email"}</button>
      <p role="status" aria-live="polite" className="text-sm">
        {state.message ? <span className="text-taken">{state.message}</span> : null}
        {state.error ? <span className="text-missed">{state.error}</span> : null}
      </p>
    </form>
  );
}
