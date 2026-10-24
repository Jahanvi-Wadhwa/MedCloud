import type { Access } from "../access-core";
import type { StoredDocument } from "../types";

/**
 * May this viewer open this document? The owner always may. A caregiver or professional with an
 * active share may only if the owner marked this specific document as shared with their care team.
 * `access` must come from resolveAccess for the document's OWNER, never for a user-supplied id.
 */
export function canViewDocument(access: Access | null, doc: Pick<StoredDocument, "sharedWithCareTeam">): boolean {
  if (!access) return false;
  if (access.kind === "self") return true;
  return doc.sharedWithCareTeam;
}
