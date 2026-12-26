import { fileHash } from "./file-hash";

const digests = new WeakMap<Blob, Promise<string>>();

/** The SHA-256 of a file as hexadecimal digits, worked out once for each file: reports name the file they are about. */
export function fileSha256(file: Blob): Promise<string> {
  const known = digests.get(file);
  if (known) return known;
  const digest = fileHash(file);
  digests.set(file, digest);
  digest.catch(() => digests.delete(file));
  return digest;
}
