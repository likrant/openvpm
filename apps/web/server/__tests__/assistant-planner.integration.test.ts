import { it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../../../packages/db/schema/index";
import { example } from "@/lib/assistant/plan";
import type { TRPCContext } from "../trpc";
const generate = vi.hoisted(() => vi.fn());
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateText: generate,
}));
vi.mock("@/lib/agent/runner", () => ({
  configuredModel: () => ({}),
  configuredModelId: () => "test",
  thinkingProviderOptions: () => undefined,
}));
vi.mock("@/lib/scribe/guards", () => ({
  assertMayCallProvider: vi.fn(),
  recordScribeAudit: vi.fn(),
}));
vi.mock("@/lib/ai/model-usage", () => ({ modelUsageFromSdk: () => null, addModelUsage: () => null }));
vi.mock("@/lib/billing/usage", () => ({ recordUsageEvent: vi.fn() }));
it.skipIf(process.env.ASSISTANT_ARTIFACT_TEST !== "1")(
  "preserves delayed speech order and rejects plans that raced another tab",
  async () => {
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
    const user = {
      id: randomUUID(),
      email: randomUUID() + "@example.invalid",
      practiceId: randomUUID(),
      name: "Synthetic",
      role: "admin",
    };
    vi.stubEnv(
      "DATABASE_URL",
      "postgres://openpims_app:" +
        process.env.OPENPIMS_APP_DB_PASSWORD +
        "@127.0.0.1:64807/artifacts_test",
    );
    try {
      await owner`insert into practices(id,name,subscription_tier) values(${user.practiceId},'Synthetic','enterprise')`;
      await owner`insert into users(id,practice_id,email,name,password_hash,role) values(${user.id},${user.practiceId},${user.email},'Synthetic','unused','admin')`;
      const { assistantPlannerRouter } =
        await import("../routers/assistant-planner");
      const caller = assistantPlannerRouter.createCaller({
        db,
        session: { user, expires: "2099-01-01" },
      } as TRPCContext);
      const { id: threadId } = await caller.start({ language: "uk" });
      const voice = await caller.receive({ threadId, mode: "voice", text: "" });
      const second = await caller.receive({
        threadId,
        mode: "text",
        text: "Sample",
      });
      await caller.transcript({
        threadId,
        eventId: voice.id,
        text: "Find Sample",
      });
      generate.mockResolvedValue({ output: example, usage: {} });
      const first = await caller.propose({ threadId, eventId: voice.id });
      expect(first.added).toHaveLength(1);
      const { reserveArtifact } = await import("../assistant-artifacts");
      await expect(
        reserveArtifact(
          { db, user, practiceId: user.practiceId },
          {
            threadId,
            eventId: voice.id,
            ordinal: 1,
            mimeType: "application/pdf",
            sizeBytes: 512,
            checksumSha256: "a".repeat(64),
          },
        ),
      ).rejects.toThrow("Use a new message for late attachments");
      expect(first.changes[0]?.sources[0]?.eventId).toBe(voice.id);
      expect(
        await owner`select event_id from assistant_task_sources where thread_id=${threadId}`,
      ).toMatchObject([{ event_id: voice.id }]);
      expect(
        await owner`select sequence from assistant_events where thread_id=${threadId} order by sequence`,
      ).toEqual([1, 2, 3, 4].map((sequence) => ({ sequence })));
      await expect(
        caller.propose({ threadId, eventId: voice.id }),
      ).rejects.toThrow();
      generate.mockImplementationOnce(async () => {
        await caller.receive({ threadId, mode: "text", text: "Wait" });
        return { output: example, usage: {} };
      });
      await expect(
        caller.propose({ threadId, eventId: second.id }),
      ).rejects.toThrow();
      expect(
        await owner`select id from assistant_tasks where thread_id=${threadId}`,
      ).toHaveLength(1);
      const base = example.changes[0]!;
      generate.mockResolvedValueOnce({
        output: {
          reply: "",
          changes: ["client.create", "patient.create", "patient.find"].map(
            (kind) => ({ ...base, kind }),
          ),
        },
        usage: {},
      });
      const batch = await caller.propose({ threadId, eventId: second.id });
      const [client, patient, other] = batch.added;
      const before = await caller.get({ threadId });
      expect(before.dependencies).toMatchObject([
        { taskId: patient, dependsOnTaskId: client, inputKey: "clientId" },
      ]);
      const correction = await caller.receive({
        threadId,
        mode: "text",
        text: "Correct Sample",
      });
      generate.mockResolvedValueOnce({
        output: {
          reply: "",
          changes: [
            { ...base, action: "correct", target: 2, kind: "client.create" },
          ],
        },
        usage: {},
      });
      const diff = await caller.propose({
        threadId,
        eventId: correction.id,
        selectedId: client,
      });
      expect(diff.changes[0]?.invalidated).toEqual([patient]);
      expect((await caller.get({ threadId })).cards).toEqual(before.cards);
      const decision = {
        threadId,
        proposalId: diff.proposalId,
        index: 0,
        revision: diff.revision,
      };
      await caller.applyChange(decision);
      await expect(caller.applyChange(decision)).rejects.toThrow();
      const after = await caller.get({ threadId });
      expect(after.cards.map((c) => [c.id, c.revision])).toEqual([
        [first.added[0], 1],
        [client, 2],
        [patient, 2],
        [other, 1],
      ]);
      expect(after.sources.find((s) => s.taskId === client)?.eventId).toBe(
        correction.id,
      );
      expect(after.sources.find((s) => s.taskId === patient)?.eventId).toBe(
        second.id,
      );
      expect((await caller.list()).map((row) => row.id)).toContain(threadId);
      const request = {
        threadId,
        taskId: client!,
        revision: 2,
        status: "draft",
        threadRevision: after.revision,
        decision: "defer" as const,
      };
      await expect(
        caller.decide({ ...request, status: "ready" }),
      ).rejects.toThrow();
      await caller.decide(request);
      await expect(caller.decide(request)).rejects.toThrow();
      const paused = await caller.get({ threadId });
      expect(paused.cards[1]?.validation).toMatchObject({ deferred: true });
      expect(paused.cards[2]).toMatchObject({ revision: 3, status: "blocked" });
      expect(paused.cards[3]).toEqual(after.cards[3]);
      expect(await caller.get({ threadId })).toEqual(paused);
      const resumed = await caller.decide({
        ...request,
        revision: 3,
        threadRevision: paused.revision,
        decision: "resume",
      });
      await caller.decide({
        ...request,
        revision: 4,
        threadRevision: resumed.revision,
        decision: "withdraw",
      });
      const final = await caller.get({ threadId });
      expect(final.cards[1]?.status).toBe("rejected");
      expect(final.cards[3]).toEqual(after.cards[3]);
      const switched = await caller.decide({
        ...request,
        taskId: other!,
        threadRevision: final.revision,
        revision: 1,
        decision: "switchRegistration",
      });
      const next = await caller.get({ threadId });
      expect(next.cards[3]).toMatchObject({
        kind: "patient.create",
        revision: 2,
        expectedVersion: null,
      });
      expect(next.cards[2]).toEqual(final.cards[2]);
      await caller.decide({
        ...request,
        taskId: other!,
        threadRevision: switched.revision,
        revision: 2,
        decision: "switchRegistration",
      });
      expect((await caller.get({ threadId })).cards[3]?.kind).toBe(
        "patient.find",
      );
      expect(final.sources.find((s) => s.taskId === patient)?.eventId).toBe(
        second.id,
      );
      expect(
        await owner`select id from assistant_operations where thread_id=${threadId}`,
      ).toHaveLength(0);
    } finally {
      await Promise.all([app.end(), owner.end()]);
      vi.unstubAllEnvs();
    }
  },
);

vi.mock("@/lib/assistant/meaning",async original=>({...await original<typeof import("@/lib/assistant/meaning")>(),auditMeaning:async (_kind:string,_source:string,items:unknown[])=>({supported:items.map(()=>true),usage:{}})}));
