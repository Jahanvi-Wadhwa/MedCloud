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
