import { createLocalObjectStore } from "./local-store";
import { createS3ObjectStore } from "./s3-store";
import type { ObjectStore } from "./store";

export type { ObjectStore } from "./store";

let cached: ObjectStore | undefined;

/**
 * DOCUMENT_STORE=local (default): files in .data/objects. NOT cloud storage.
 * DOCUMENT_STORE=s3: a private S3 bucket (needs S3_BUCKET and AWS_REGION).
 * Unknown values fail loudly instead of silently falling back to local files.
 */
export function getObjectStore(): ObjectStore {
  if (cached) return cached;
  const kind = process.env.DOCUMENT_STORE ?? "local";
  if (kind === "local") return (cached = createLocalObjectStore());
  if (kind === "s3") {
    const bucket = process.env.S3_BUCKET;
    const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    if (!bucket || !region) throw new Error('DOCUMENT_STORE="s3" needs S3_BUCKET and AWS_REGION.');
    return (cached = createS3ObjectStore({ bucket, region, endpoint: process.env.S3_ENDPOINT || undefined }));
  }
  throw new Error(`Unknown DOCUMENT_STORE="${kind}". Use "local" or "s3".`);
}
