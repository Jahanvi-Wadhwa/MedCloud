"use client";

import { useActionState } from "react";
import { signIn } from "../../lib/auth/actions";
import type { FormState } from "../../lib/auth/form-state";
import { FormError, PasswordField, SubmitButton, TextField } from "./fields";

const initialState: FormState = {};

export function SignInForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(signIn, initialState);

  return (
    <form action={formAction} noValidate className="space-y-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <FormError message={state.error} />
      <TextField
        id="email"
        name="email"
        type="email"
        label="Email"
        autoComplete="email"
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
        disabled={pending}
      />
      <PasswordField
        id="password"
        name="password"
        label="Password"
        autoComplete="current-password"
        error={state.fieldErrors?.password}
        disabled={pending}
      />
      <SubmitButton pending={pending} idleLabel="Sign in" pendingLabel="Signing in…" />
    </form>
  );
}
