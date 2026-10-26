/** Where document bytes live. Metadata, ownership and sharing live in the repository, not here. */
export interface ObjectStore {
  /** "local" = a folder on this computer (development). "s3" = a private Amazon S3 bucket. */
  readonly kind: "local" | "s3";
  readonly description: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Null when the object does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Deleting something that is already gone is not an error. */
  delete(key: string): Promise<void>;
}
