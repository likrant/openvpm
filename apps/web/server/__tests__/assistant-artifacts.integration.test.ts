import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
import * as schema from "../../../../packages/db/schema/index";
import {
  cleanupArtifact,
  listArtifacts,
  readArtifact,
  reservation,
  reserveArtifact,
} from "../assistant-artifacts";
import { withSystem } from "@/lib/tenant-db";
import {
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILES_MAX,
} from "@/lib/assistant/proposal";

const body = Buffer.from("%PDF-1.4\n%%EOF");
const input = {
  threadId: randomUUID(),
  eventId: randomUUID(),
  ordinal: 1,
  mimeType: "application/pdf" as const,
  sizeBytes: body.length,
  checksumSha256: createHash("sha256").update(body).digest("hex"),
};
it("rejects oversized, unknown or excess attachments before staging", () => {
  for (const bad of [
    { ordinal: 0 },
    { ordinal: ASSISTANT_FILES_MAX + 1 },
    { sizeBytes: ASSISTANT_FILE_MAX + 1 },
    { mimeType: "text/html" },
    { storageKey: "override" },
  ])
    expect(reservation.safeParse({ ...input, ...bad }).success).toBe(false);
});

it
  .skipIf(process.env.ASSISTANT_ARTIFACT_TEST !== "1")
  .each(["filesystem", "s3"])(
  "stages private verified bytes and retries cleanup with %s",
  async (provider) => {
    const root = await mkdtemp(join(tmpdir(), "assistant-storage-"));
    let stored: Buffer | undefined;
    let failDelete = true;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url!, "http://localhost");
      if (!url.pathname.startsWith("/staging/assistant-staging/")) {
        res.writeHead(400).end();
        return;
      }
      if (req.method === "PUT") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        stored = Buffer.concat(chunks);
        res.setHeader("x-amz-version-id", "v1");
        res.end();
        return;
      }
      if (req.method === "DELETE") {
        if (failDelete || url.searchParams.get("versionId") !== "v1") {
          res.writeHead(403).end();
          return;
        }
        stored = undefined;
        res.writeHead(204).end();
        return;
      }
      if (!stored) {
        res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>");
        return;
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("x-amz-version-id", "v1");
      res.end(stored);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No fixture");
    vi.stubEnv("FILE_STORAGE_PROVIDER", provider)
      .stubEnv("FILE_STORAGE_PATH", root)
      .stubEnv("S3_ENDPOINT", "http://127.0.0.1:" + address.port)
      .stubEnv("S3_BUCKET", "staging")
      .stubEnv("S3_ACCESS_KEY", "synthetic")
      .stubEnv("S3_SECRET_KEY", "synthetic");
    const options = {
      host: "127.0.0.1",
      port: 64807,
      database: "artifacts_test",
    };
    const owner = postgres({
      ...options,
      user: "postgres",
      password: process.env.POSTGRES_PASSWORD,
    });
    const app = postgres({
      ...options,
      user: "openpims_app",
      password: process.env.OPENPIMS_APP_DB_PASSWORD,
    });
    const db = drizzle(app, { schema });
    const user = { id: randomUUID() },
      practiceId = randomUUID(),
      threadId = randomUUID(),
      eventId = randomUUID();
    const ctx = { db, user, practiceId };
    try {
      await owner`insert into practices(id,name) values(${practiceId},'Synthetic')`;
      const colleague = randomUUID();
      for (const id of [user.id, colleague])
        await owner`insert into users(id,practice_id,email,name,password_hash,role) values(${id},${practiceId},${id + "@example.invalid"},'Synthetic','unused','admin')`;
      await owner`insert into assistant_threads(id,practice_id,created_by,language) values(${threadId},${practiceId},${user.id},'uk')`;
      await owner`insert into assistant_events(id,practice_id,thread_id,sequence,event_type,actor_type,actor_id) values(${eventId},${practiceId},${threadId},1,'message.received','user',${user.id})`;
      const params = { ...input, threadId, eventId };
      const row = await reserveArtifact(ctx, params);
      expect(await reserveArtifact(ctx, params)).toEqual(row);
      await expect(
        reserveArtifact(ctx, { ...params, sizeBytes: 1 }),
      ).rejects.toThrow();
      await expect(
        readArtifact(ctx, threadId, row.id, Buffer.alloc(body.length)),
      ).rejects.toThrow();
      await readArtifact(ctx, threadId, row.id, body);
      await expect(
        readArtifact({ ...ctx, user: { id: colleague } }, threadId, row.id),
      ).rejects.toThrow();
      await expect(
        readArtifact({ ...ctx, practiceId: randomUUID() }, threadId, row.id),
      ).rejects.toThrow();
      expect(await listArtifacts(ctx, threadId)).toMatchObject([
        { id: row.id, storageStatus: "available" },
      ]);
      expect((await readArtifact(ctx, threadId, row.id)).body).toEqual(body);
      expect(
        await owner`select id from files where practice_id=${practiceId}`,
      ).toHaveLength(0);
      // Simulate a lost commit after a successful PUT.
      await owner`update assistant_artifacts set storage_status='pending_upload', verified_at=null where id=${row.id}`;
      expect((await readArtifact(ctx, threadId, row.id)).body).toEqual(body);
      const expire = () =>
        owner`update assistant_artifacts set expires_at=now()-interval '1 minute' where id=${row.id}`;
      await expire();
      await expect(readArtifact(ctx, threadId, row.id)).rejects.toThrow();
      const task = randomUUID();
      await owner`insert into assistant_tasks(id,practice_id,thread_id,created_by,origin_event_id,kind,title)
 values(${task},${practiceId},${threadId},${user.id},${eventId},'document.attach','Synthetic')`;
      await owner`insert into assistant_task_sources(practice_id,thread_id,task_id,task_revision,event_id,artifact_id,source_role,disposition)
 values(${practiceId},${threadId},${task},1,${eventId},${row.id},'primary','attach')`;
      expect(await withSystem(db, cleanupArtifact)).toBe("empty");
      await owner`update assistant_tasks set status='expired' where id=${task}`;
      await owner`insert into assistant_operations(practice_id,thread_id,task_id,task_revision,operation_type,sequence,idempotency_key,executed_by,request_hash,status)
 values(${practiceId},${threadId},${task},1,'promote',1,${randomUUID()},${user.id},${params.checksumSha256},'reconciling')`;
      expect(await withSystem(db, cleanupArtifact)).toBe("empty");
      await owner`update assistant_operations set status='cancelled' where task_id=${task}`;
      if (provider === "s3") {
        expect(await withSystem(db, cleanupArtifact)).toBe("retry");
        failDelete = false;
        await expire();
      }
      expect(await withSystem(db, cleanupArtifact)).toBe("deleted");
      expect(await withSystem(db, cleanupArtifact)).toBe("empty");
      expect(stored).toBeUndefined();
    } finally {
      await Promise.all([owner.end(), app.end()]);
      server.close();
      server.closeAllConnections();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  },
);
