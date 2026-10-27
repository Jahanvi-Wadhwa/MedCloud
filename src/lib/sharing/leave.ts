// A caregiver or professional stops viewing a patient. Pure of Next.js so it can be tested on both
// storage backends. Authorization is structural: the share looked up is always (patientId, the
// signed-in user, kind), so nobody can end anybody else's access with it, and the patient's other
// care-team members are never touched.
import type { Repository } from "../repository/types";

export type LeaveResult = "left" | "not_found";

export async function leaveShare(
  repo: Repository,
  viewer: { id: string; name: string },
  patientId: string,
  kind: unknown,
  at: string,
): Promise<LeaveResult> {
  if ((kind !== "caregiver" && kind !== "professional") || !patientId || patientId === viewer.id) return "not_found";
  const revoked = await repo.revokeShare(patientId, viewer.id, kind, at);
  if (!revoked) return "not_found";
  await repo.appendAudit({
    patientId,
    actorId: viewer.id,
    actorName: viewer.name,
    action: "access_left",
    detail: `${viewer.name} stopped viewing as ${kind === "professional" ? "a doctor or pharmacist" : "a caregiver"}. Their access, and any missed-dose alerts to them, ended.`,
  });
  return "left";
}
