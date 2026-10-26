import type { Metadata } from "next";
import { btnPrimary, btnSecondary } from "../../../../components/ui";
import { AccessDenied } from "../../../../components/ui-extra";
import { requireUser } from "../../../../lib/auth/current-user";
import { getRepository } from "../../../../lib/repository";
import { acceptInvitationAction, declineInvitationAction } from "../../../../lib/sharing/actions";
import { evaluateInvitation, problemMessage } from "../../../../lib/sharing/rules";
import { hashToken } from "../../../../lib/tokens";

export const instant = false;
export const metadata: Metadata = { title: "Invitation — MedCloud", robots: { index: false } };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const user = await requireUser();
  const { token } = await params;
  const repo = getRepository();
  const invitation = await repo.getInvitationByTokenHash(hashToken(decodeURIComponent(token)));
  const check = evaluateInvitation(invitation, { email: user.email, isProfessional: Boolean(user.professional) }, new Date());

  if (!check.ok || !invitation) {
    return (
      <div role="alert" className="mx-auto max-w-lg rounded-lg border border-line bg-surface px-6 py-8">
        <h1 className="font-display text-2xl text-ink">This invitation can’t be used</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{check.ok ? "" : problemMessage(check.problem)}</p>
        {!check.ok && check.problem === "wrong_account" ? (
          <p className="mt-2 text-sm text-muted">Sign out and sign in with the email address the invitation was sent to.</p>
        ) : null}
      </div>
    );
  }
  const patient = await repo.findUserById(invitation.patientId);
  if (!patient) return <AccessDenied />;

  const what =
    invitation.kind === "professional"
      ? invitation.permission === "prescribe"
        ? "view their medicines, schedule and adherence, and add or update their prescribed medicines"
        : "view their medicines, schedule and adherence"
      : "view their medicines, schedule and adherence history (view only)";

  return (
    <div className="mx-auto max-w-lg rounded-lg border border-line bg-surface p-6">
      <h1 className="font-display text-2xl text-ink">{patient.name} invited you</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink">
        If you accept, you will be able to {what}.
        {invitation.kind === "caregiver" && invitation.alertOnMissed
          ? " They have also asked that you receive an email if they miss a dose."
          : ""}
      </p>
      <p className="mt-2 text-sm text-muted">
        {patient.name} can withdraw this at any time. You will not be able to record doses on their behalf.
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <form action={acceptInvitationAction}>
          <input type="hidden" name="token" value={decodeURIComponent(token)} />
          <button type="submit" className={btnPrimary}>Accept</button>
        </form>
        <form action={declineInvitationAction}>
          <input type="hidden" name="token" value={decodeURIComponent(token)} />
          <button type="submit" className={btnSecondary}>Decline</button>
        </form>
      </div>
    </div>
  );
}
