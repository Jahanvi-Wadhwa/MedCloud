import { createDynamoRepository } from "./dynamodb";
import { localJsonRepository } from "./local-json";
import type { Repository } from "./types";

export type { Repository } from "./types";

let dynamo: Repository | undefined;

/**
 * Chooses the data backend from DATA_BACKEND (server-side only).
 *  - "local" (default): .data/medcloud.json on this machine. NOT cloud storage; for development.
 *  - "dynamodb": Amazon DynamoDB. Needs DYNAMODB_TABLE and AWS_REGION; credentials come from the
 *    standard AWS provider chain (never from this code or the repository).
 * An unknown value or missing setting fails loudly instead of silently falling back to local files.
 */
export function getRepository(): Repository {
  const backend = process.env.DATA_BACKEND ?? "local";
  if (backend === "local") return localJsonRepository;
  if (backend === "dynamodb") {
    const tableName = process.env.DYNAMODB_TABLE;
    const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    if (!tableName || !region) {
      throw new Error('DATA_BACKEND="dynamodb" needs DYNAMODB_TABLE and AWS_REGION to be set.');
    }
    dynamo ??= createDynamoRepository({ tableName, region, endpoint: process.env.DYNAMODB_ENDPOINT || undefined });
    return dynamo;
  }
  throw new Error(`Unknown DATA_BACKEND="${backend}". Use "local" or "dynamodb".`);
}
