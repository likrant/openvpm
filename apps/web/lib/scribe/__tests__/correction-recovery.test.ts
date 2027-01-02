import { expect, it, vi } from "vitest";
import { SCRIBE_CORRECTION_MAX_LENGTH } from "../policy";
import { recoveryInput, recoverCorrection } from "../correction-recovery";

it("recovers a synthetic correction only for its clinician, visit and unchanged SOAP", () => {
  const ids = { appointmentId: "visit", patientId: "pet" };
  const proposal = { question: "", changes: [{ section: "plan", text: "Synthetic follow-up" }] };
  const action = { kind: "save" as const, instruction: "Synthetic speech", proposal, version: "original" };
  const saved = recoverCorrection({ ...ids, action }, "clinic", "doctor", "test");
  if (saved.kind !== "saved") throw Error();
  const read = { kind: "restore" as const, token: saved.token, version: action.version };
  const input = { ...ids, action: read };
  expect(recoverCorrection(input, "clinic", "doctor", "test")).toMatchObject({ proposal, instruction: action.instruction });
  expect(recoverCorrection({ ...ids, action: { ...read, version: "edited" } }, "clinic", "doctor", "test")).toMatchObject({ proposal: null, stale: true, instruction: action.instruction });
  for (const [clinic, doctor, appointmentId, patientId] of [["other","doctor","visit","pet"],["clinic","other","visit","pet"],["clinic","doctor","other","pet"],["clinic","doctor","visit","other"]] as const)
    expect(() => recoverCorrection({ ...input, appointmentId, patientId }, clinic, doctor, "test")).toThrow();
  expect(() => recoverCorrection({ ...ids, action: { ...read, token: read.token.slice(3) } }, "clinic", "doctor", "test")).toThrow();
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(86400001);
    expect(recoverCorrection(input, "clinic", "doctor", "test").kind).toBe("expired");
  } finally { vi.useRealTimers(); }
});

it("accepts the UI correction limit and rejects longer recovery instructions", () => {
  const request = {
    appointmentId: "ee5ad57c-a211-427e-a836-86e78319af2d",
    patientId: "89eaf158-6c8f-4efb-890b-4786adbda0bc",
    action: { kind: "save", instruction: "a".repeat(SCRIBE_CORRECTION_MAX_LENGTH), proposal: null, version: "v" },
  };
  expect(recoveryInput.safeParse(request).success).toBe(true);
  request.action.instruction += "a";
  expect(recoveryInput.safeParse(request).success).toBe(false);
});
