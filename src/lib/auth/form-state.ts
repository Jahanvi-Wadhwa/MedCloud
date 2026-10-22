export type AuthField = "name" | "email" | "password";

export interface FormState {
  /** Form-level error (wrong credentials, rate limit, server problem). */
  error?: string;
  fieldErrors?: Partial<Record<AuthField, string>>;
  /** Non-secret values to re-fill after an error. Passwords are never echoed back. */
  values?: { name?: string; email?: string };
}
