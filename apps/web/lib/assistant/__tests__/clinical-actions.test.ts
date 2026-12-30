import { expect, it } from "vitest";
import {
  clinicalExample,
  clinicalActionSchema,
  actionTarget,
  recordCommand,
} from "../clinical-actions";
import { voiceCommandSchema } from "../voice-command";

it("routes only model-classified actions to the appropriate preview", () => {
  const planned = clinicalActionSchema.parse(clinicalExample);
  expect(actionTarget(planned)).toBe("schedule");
  expect(recordCommand(planned)).toBeNull();
  const completed = { ...planned, status: "performed" as const };
  expect(voiceCommandSchema.parse(recordCommand(completed)).record?.type).toBe(
    "procedure",
  );
  const order = {
    ...planned,
    kind: "prescription" as const,
    dosage: "5 mg",
    frequency: "daily",
  };
  expect(recordCommand(order)?.record).toMatchObject({
    type: "prescription",
    dosage: "5 mg",
    frequency: "daily",
  });
  for (const status of ["uncertain", "cancelled"] as const) {
    for (const action of [order, planned]) {
      expect(actionTarget({ ...action, status })).toBeNull();
      expect(recordCommand({ ...action, status })).toBeNull();
    }
  }
});
it("rejects unknown action types and statuses", () => {
  for (const patch of [{ status: "approved" }, { kind: "delete" }]) {
    expect(
      clinicalActionSchema.safeParse({ ...clinicalExample, ...patch }).success,
    ).toBe(false);
  }
});
