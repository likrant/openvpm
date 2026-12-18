import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  rmdir,
  unlink,
} from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { PRACTICE_BACKUP_JSON_MAX_BYTES } from "./backup/policy";
import type { ObjectReadResult, StoredObjectWrite } from "./s3";

// A fixed header keeps metadata and bytes together in one bounded read.
// SHA-256 binds the padded MIME field and payload to the logical key.
const HEADER = 32 + 256;
const MIME = /^[\x20-\x7e]{1,256}$/;

function digest(id: string, type: Buffer, body: Buffer) {
  return createHash("sha256").update(id).update(type).update(body).digest();
}

async function location(root: string, key: string) {
  if (
    !isAbsolute(root) ||
    dirname(resolve(root)) === resolve(root) ||
    /(^|[\\/])(public|\.next)([\\/]|$)/i.test(root) ||
    resolve(root) !== (await realpath(root)) ||
    !(await lstat(root)).isDirectory() ||
    Buffer.from(key).toString() !== key ||
    /[\\:\x00-\x1f]/.test(key) ||
    key.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("Invalid filesystem storage location");

  // No user-controlled path components, even on case-insensitive mounts.
  const id = createHash("sha256").update(key).digest("hex");
  return { id, dir: join(root, id) };
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

async function exists(dir: string) {
  const stat = await lstat(dir).catch((error) => {
    if (!missing(error)) throw error;
  });
  if (stat && !stat.isDirectory()) throw new Error("Invalid object directory");
  return !!stat;
}

export async function writeFilesystem(
  root: string,
  key: string,
  body: Buffer,
  contentType: string,
  checksum: string | undefined,
  signal: AbortSignal,
): Promise<StoredObjectWrite> {
  const { id, dir } = await location(root, key);
  if (
    typeof contentType !== "string" ||
    !MIME.test(contentType) ||
    body.length > PRACTICE_BACKUP_JSON_MAX_BYTES
  )
    throw new Error("Invalid filesystem object");
  const etag = createHash("sha256").update(body).digest("hex");
  if (checksum !== undefined && checksum !== etag)
    throw new Error("Checksum mismatch");

  signal.throwIfAborted();
  const stage = join(root, ".pending-" + randomUUID());
  const path = join(stage, "object");
  await mkdir(stage, { mode: 0o700 });
  try {
    const file = await open(path, "wx", 0o600);
    try {
      const type = Buffer.alloc(256);
      type.write(contentType);
      await file.writeFile(Buffer.concat([digest(id, type, body), type]), {
        signal,
      });
      await file.writeFile(body, { signal });
      await file.sync();
    } finally {
      await file.close();
    }
    signal.throwIfAborted();
    // A rename cannot replace a non-empty directory. Concurrent writers
    // converge via the managed upload's existing read-back verification.
    await rename(stage, dir);
  } catch (error) {
    await unlink(path).catch(() => undefined);
    await rmdir(stage).catch(() => undefined);
    throw error;
  }
  return {
    url: "/api/files/" + key.split("/").map(encodeURIComponent).join("/"),
    etag,
  };
}

export async function readFilesystem(
  root: string,
  key: string,
  maxBytes: number | undefined,
  signal: AbortSignal,
): Promise<ObjectReadResult> {
  const { id, dir } = await location(root, key);
  if (!(await exists(dir))) return { status: "missing" };
  const path = join(dir, "object");
  if (!(await lstat(path)).isFile()) return { status: "failed" };
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    const limit = Math.min(
      maxBytes ?? Infinity,
      PRACTICE_BACKUP_JSON_MAX_BYTES,
    );
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size < HEADER ||
      !(stat.size <= HEADER + limit)
    )
      return { status: "failed" };
    // Bound the allocation even if the file grows after stat().
    const data = Buffer.alloc(stat.size);
    for (let offset = 0; offset < data.length; ) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(data, offset, data.length - offset);
      if (!bytesRead) return { status: "failed" };
      offset += bytesRead;
    }
    const type = data.subarray(32, HEADER);
    const contentType = type.toString("latin1").replace(/\0+$/, "");
    const body = data.subarray(HEADER);
    if (
      !MIME.test(contentType) ||
      !digest(id, type, body).equals(data.subarray(0, 32))
    )
      return { status: "failed" };
    return {
      status: "available",
      body,
      contentType,
      etag: createHash("sha256").update(body).digest("hex"),
    };
  } finally {
    await file.close();
  }
}

export async function deleteFilesystem(root: string, key: string) {
  const { dir } = await location(root, key);
  if (!(await exists(dir))) return;
  try {
    // Unpublish in one step. A retry or new upload cannot lose its bytes
    // to cleanup from an earlier deletion.
    const retired = join(root, ".pending-" + randomUUID());
    await rename(dir, retired);
    if (!(await exists(retired))) return;
    await unlink(join(retired, "object"));
    await rmdir(retired);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export async function probeFilesystem(root: string, signal: AbortSignal) {
  const key = "health/" + randomUUID();
  await writeFilesystem(
    root,
    key,
    Buffer.from("ok"),
    "text/plain",
    undefined,
    signal,
  );
  try {
    const result = await readFilesystem(root, key, 2, signal);
    if (result.status !== "available") throw new Error("Storage probe failed");
  } finally {
    await deleteFilesystem(root, key);
  }
}

// Bound the caller's wait even when a network mount stalls in a syscall.
// Do not expose native filesystem errors (which include absolute paths).
export async function filesystemOperation<T>(
  signal: AbortSignal,
  run: () => Promise<T>,
) {
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(), { once: true }),
      ),
    ]);
  } catch {
    throw new Error("Filesystem storage operation failed");
  }
}
