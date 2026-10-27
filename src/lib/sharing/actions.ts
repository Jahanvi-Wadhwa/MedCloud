"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "../auth/current-user";
import { mayUseEmailFeatures, UNVERIFIED_MESSAGE } from "../auth/email-verification";
import { appBaseUrl, getNotifier } from "../notify";
import { getRepository } from "../repository";
import { hashToken, newSecretToken } from "../tokens";
import type { ShareKind } from "../types";
import { createInviteQuota, withInviteQuota } from "./invite-quota";
import { leaveShare } from "./leave";
import { acceptanceConfirmsEmail, buildInvitationEmail, evaluateInvitation, INVITE_TTL_MS, validateInvite } from "./rules";

const inviteQuota = createInviteQuota();

export interface InviteState {
  error?: string;
  /** Shown once, only when no real email channel exists (development). */
  devLink?: string;
  message?: string;
}

const GENERIC = "Something went wrong on our side. Please try again.";

export async function inviteAction(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const user = await requireUser();
  const parsed = validateInvite(
    {
      email: String(formData.get("email") ?? ""),
      kind: String(formData.get("kind") ?? ""),
      permission: String(formData.get("permission") ?? ""),
    },
    user.email,
  );
  if (!parsed.ok) return { error: parsed.error };
  const { email, kind, permission } = parsed.value;
  const alertOnMissed = kind === "caregiver" && formData.get("alertOnMissed") === "on";

  // With a real email channel, only accounts whose address was confirmed through an emailed link may email others.
  if (!mayUseEmailFeatures(user, getNotifier().delivers)) return { error: UNVERIFIED_MESSAGE };
  try {
    const repo = getRepository();
    const now = new Date();

    // Quota is reserved up front (so concurrent requests cannot all slip under the cap) and given back
    // unless an invitation was really created: a duplicate or "already has access" costs nobody a use.
    const outcome = await withInviteQuota<{ error: string } | { token: string }>(inviteQuota, user.id, email, async () => {
      const pending = (await repo.listInvitations(user.id)).find(
        (i) => i.status === "pending" && i.inviteeEmail === email && i.kind === kind && Date.parse(i.expiresAt) > now.getTime(),
      );
      if (pending) {
        return { created: false, value: { error: "There is already a pending invitation for that email. Withdraw it first to send a new one." } };
      }

      const existingUser = await repo.findUserByEmail(email);
      if (existingUser) {
        const share = await repo.getShare(user.id, existingUser.id, kind);
        if (share?.status === "active") return { created: false, value: { error: "That person already has access." } };
      }

      const token = newSecretToken();
      await repo.createInvitation({
        id: crypto.randomUUID(),
        patientId: user.id,
        inviteeEmail: email,
        kind,
        permission,
        alertOnMissed,
        tokenHash: hashToken(token),
        status: "pending",
        expiresAt: new Date(now.getTime() + INVITE_TTL_MS).toISOString(),
        createdAt: now.toISOString(),
        // Recorded before sending: if the send fails the link is never shown, so this stays truthful.
        viaEmail: getNotifier().delivers,
      });
      return { created: true, value: { token } };
    });
    if (!outcome.ok) {
      return {
        error:
          outcome.refusal === "user"
            ? "You've sent a lot of invitations. Please wait an hour and try again."
            : "That address has received several invitations recently. Please try again tomorrow.",
      };
    }
    if ("error" in outcome.value) return { error: outcome.value.error };
    const { token } = outcome.value;

    await repo.appendAudit({
      patientId: user.id,
      actorId: user.id,
      actorName: user.name,
      action: "invite_sent",
      detail: `${kind === "professional" ? "Professional" : "Caregiver"} invitation (${permission === "prescribe" ? "can update prescriptions" : "view only"}) sent to ${email}.`,
    });

    const link = `${appBaseUrl()}/invite/${token}`;
    const notifier = getNotifier();
    let delivered = false;
    try {
      await notifier.send({ to: email, ...buildInvitationEmail({ inviterName: user.name, kind, link }) });
      delivered = notifier.delivers;
    } catch (err) {
      console.error("[sharing] invitation email failed:", (err as { name?: string }).name);
      revalidatePath("/sharing");
      return { error: "The invitation was created but the email could not be sent. Withdraw it and try again later." };
    }
    revalidatePath("/sharing");
    return delivered
      ? { message: `Invitation emailed to ${email}. It expires in 7 days.` }
      : {
          message: `Invitation created for ${email}. Email delivery is not configured in this environment, so nothing was sent.`,
          devLink: link,
        };
  } catch (err) {
    console.error("[sharing] invite failed:", err);
    return { error: GENERIC };
  }
}

/** The reminder worker only looks at users that have reminder settings, so create defaults when alerts are consented. */
async function ensureMonitored(patientId: string): Promise<void> {
  const repo = getRepository();
  const patient = await repo.findUserById(patientId);
  if (patient && !patient.reminders) {
    await repo.updateUser(patientId, { reminders: { emailEnabled: false, missedAfterMinutes: 60 } });
  }
}

