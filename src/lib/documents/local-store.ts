import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { STORAGE_KEY_RE } from "./validation";
import type { ObjectStore } from "./store";

/**
 * Development storage: files under ./.data/objects. NOT cloud storage and not encrypted.
 * Keys must match the exact shape the server generates, and the resolved path must stay inside
 * the base directory, so a bad key can never read or write elsewhere.
 */
export function createLocalObjectStore(
  baseDir: string = path.join(process.env.MEDCLOUD_DATA_DIR ?? path.join(process.cwd(), ".data"), "objects"),
): ObjectStore {
  // The path is a runtime data directory, not source code: keep the bundler from tracing the project for it.
  const root = path.resolve(/*turbopackIgnore: true*/ baseDir);
  function resolveKey(key: string): string {
    if (!STORAGE_KEY_RE.test(key)) throw new Error("Invalid storage key.");
    const full = path.resolve(/*turbopackIgnore: true*/ root, key);
    if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key.");
    return full;
  }
  return {
    kind: "local",
    description: "a local folder on this computer (development mode, not cloud storage)",
    async put(key, bytes) {
      const file = resolveKey(key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(resolveKey(key)));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async delete(key) {
      await rm(resolveKey(key), { force: true });
    },
  };
}
