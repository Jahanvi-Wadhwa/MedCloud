import "server-only";
import { resolveAccess, type Access } from "./access-core";
import type { SafeUser } from "./auth/current-user";
import { getRepository } from "./repository";
import type { Share } from "./types";

export type { Access } from "./access-core";

/** The single place pages and actions ask "may this signed-in user see that patient?". Checked on every call. */
export function getAccess(viewer: SafeUser, patientId: string): Promise<Access | null> {
  return resolveAccess(getRepository(), viewer, patientId);
}

/** Everyone currently allowed to see this patient, for alerts and document visibility. */
export async function activeSharesFor(patientId: string): Promise<Share[]> {
  return (await getRepository().listSharesByPatient(patientId)).filter((s) => s.status === "active");
}
