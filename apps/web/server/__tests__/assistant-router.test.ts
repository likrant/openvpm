import { actionExample, type AssistantResponse } from "@/lib/assistant/proposal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(), gate: vi.fn(async () => undefined), audit: vi.fn(async () => undefined), usage: vi.fn(async () => undefined),
}));
vi.mock("ai", async (original) => ({ ...(await original<typeof import("ai")>()), generateText: mocks.generate }));
vi.mock("@/lib/agent/runner", () => ({ configuredModel: (id: string) => id, configuredModelId: () => process.env.AI_MODEL || "gemini-3.5-flash", thinkingProviderOptions: () => undefined }));
vi.mock("@/lib/scribe/guards", () => ({ assertMayCallProvider: mocks.gate, recordScribeAudit: mocks.audit }));
vi.mock("@/lib/ai/model-usage", () => ({ modelUsageFromSdk: () => null }));
vi.mock("@/lib/billing/usage", () => ({ recordUsageEvent: mocks.usage }));
vi.mock("@/lib/audit", () => ({ recordAuditLog: vi.fn(async () => undefined) }));
const { assistantRouter } = await import("../routers/assistant");

const practiceId = "00000000-0000-0000-0000-0000000000aa";
const output = {
  ...actionExample, intent: "registration", clinical: [], requestedActions: ["client.create", "patient.create"],
  patient: { ...actionExample.patient, name: "Мокс", species: "dog" },
} satisfies AssistantResponse;
function caller(role: string, withDocument = false, stale = false) {
  const select = (fields: Record<string, unknown>) => { const query = { from: () => query, where: () => query, for: () => query, limit: async () => withDocument && "turns" in fields ? [{ turns: [{ text: "Synthetic attachment", hadAttachments: true, proposal: output, navigation: null, identityReviewRequired: false, documentCoverageIncomplete: false }] }] : [] }; return query; };
  const db: Record<string, unknown> = { select, update: () => ({ set: () => ({ where: () => ({ returning: async () => stale ? [] : [{ id: practiceId }] }) }) }), insert: () => ({ values: async () => undefined }), transaction: async (fn: (tx: unknown) => unknown) => fn(db), execute: vi.fn(async () => undefined) };
  return assistantRouter.createCaller({ db, session: { user: { id: "00000000-0000-0000-0000-000000000001", email: "test@example.com", role, practiceId } } } as never);
}
const input = { text: "New pet", language: "uk" as const, history: [], files: [] };
beforeEach(() => { vi.clearAllMocks(); mocks.generate.mockResolvedValue({ output, usage: {} }); });
describe("assistant server authorization", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["", "", "gemini-3.1-flash-lite"],
    ["custom-base", " ", "custom-base"],
    ["custom-base", " small ", "small"],
  ])("routes commands with base %s and override %s", async (base, command, expected) => {
    vi.stubEnv("AI_MODEL", base);
    vi.stubEnv("AI_COMMAND_MODEL", command);
    await caller("admin").prepare(input);
    expect(mocks.generate.mock.calls[0]![0].model).toBe(expected);
  });
  it("uses the base model for a new attachment without a document override", async () => {
    vi.stubEnv("AI_DOCUMENT_MODEL", " ");
    vi.stubEnv("AI_MODEL", "base");
    vi.stubEnv("AI_COMMAND_MODEL", "small");
    await caller("admin").prepare({ ...input, files: [{ mimeType: "application/pdf", data: Buffer.from("%PDF-1.7 synthetic").toString("base64") }] });
    expect(mocks.generate.mock.calls[0]![0].model).toBe("base");
  });
  it("keeps a text follow-up in the document chat on its own model", async () => {
    vi.stubEnv("AI_COMMAND_MODEL", "small");
    vi.stubEnv("AI_DOCUMENT_MODEL", "document");
    await caller("admin", true).prepare({ ...input, chatId: "00000000-0000-4000-8000-000000000001" });
    expect(mocks.generate.mock.calls[0]![0].model).toBe("document");
  });
  it.each(["technician", "front_desk", "viewer"])("blocks %s before the model is called", async role => {
    await expect(caller(role).prepare(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("returns only non-executable actions after the provider gate", async () => {
    const result = await caller("veterinarian").prepare(input);
    expect(mocks.gate).toHaveBeenCalledOnce();
    expect(result.capability).toBe("preview_only");
    expect(result.actions.every(action => !action.executable)).toBe(true);
    expect(mocks.audit).toHaveBeenCalledOnce();
  });
  it("blocks a spoofed document before the model is called", async () => {
    await expect(caller("admin").prepare({ ...input, files: [{ mimeType: "application/pdf", data: Buffer.from("not a pdf").toString("base64") }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("does not overwrite a concurrently updated chat", async () => {
    await expect(caller("admin", true, true).prepare({
      ...input, chatId: "00000000-0000-4000-8000-000000000001",
    })).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("fails safely after a provider timeout and accepts a deliberate retry", async () => {
    mocks.generate.mockRejectedValueOnce(new Error("provider timeout"));
    await expect(caller("admin").prepare(input)).rejects.toMatchObject({code:"INTERNAL_SERVER_ERROR"});
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect((await caller("admin").prepare(input)).capability).toBe("preview_only");
  });
  it("only returns the regenerated proposal after invalid output", async () => {
    mocks.generate.mockResolvedValueOnce({ output: { ...output, execute: true }, usage: {} });
    const result = await caller("admin").prepare(input);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(result.proposal).not.toHaveProperty("execute");
    expect(mocks.audit).toHaveBeenCalledOnce();
  });
  it("rejects repeated malformed or forged model output without recording a draft", async () => {
    mocks.generate.mockResolvedValueOnce({ output: { ...output, execute: true }, usage: {} });
    mocks.generate.mockResolvedValueOnce({ output: { ...output, execute: true }, usage: {} });
    await expect(caller("admin").prepare(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
