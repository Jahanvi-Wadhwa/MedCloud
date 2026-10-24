"use server";

import { redirect } from "next/navigation";
import { requireUser } from "../auth/current-user";
import { allow } from "../limiter";
import { getRepository } from "../repository";
import { hashToken } from "../tokens";

export interface ActivateState {
  error?: string;
}

/**
 * Redeems an administrator-issued, single-use activation code. The code only works for the email
 * address it was issued to, so a leaked code is useless to anyone signed in as someone else.
 * MedCloud does not check licences: the administrator who issues the code vouches for the person.
 */
export async function activateProfessionalAction(_prev: ActivateState, formData: FormData): Promise<ActivateState> {
  const user = await requireUser();
  const code = String(formData.get("code") ?? "").trim();
  if (!allow(`activate:${user.id}`, 5, 60 * 60 * 1000)) {
    return { error: "Too many attempts. Please wait an hour and try again." };
  }
  if (!/^mcp_[A-Za-z0-9_-]{20,100}$/.test(code)) return { error: INVALID };
  try {
    const repo = getRepository();
    const now = new Date().toISOString();
    const used = await repo.consumeProfessionalCode(hashToken(code), user.id, user.email, now);
    // Same message for unknown, used, expired and someone-else's codes: a guesser learns nothing.
    if (!used) return { error: INVALID };
    await repo.updateUser(user.id, { professional: { role: used.role, activatedAt: now } });
  } catch (err) {
    console.error("[professional] activation failed:", err);
    return { error: "Something went wrong on our side. Please try again." };
  }
  redirect("/shared");
}

const INVALID = "That code isn’t valid for this account. It may be wrong, already used, expired, or issued to a different email address.";
