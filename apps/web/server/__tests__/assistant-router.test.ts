import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(), gate: vi.fn(async () => undefined), audit: vi.fn(async () => undefined), usage: vi.fn(async () => undefined),
}));
vi.mock("ai", async (original) => ({ ...(await original<typeof import("ai")>()), generateText: mocks.generate }));
vi.mock("@/lib/agent/runner", () => ({ configuredModel: () => ({}), configuredModelId: () => "test", thinkingProviderOptions: () => undefined }));
vi.mock("@/lib/scribe/guards", () => ({ assertMayCallProvider: mocks.gate, recordScribeAudit: mocks.audit }));
vi.mock("@/lib/ai/model-usage", () => ({ modelUsageFromSdk: () => null }));
vi.mock("@/lib/billing/usage", () => ({ recordUsageEvent: mocks.usage }));
vi.mock("@/lib/audit", () => ({ recordAuditLog: vi.fn(async () => undefined) }));
const { assistantRouter } = await import("../routers/assistant");

const practiceId = "00000000-0000-0000-0000-0000000000aa";
const output = { reply: "Review", intent: "registration", requestedActions: ["client.create", "patient.create"], owner: { name: null, firstName: null, lastName: null, phone: null }, patient: { name: "Мокс", species: "dog", breed: null, sex: null, age: null }, documents: [], missing: [], uncertainty: [] };
function caller(role: string) {
  const select = () => { const query = { from: () => query, where: () => query, for: () => query, limit: async () => [] }; return query; };
  const db: Record<string, unknown> = { select, insert: () => ({ values: async () => undefined }), transaction: async (fn: (tx: unknown) => unknown) => fn(db), execute: vi.fn(async () => undefined) };
  return assistantRouter.createCaller({ db, session: { user: { id: "00000000-0000-0000-0000-000000000001", email: "test@example.com", role, practiceId } } } as never);
}
const input = { text: "New pet", language: "uk" as const, history: [], files: [] };
beforeEach(() => { vi.clearAllMocks(); mocks.generate.mockResolvedValue({ output, usage: {} }); });
describe("assistant server authorization", () => {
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
  it("rejects malformed or forged model output", async () => {
    mocks.generate.mockResolvedValueOnce({ output: { ...output, execute: true }, usage: {} });
    await expect(caller("admin").prepare(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
