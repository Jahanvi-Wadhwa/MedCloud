"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext } from "./next";
import { getRepository } from "../repository";
import { DuplicateEmailError } from "../repository/errors";
import type { FormState } from "./form-state";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password";
import { clearFailures, isRateLimited, recordFailure } from "./rate-limit";
import { assertSessionConfigured, clearSession, createSession } from "./session";
import { allowSignUp } from "./signup-limit";
import { sendVerificationEmail } from "./verification-mail";
import {
  normalizeEmail,
  normalizeName,
  readPassword,
  validateEmail,
  validateName,
  validateNewPassword,
} from "./validation";

function serverErrorMessage(): string {
  return process.env.NODE_ENV === "production"
    ? "Something went wrong on our side. Please try again."
    : "Something went wrong on the server. Check the terminal running Next.js (is SESSION_SECRET set in .env.local?).";
}

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const name = normalizeName(formData.get("name"));
  const email = normalizeEmail(formData.get("email"));
  const password = readPassword(formData.get("password"));
  const values = { name, email };

  const fieldErrors: NonNullable<FormState["fieldErrors"]> = {};
  const nameError = validateName(name);
  const emailError = validateEmail(email);
  const passwordError = validateNewPassword(password);
  if (nameError) fieldErrors.name = nameError;
  if (emailError) fieldErrors.email = emailError;
  if (passwordError) fieldErrors.password = passwordError;
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };

  if (!allowSignUp((await headers()).get("x-forwarded-for"))) {
    return { error: "Too many accounts have been created from your network. Please try again later.", values };
  }

  try {
    assertSessionConfigured(); // fail before creating an account we cannot sign in to
    const passwordHash = await hashPassword(password);
    const user = await getRepository().createUser({ name, email, passwordHash });
    await createSession(user.id);
    // Best effort, and only when a real email channel exists. The address stays unverified until the
    // owner opens the emailed link; a failure here must never block or fake anything.
    await sendVerificationEmail(user).catch((e) => console.error("[auth] verification email failed:", (e as { name?: string }).name));
  } catch (err) {
    if (err instanceof DuplicateEmailError) {
      return {
        fieldErrors: { email: "An account with this email already exists. Try signing in." },
        values,
      };
    }
    console.error("[auth] sign-up failed:", err);
    return { error: serverErrorMessage(), values };
  }
  redirect(safeNext(formData.get("next")));
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = normalizeEmail(formData.get("email"));
  const password = readPassword(formData.get("password"));
  const values = { email };

  const fieldErrors: NonNullable<FormState["fieldErrors"]> = {};
  const emailError = validateEmail(email);
  if (emailError) fieldErrors.email = emailError;
  if (!password) fieldErrors.password = "Enter your password.";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };

  if (isRateLimited(email)) {
    return {
      error: "Too many failed attempts. Wait a few minutes and try again.",
      values,
    };
  }

  try {
    assertSessionConfigured();
    const user = await getRepository().findUserByEmail(email);
    let ok = false;
    if (user) {
      ok = await verifyPassword(password, user.passwordHash);
    } else {
      await burnPasswordCheck(password);
    }
    if (!user || !ok) {
      recordFailure(email);
      return { error: "Incorrect email or password.", values };
    }
    clearFailures(email);
    await createSession(user.id);
  } catch (err) {
    console.error("[auth] sign-in failed:", err);
    return { error: serverErrorMessage(), values };
  }
  redirect(safeNext(formData.get("next")));
}

export async function signOut(): Promise<void> {
  await clearSession();
  redirect("/sign-in");
}
