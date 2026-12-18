import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  checkObjectStorageHealth,
  deleteFile,
  getObject,
  getSignedUrl,
  readPrimaryObject,
  uploadFile,
  uploadManagedFile,
} from "../s3";
import { writeFilesystem } from "../filesystem-storage";

const key = "clinic/documents/кіт 🐈.pdf";
const body = Buffer.from([0, 255, 13, 10, 128]);
const mime = "application/pdf";
const sha = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
let base: string;
let root: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "openvpm-")));
  root = join(base, "private");
  await mkdir(root);
  vi.stubEnv("FILE_STORAGE_PROVIDER", "filesystem");
  vi.stubEnv("FILE_STORAGE_PATH", root);
  vi.stubEnv("S3_ACCESS_KEY", "");
  vi.stubEnv("S3_SECRET_KEY", "");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});

it("persists binary objects across reloads without direct URLs or version claims", async () => {
  expect(await readPrimaryObject(key)).toEqual({ status: "missing" });
  const result = await uploadManagedFile(key, body, mime, sha(body));
  expect(result).toEqual({
    url: "/api/files/" + encodeURI(key),
    etag: sha(body),
  });
  vi.resetModules();
  const storage = await import("../s3");
  expect(
    await storage.readPrimaryObject(key, { maxBytes: body.length }),
  ).toEqual({
    status: "available",
    body,
    contentType: mime,
    etag: sha(body),
  });
  expect(await readPrimaryObject(key, { maxBytes: 4 })).toEqual({
    status: "failed",
  });
  expect(await readPrimaryObject(key, { versionId: result.etag })).toEqual({
    status: "failed",
  });
  await expect(getSignedUrl(key)).rejects.toThrow("proxy");
  await deleteFile(key);
  await deleteFile(key);
  expect(await getObject(key)).toBeNull();
});

it("rejects mismatched checksums, invalid metadata and tampered bytes", async () => {
  await expect(uploadManagedFile(key, body, mime, "wrong")).rejects.toThrow();
  await expect(uploadFile(key, body, "text/plain\r\nX: bad")).rejects.toThrow();
  await uploadFile(key, body, mime);
  const path = join(root, sha(key), "object");
  const data = await readFile(path);
  data[data.length - 1] ^= 1;
  await writeFile(path, data);
  expect(await readPrimaryObject(key)).toEqual({ status: "failed" });
  await expect(uploadFile(key, body, mime)).rejects.toThrow();
});

it("publishes only one complete object under contention", async () => {
  const bodies = [body, Buffer.alloc(65536, 7), Buffer.from("third")];
  const writes = await Promise.allSettled(
    bodies.map((b) => uploadFile(key, b, mime)),
  );
  expect(writes.filter((w) => w.status === "fulfilled")).toHaveLength(1);
  expect((await getObject(key))?.body).toEqual(
    bodies[writes.findIndex((w) => w.status === "fulfilled")],
  );
  await expect(uploadFile(key, body, mime)).rejects.toThrow();
  expect(await readdir(root)).toEqual([sha(key)]);
  expect(await getObject(key.toUpperCase())).toBeNull();
});

it("cleans up an interrupted write and probes the mount without residue", async () => {
  const signal = new AbortController().signal;
  vi.spyOn(signal, "throwIfAborted")
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw new Error("Interrupted before publication");
    });
  await expect(
    writeFilesystem(root, key, body, mime, undefined, signal),
  ).rejects.toThrow("Interrupted");
  expect(await readPrimaryObject(key)).toEqual({ status: "missing" });
  expect((await checkObjectStorageHealth()).ok).toBe(true);
  expect(await readdir(root)).toEqual([]);
});

it.each(["", "relative", "absent", "public"])(
  "fails closed for path %j",
  async (path) => {
    if (path === "public") await mkdir(join(base, path));
    vi.stubEnv(
      "FILE_STORAGE_PATH",
      path === "absent" || path === "public" ? join(base, path) : path,
    );
    expect((await checkObjectStorageHealth()).ok).toBe(false);
    await expect(uploadFile(key, body, mime)).rejects.toThrow(
      /^Filesystem storage operation failed$/,
    );
    expect(await readPrimaryObject(key)).toEqual({ status: "failed" });
  },
);

it.each([
  "",
  "/file",
  "../x",
  "a/../x",
  "a/./b",
  "a//b",
  "a\\..\\x",
  "C:/file",
  "x\0",
])("rejects unsafe key %j", async (unsafe) => {
  await expect(uploadFile(unsafe, body, mime)).rejects.toThrow();
  await expect(deleteFile(unsafe)).rejects.toThrow();
  expect(await readPrimaryObject(unsafe)).toEqual({ status: "failed" });
});

it.skipIf(process.platform === "win32")(
  "rejects a linked object file",
  async () => {
    await uploadFile(key, body, mime);
    const path = join(root, sha(key), "object");
    const outside = join(base, "outside");
    await writeFile(outside, await readFile(path));
    await rm(path);
    await symlink(outside, path);
    expect(await readPrimaryObject(key)).toEqual({ status: "failed" });
    await deleteFile(key);
    expect((await readFile(outside)).length).toBeGreaterThan(0);
  },
);

it("does not follow a linked directory on read, write or delete", async () => {
  const outside = join(base, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "object"), body);
  await symlink(outside, join(root, sha(key)), "junction");
  expect(await readPrimaryObject(key)).toEqual({ status: "failed" });
  await expect(uploadFile(key, body, mime)).rejects.toThrow();
  await expect(deleteFile(key)).rejects.toThrow();
  expect(await readFile(join(outside, "object"))).toEqual(body);
});