export async function revokeInvitationAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const repo = getRepository();
  // Scoped by patientId = the signed-in user, so another user's invitation id is simply not found.
  const done = await repo.resolveInvitation(user.id, id, "revoked", new Date().toISOString());
  if (done) {
    await repo.appendAudit({
      patientId: user.id,
      actorId: user.id,
      actorName: user.name,
      action: "invite_revoked",
      detail: `Invitation to ${done.inviteeEmail} withdrawn.`,
    });
  }
  revalidatePath("/sharing");
}

function parseKind(v: FormDataEntryValue | null): ShareKind | null {
  return v === "caregiver" || v === "professional" ? v : null;
}

export async function revokeShareAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const granteeId = String(formData.get("granteeId") ?? "");
  const kind = parseKind(formData.get("kind"));
  if (!granteeId || !kind) return;
  const repo = getRepository();
  const revoked = await repo.revokeShare(user.id, granteeId, kind, new Date().toISOString());
  if (revoked) {
    const grantee = await repo.findUserById(granteeId);
    await repo.appendAudit({
      patientId: user.id,
      actorId: user.id,
      actorName: user.name,
      action: "access_revoked",
      detail: `Access removed for ${grantee?.name ?? "a user"} (${kind}).`,
    });
  }
  revalidatePath("/sharing");
}

export async function setAlertAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const granteeId = String(formData.get("granteeId") ?? "");
  const kind = parseKind(formData.get("kind"));
  const enabled = formData.get("enabled") === "true";
  if (!granteeId || kind !== "caregiver") return; // missed-dose alerts go to caregivers only
  const repo = getRepository();
  const updated = await repo.setShareAlert(user.id, granteeId, kind, enabled);
  if (updated) {
    if (enabled) await ensureMonitored(user.id);
    const grantee = await repo.findUserById(granteeId);
    await repo.appendAudit({
      patientId: user.id,
      actorId: user.id,
      actorName: user.name,
      action: "alert_consent_changed",
      detail: `Missed-dose alerts ${enabled ? "turned on" : "turned off"} for ${grantee?.name ?? "a caregiver"}.`,
    });
  }
  revalidatePath("/sharing");
}

export async function acceptInvitationAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const token = String(formData.get("token") ?? "");
  const repo = getRepository();
  const invitation = token ? await repo.getInvitationByTokenHash(hashToken(token)) : null;
  // Re-checked here, on the server, at the moment of acceptance. The page that showed the button is not trusted.
  const check = evaluateInvitation(invitation, { email: user.email, isProfessional: Boolean(user.professional) }, new Date());
  if (!check.ok || !invitation) redirect(`/invite/${encodeURIComponent(token)}`);
  const now = new Date().toISOString();
  const resolved = await repo.resolveInvitation(invitation.patientId, invitation.id, "accepted", now);
  if (!resolved) redirect(`/invite/${encodeURIComponent(token)}`); // someone else got there first
  await repo.upsertShare({
    id: crypto.randomUUID(),
    patientId: invitation.patientId,
    granteeId: user.id,
    kind: invitation.kind,
    permission: invitation.permission,
    alertOnMissed: invitation.kind === "caregiver" && invitation.alertOnMissed,
    status: "active",
    createdAt: now,
  });
  if (invitation.kind === "caregiver" && invitation.alertOnMissed) await ensureMonitored(invitation.patientId);
  // The link only ever reached this address by real email, so redeeming it proves the mailbox is theirs.
  if (!user.emailVerifiedAt && acceptanceConfirmsEmail(invitation, user.email)) {
    await repo.updateUser(user.id, { emailVerifiedAt: now });
  }
  await repo.appendAudit({
    patientId: invitation.patientId,
    actorId: user.id,
    actorName: user.name,
    action: "access_granted",
    detail: `${user.name} accepted ${invitation.kind === "professional" ? "professional" : "caregiver"} access (${invitation.permission === "prescribe" ? "can update prescriptions" : "view only"}).`,
  });
  revalidatePath("/shared");
  redirect(`/shared/${invitation.patientId}`);
}

export async function declineInvitationAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const token = String(formData.get("token") ?? "");
  const repo = getRepository();
  const invitation = token ? await repo.getInvitationByTokenHash(hashToken(token)) : null;
  const check = evaluateInvitation(invitation, { email: user.email, isProfessional: true }, new Date());
  if (check.ok && invitation) {
    await repo.resolveInvitation(invitation.patientId, invitation.id, "declined", new Date().toISOString());
  }
  redirect("/dashboard");
}

/** A caregiver or professional ends their own access to a patient. */
export async function leaveShareAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const result = await leaveShare(
    getRepository(),
    user,
    String(formData.get("patientId") ?? ""),
    formData.get("kind"),
    new Date().toISOString(),
  );
  revalidatePath("/shared");
  redirect(`/shared?notice=${result === "left" ? "left_share" : "missing_share"}`);
}
