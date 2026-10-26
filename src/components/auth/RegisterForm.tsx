"use client";

import { useActionState } from "react";
import { signUp } from "../../lib/auth/actions";
import type { FormState } from "../../lib/auth/form-state";
import { FormError, PasswordField, SubmitButton, TextField } from "./fields";

const initialState: FormState = {};

export function RegisterForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(signUp, initialState);

  return (
    <form action={formAction} noValidate className="space-y-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <FormError message={state.error} />
      <TextField
        id="name"
        name="name"
        label="Your name"
        autoComplete="name"
        defaultValue={state.values?.name}
        error={state.fieldErrors?.name}
        disabled={pending}
      />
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
        autoComplete="new-password"
        hint="At least 8 characters."
        error={state.fieldErrors?.password}
        disabled={pending}
      />
      <SubmitButton
        pending={pending}
        idleLabel="Create account"
        pendingLabel="Creating account…"
      />
    </form>
  );
}
