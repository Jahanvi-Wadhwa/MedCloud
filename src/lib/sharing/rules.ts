// Pure sharing rules, kept free of I/O so they are easy to test exhaustively.
import type { Invitation, ShareKind, SharePermission } from "../types";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type InviteInput = { email: string; kind: ShareKind; permission: SharePermission };

export function validateInvite(
  input: { email: string; kind: string; permission: string },
  ownEmail: string,
): { ok: true; value: InviteInput } | { ok: false; error: string } {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (email === ownEmail.trim().toLowerCase()) {
    return { ok: false, error: "You can't invite yourself." };
  }
  if (input.kind !== "caregiver" && input.kind !== "professional") {
    return { ok: false, error: "Choose who you are inviting." };
  }
  // Caregivers are read-only. Only a professional can ever be allowed to change a plan.
  const permission: SharePermission =
    input.kind === "professional" && input.permission === "prescribe" ? "prescribe" : "read";
  return { ok: true, value: { email, kind: input.kind, permission } };
}

export type InvitationProblem = "invalid" | "expired" | "used" | "wrong_account" | "needs_professional";

/**
 * Decides whether `viewer` may accept `invitation` right now. The messages shown to the user for
 * "invalid", "used" and "wrong_account" are deliberately alike so a token holder learns nothing.
 */
export function evaluateInvitation(
  invitation: Invitation | null,
  viewer: { email: string; isProfessional: boolean },
  now: Date,
): { ok: true } | { ok: false; problem: InvitationProblem } {
  if (!invitation) return { ok: false, problem: "invalid" };
  if (invitation.status !== "pending") return { ok: false, problem: "used" };
  if (Date.parse(invitation.expiresAt) <= now.getTime()) return { ok: false, problem: "expired" };
  if (invitation.inviteeEmail !== viewer.email.trim().toLowerCase()) return { ok: false, problem: "wrong_account" };
  if (invitation.kind === "professional" && !viewer.isProfessional) return { ok: false, problem: "needs_professional" };
  return { ok: true };
}

export function problemMessage(problem: InvitationProblem): string {
  switch (problem) {
    case "expired":
      return "This invitation has expired. Ask the person who invited you to send a new one.";
    case "needs_professional":
      return "This invitation is for a healthcare professional account. Your account has not been activated for professional access.";
    default:
      return "This invitation is not valid for your account. It may have been used, withdrawn, or sent to a different email address.";
  }
}

export const INVITATION_SUBJECT = "You have an invitation on MedCloud";

/**
 * The invitation email. The subject is fixed: subject lines are shown in notifications and on lock
 * screens, so they carry no names and no health information. The inviter's name appears only in the body.
 */
export function buildInvitationEmail(input: { inviterName: string; kind: ShareKind; link: string }): { subject: string; text: string } {
  const what = input.kind === "professional" ? "review their medicines as a healthcare professional" : "view their medicine schedule as a caregiver";
  return {
    subject: INVITATION_SUBJECT,
    text: `${input.inviterName} (a MedCloud user) invited you to ${what} on MedCloud.\n\nSign in (or create an account with this email address) and open:\n${input.link}\n\nThis link expires in 7 days. If you weren't expecting it, ignore this email.`,
  };
}

/**
 * Does accepting this invitation prove the accepting account owns its email address? Only if the link
 * was delivered purely by real email (never shown to the inviter) and it was issued to this very address.
 */
export function acceptanceConfirmsEmail(invitation: Pick<Invitation, "viaEmail" | "inviteeEmail">, viewerEmail: string): boolean {
  return invitation.viaEmail === true && invitation.inviteeEmail === viewerEmail.trim().toLowerCase();
}

/**
 * What the patient should be told about a caregiver's missed-dose alerts. With a real email channel the
 * reminder worker only mails confirmed addresses, so "on" for an unconfirmed caregiver would otherwise
 * look like protection that does not exist.
 */
export type AlertState = "off" | "on" | "on_unconfirmed";

export function alertState(
  share: { alertOnMissed: boolean },
  grantee: { emailVerifiedAt?: string } | null | undefined,
  channelDelivers: boolean,
): AlertState {
  if (!share.alertOnMissed) return "off";
  return channelDelivers && !grantee?.emailVerifiedAt ? "on_unconfirmed" : "on";
}
