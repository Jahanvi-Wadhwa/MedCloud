import { localJsonRepository } from "./local-json";
import type { Repository } from "./types";

export type { Repository } from "./types";

/**
 * Chooses the data backend from DATA_BACKEND (server-side only).
 * "local" stores data in .data/medcloud.json on this machine — it is NOT AWS.
 * A DynamoDB repository will be added in Phase 3 behind the same interface.
 */
export function getRepository(): Repository {
  const backend = process.env.DATA_BACKEND ?? "local";
  if (backend === "local") return localJsonRepository;
  throw new Error(
    `DATA_BACKEND="${backend}" is not implemented yet. Use "local" until the DynamoDB repository is added.`,
  );
}
