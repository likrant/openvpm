import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../../../packages/db/schema/index";
import { createRouter, type TRPCContext } from "../trpc";
const mock = vi.hoisted(() => ({
  generate: vi.fn(),
  gate: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
  usage: vi.fn(async () => undefined),
}));
vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateText: mock.generate,
}));
vi.mock("@/lib/agent/runner", () => ({
  configuredModel: () => ({}),
  configuredModelId: () => "test",
  thinkingProviderOptions: () => undefined,
}));
vi.mock("@/lib/scribe/guards", () => ({ assertMayCallProvider: mock.gate, recordScribeAudit: mock.audit }));
vi.mock("@/lib/ai/model-usage", () => ({ modelUsageFromSdk: () => null }));
vi.mock("@/lib/billing/usage", () => ({ recordUsageEvent: mock.usage }));
const proposal = {
  navigation: null,
  clinical: [],
  reply: "Synthetic reply",
  intent: "other",
  requestedActions: [],
  owner: { name: null, firstName: null, lastName: null, phone: null },
  patient: { name: null, species: null, breed: null, sex: null, age: null },
  documents: [],
  missing: [],
  uncertainty: [],
};
const integration = process.env.ASSISTANT_CHAT_DB_INTEGRATION === "1" ? describe : describe.skip;
integration("private assistant chat", () => {
  it("persists bounded turns, isolates users and clinics, never saves attachments, and deletes", async () => {
    const raw = process.env.ASSISTANT_CHAT_TEST_URL;
    if (!raw || process.env.ASSISTANT_TEST_ISOLATED !== "1")
      throw Error("A disposable test database is required");
    const url = new URL(raw);
    if (url.hostname !== "127.0.0.1" || url.port !== "64803" || url.pathname !== "/assistant_ui_test")
      throw Error("Refusing non-test database");
    const owner = postgres(url.toString(), { max: 2 });
    const ownerDb = drizzle(owner, { schema });
    const appUrl = new URL(url);
    appUrl.username = "openpims_app";
    appUrl.password = process.env.OPENPIMS_APP_DB_PASSWORD!;
    const app = postgres(appUrl.toString(), { max: 4 });
    const db = drizzle(app, { schema });
    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = appUrl.toString();
    try {
      const [a, b] = await ownerDb
        .insert(schema.practices)
        .values([{ name: "Synthetic chat A" }, { name: "Synthetic chat B" }])
        .returning();
      const [actor, colleague, outsider, front] = await ownerDb
        .insert(schema.users)
        .values(
          [
            { practiceId: a!.id, role: "veterinarian" as const },
            { practiceId: a!.id, role: "veterinarian" as const },
            { practiceId: b!.id, role: "admin" as const },
            { practiceId: a!.id, role: "front_desk" as const },
          ].map((p) => ({
            ...p,
            name: "Synthetic",
            email: `${randomUUID()}@example.invalid`,
            passwordHash: "synthetic",
          })),
        )
        .returning();
      const { assistantRouter } = await import("../routers/assistant");
      const { assistantChatsRouter } = await import("../routers/assistant-chats");
      const router = createRouter({ assistant: assistantRouter, assistantChats: assistantChatsRouter });
      const caller = (u = actor!) =>
        router.createCaller({
          db,
          session: {
            expires: "2099-01-01",
            user: { id: u.id, practiceId: u.practiceId, name: u.name, email: u.email, role: u.role },
          },
        } as TRPCContext);
      mock.generate.mockResolvedValue({ output: proposal, usage: {} });
      const { actionExample } = await import("@/lib/assistant/proposal");
      const practiceId = a!.id;
      const [client] = await ownerDb
        .insert(schema.clients)
        .values({ practiceId, firstName: "Test", lastName: "Owner" })
        .returning();
      const pets = await ownerDb
        .insert(schema.patients)
        .values(
          ["A", "B"].map((name) => ({
            practiceId,
            clientId: client!.id,
            name,
            species: "canine" as const,
          })),
        )
        .returning();
      const patientId = pets[0]!.id;
      await ownerDb
        .insert(schema.locations)
        .values({ practiceId, name: "Synthetic clinic", isPrimary: true });
      const visits = await ownerDb
        .insert(schema.appointments)
        .values(
          pets.map((pet) => ({
            practiceId,
            patientId: pet.id,
            clientId: client!.id,
            status: "in_exam" as const,
            startTime: new Date(),
            endTime: new Date(Date.now() + 900000),
          })),
        )
        .returning();
      mock.generate.mockResolvedValueOnce({ output: actionExample, usage: {} });
      const draft = await caller().assistant.prepare({
        text: actionExample.clinical[0]!.quote,
        language: "en",
        patientContextId: patientId,
        files: [],
        history: [],
      });
      const link = (id: string, turnCount = 1) =>
        caller().assistantChats.selectPatient({
          id: draft.chatId,
          patientId,
          visit: { id, turnCount },
        });
      await expect(link(visits[1]!.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(link(visits[0]!.id, 2)).rejects.toMatchObject({ code: "CONFLICT" });
      await ownerDb
        .update(schema.appointments)
        .set({ status: "checked_out" })
        .where(eq(schema.appointments.id, visits[0]!.id));
      await expect(link(visits[0]!.id)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await ownerDb
        .update(schema.appointments)
        .set({ status: "in_exam" })
        .where(eq(schema.appointments.id, visits[0]!.id));
      await link(visits[0]!.id);
      await expect(link(visits[1]!.id)).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await caller().assistantChats.get({ id: draft.chatId })).turns[0]?.appointmentId).toBe(
        visits[0]!.id,
      );
      await ownerDb
        .update(schema.assistantChats)
        .set({ expiresAt: new Date(0) })
        .where(eq(schema.assistantChats.id, draft.chatId));
      const { purgeExpiredAssistantChats } = await import("@/lib/assistant/retention");
      const { withSystem } = await import("@/lib/tenant-db");
      expect(await withSystem(db, (tx) => purgeExpiredAssistantChats(tx))).toBe(1);
      expect(await withSystem(db, (tx) => purgeExpiredAssistantChats(tx))).toBe(0);
      mock.generate.mockClear();
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]).toString("base64");
      const first = await caller().assistant.prepare({
        text: "Synthetic owner request",
        language: "uk",
        history: [],
        files: [{ mimeType: "image/png", data: png }],
      });
      expect(first.chatId).toBeTruthy();
      const saved = await caller().assistantChats.get({ id: first.chatId });
      expect(saved.turns).toHaveLength(1);
      expect(saved.turns[0]).toMatchObject({
        text: "Synthetic owner request",
        hadAttachments: true,
        proposal: { reply: "Synthetic reply" },
      });
      expect(JSON.stringify(saved)).not.toContain(png);
      await expect(caller(colleague!).assistantChats.get({ id: first.chatId })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(caller(outsider!).assistantChats.get({ id: first.chatId })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(caller(front!).assistantChats.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      const second = await caller().assistant.prepare({
        text: "Continue",
        language: "uk",
        history: [],
        files: [],
        chatId: first.chatId,
      });
      expect(second.chatId).toBe(first.chatId);
      expect((await caller().assistantChats.get({ id: first.chatId })).turns).toHaveLength(2);
      mock.generate.mockClear();
      const fresh = await caller().assistant.prepare({
        text: "New topic",
        language: "uk",
        history: [],
        files: [],
      });
      expect(fresh.chatId).not.toBe(first.chatId);
      expect(mock.generate.mock.calls.at(-1)?.[0].messages).toHaveLength(1);
      const multi = await caller().assistant.prepare({
        text: "Second source",
        language: "uk",
        history: [],
        files: [{ mimeType: "image/png", data: png }],
        chatId: first.chatId,
      });
      expect(multi.identityReviewRequired).toBe(true);
      const navigation = {
        kind: "client_new",
        query: null,
        species: null,
        sex: null,
        scheduleScope: null,
        client: {
          firstName: "Synthetic",
          lastName: null,
          phone: null,
          email: null,
          address: null,
          city: null,
        },
        patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null },
      };
      mock.generate.mockResolvedValueOnce({ output: { ...proposal, navigation }, usage: {} });
      const guarded = await caller().assistant.prepare({
        text: "Create a client",
        language: "uk",
        history: [],
        files: [],
        chatId: first.chatId,
      });
      expect(guarded.identityReviewRequired).toBe(true);
      expect(guarded.navigation).toBeNull();
      expect((await caller().assistantChats.list()).map((row) => row.id)).toContain(first.chatId);
      await caller().assistantChats.delete({ id: first.chatId });
      await expect(caller().assistantChats.get({ id: first.chatId })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    } finally {
      process.env.DATABASE_URL = original;
      await app.end({ timeout: 5 });
      await owner.end({ timeout: 5 });
    }
  }, 60000);
});
