import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { STORAGE_KEY_RE } from "./validation";
import type { ObjectStore } from "./store";

type Send = (command: unknown) => Promise<unknown>;

/**
 * Private Amazon S3 bucket. NOT TESTED AGAINST REAL AWS. Only the unit tests with a fake client have run.
 *  - Objects are written with server-side encryption and no ACL; the bucket must have
 *    "Block all public access" on (see docs/DEPLOYMENT.md). Nothing here makes an object public.
 *  - Downloads never use public URLs: the app authorizes the viewer, then streams the bytes.
 *  - Credentials come from the AWS provider chain (instance role / environment), never from code.
 * `send` can be injected for tests.
 */
export function createS3ObjectStore(options: {
  bucket: string;
  region: string;
  /** Only for an S3-compatible emulator on your own machine (path-style addressing). Never set against real AWS. */
  endpoint?: string;
  send?: Send;
}): ObjectStore {
  const client = options.send
    ? undefined
    : new S3Client({ region: options.region, ...(options.endpoint ? { endpoint: options.endpoint, forcePathStyle: true } : {}) });
  const send: Send = options.send ?? ((c) => client!.send(c as never));
  const check = (key: string) => {
    if (!STORAGE_KEY_RE.test(key)) throw new Error("Invalid storage key.");
  };
  return {
    kind: "s3",
    description: `private Amazon S3 bucket “${options.bucket}” (${options.region})`,
    async put(key, bytes, contentType) {
      check(key);
      await send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          ServerSideEncryption: "AES256",
          CacheControl: "private, no-store",
        }),
      );
    },
    async get(key) {
      check(key);
      try {
        const out = (await send(new GetObjectCommand({ Bucket: options.bucket, Key: key }))) as {
          Body?: { transformToByteArray(): Promise<Uint8Array> };
        };
        return out.Body ? await out.Body.transformToByteArray() : null;
      } catch (err) {
        if ((err as { name?: string }).name === "NoSuchKey") return null;
        throw err;
      }
    },
    async delete(key) {
      check(key);
      await send(new DeleteObjectCommand({ Bucket: options.bucket, Key: key }));
    },
  };
}
