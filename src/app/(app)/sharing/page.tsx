import type { Metadata } from "next";
import { InviteForm } from "../../../components/sharing/InviteForm";
import { EmptyState, PageHeading, btnSecondary } from "../../../components/ui";
import { requireUser } from "../../../lib/auth/current-user";
import { formatRecordedAt } from "../../../lib/dates";
import { getNotifier } from "../../../lib/notify";
import { getRepository } from "../../../lib/repository";
import { revokeInvitationAction, revokeShareAction, setAlertAction } from "../../../lib/sharing/actions";
import { alertState } from "../../../lib/sharing/rules";
import { getTodayData } from "../../../lib/today";
import type { Invitation } from "../../../lib/types";

export const instant = false;
export const metadata: Metadata = { title: "Care team — MedCloud", robots: { index: false } };

function stillPending(invitations: Invitation[]): Invitation[] {
  const now = Date.now();
  return invitations.filter((i) => i.status === "pending" && Date.parse(i.expiresAt) > now);
}

export default async function SharingPage() {
  const user = await requireUser();
  const repo = getRepository();
  const { timeZone } = await getTodayData(user.id);
  const [shares, invitations, audit] = await Promise.all([
    repo.listSharesByPatient(user.id),
    repo.listInvitations(user.id),
    repo.listAudit(user.id, 30),
  ]);
  const active = shares.filter((s) => s.status === "active");
  const grantees = new Map(
    (await Promise.all(active.map((s) => repo.findUserById(s.granteeId)))).filter(Boolean).map((u) => [u!.id, u!]),
  );
  const names = new Map([...grantees].map(([id, u]) => [id, u.name]));
  const channelDelivers = getNotifier().delivers;
  const pending = stillPending(invitations);

  return (
    <>
      <PageHeading
        title="Care team"
        subtitle="Choose who can see your medicines and adherence. You can withdraw access at any time."
      />

      <section aria-labelledby="invite-heading" className="rounded-lg border border-line bg-surface p-5">
        <h2 id="invite-heading" className="font-display text-xl text-ink">Invite someone</h2>
        <p className="mb-4 mt-1 text-sm text-muted">
          They must sign in with the email address you enter. Caregivers can only look; they can’t change your medicines or record doses for you.
        </p>
        <InviteForm canInviteProfessional />
      </section>

      <section aria-labelledby="active-heading" className="mt-8">
        <h2 id="active-heading" className="font-display text-2xl text-ink">People with access</h2>
        {active.length === 0 ? (
          <div className="mt-3"><EmptyState title="Nobody has access yet">Invite a caregiver, doctor or pharmacist above.</EmptyState></div>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {active.map((s) => (
              <li key={`${s.kind}-${s.granteeId}`} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium text-ink">{names.get(s.granteeId) ?? "Unknown user"}</p>
                  <p className="text-sm text-muted">
                    {s.kind === "professional" ? "Doctor or pharmacist" : "Caregiver"} ·{" "}
                    {s.permission === "prescribe" ? "can view and update prescriptions" : "view only"}
                  </p>
                  {s.kind === "caregiver" ? (
                    <p className="text-sm text-muted">
                      Missed-dose alerts: {alertState(s, grantees.get(s.granteeId), channelDelivers) === "off" ? "off" : "on"}
                      {alertState(s, grantees.get(s.granteeId), channelDelivers) === "on_unconfirmed"
                        ? " — not being sent yet, because this person hasn’t confirmed their email address"
                        : ""}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {s.kind === "caregiver" ? (
                    <form action={setAlertAction}>
                      <input type="hidden" name="granteeId" value={s.granteeId} />
                      <input type="hidden" name="kind" value={s.kind} />
                      <input type="hidden" name="enabled" value={String(!s.alertOnMissed)} />
                      <button type="submit" className={btnSecondary}>{s.alertOnMissed ? "Turn alerts off" : "Turn alerts on"}</button>
                    </form>
                  ) : null}
                  <form action={revokeShareAction}>
                    <input type="hidden" name="granteeId" value={s.granteeId} />
                    <input type="hidden" name="kind" value={s.kind} />
                    <button
                      type="submit"
                      aria-label={`Remove access for ${names.get(s.granteeId) ?? "this person"}`}
                      className="inline-flex items-center justify-center rounded-md border border-missed bg-surface px-4 py-2.5 text-sm font-medium text-missed transition-colors hover:bg-missed-soft"
                    >
                      Remove access
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {pending.length > 0 ? (
        <section aria-labelledby="pending-heading" className="mt-8">
          <h2 id="pending-heading" className="font-display text-2xl text-ink">Pending invitations</h2>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {pending.map((i) => (
              <li key={i.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium text-ink">{i.inviteeEmail}</p>
                  <p className="text-sm text-muted">
                    {i.kind === "professional" ? "Doctor or pharmacist" : "Caregiver"} · expires {formatRecordedAt(i.expiresAt, timeZone)}
                  </p>
                </div>
                <form action={revokeInvitationAction}>
                  <input type="hidden" name="id" value={i.id} />
                  <button type="submit" className={btnSecondary}>Withdraw</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="audit-heading" className="mt-8">
        <h2 id="audit-heading" className="font-display text-2xl text-ink">Activity log</h2>
        <p className="mt-1 text-sm text-muted">Sharing changes and any changes made to your prescriptions by others.</p>
        {audit.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {audit.map((e) => (
              <li key={e.id} className="py-3 text-sm">
                <p className="text-ink">{e.detail}</p>
                <p className="mt-0.5 text-xs text-muted">{e.actorName} · {formatRecordedAt(e.at, timeZone)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
