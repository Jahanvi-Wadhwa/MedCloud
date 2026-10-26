import type { Repository } from "./repository/types";
import type { ProfessionalRole, Share } from "./types";

export type Access =
  | { kind: "self" }
  | { kind: "caregiver"; share: Share; canPrescribe: false }
  | { kind: "professional"; share: Share; canPrescribe: boolean };

export interface Viewer {
  id: string;
  professional?: { role: ProfessionalRole };
}

/**
 * Decides whether `viewer` may see `patientId`'s data, from the authoritative share record.
 * Returns null for "no access" and "no such patient" alike, so existence is not revealed.
 */
export async function resolveAccess(repo: Repository, viewer: Viewer, patientId: string): Promise<Access | null> {
  if (!patientId) return null;
  if (viewer.id === patientId) return { kind: "self" };
  if (viewer.professional) {
    const share = await repo.getShare(patientId, viewer.id, "professional");
    if (share?.status === "active") {
      return { kind: "professional", share, canPrescribe: share.permission === "prescribe" };
    }
  }
  const share = await repo.getShare(patientId, viewer.id, "caregiver");
  if (share?.status === "active") return { kind: "caregiver", share, canPrescribe: false };
  return null;
}

/**
 * The shares a grantee may currently use, for the "Shared with me" list. The grantee-side copy is only
 * a discovery index and can be stale (for example after a failed second write on revoke), so each
 * entry is confirmed against the authoritative patient-side record before anything is shown.
 * Returns the authoritative records, never the copies.
 */
export async function listActiveGrants(repo: Repository, granteeId: string): Promise<Share[]> {
  const copies = await repo.listSharesByGrantee(granteeId);
  const confirmed = await Promise.all(
    copies
      .filter((c) => c.status === "active")
      .map((c) => repo.getShare(c.patientId, granteeId, c.kind)),
  );
  return confirmed.filter((s): s is Share => s !== null && s.status === "active");
}
