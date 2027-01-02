import { expect, it } from "vitest";
import { commandRoute, assistantRoutes } from "../navigation";
import { assistantModel } from "../model-policy";
import { navigationExample } from "../proposal";

it("keeps document and command model overrides separate", () => {
  const env = { ...process.env, AI_DOCUMENT_MODEL: " scan ", AI_COMMAND_MODEL: " fast " };
  expect(assistantModel("base", true, env)).toBe("scan");
  expect(assistantModel("base", false, env)).toBe("fast");
  expect(assistantModel("base", true, { ...env, AI_DOCUMENT_MODEL: " " })).toBe("base");
});
it("restricts record creation to a selected patient and escapes parameters", () => {
  const command = { ...navigationExample.navigation, kind: "record_new" as const };
  expect(commandRoute(command, null, "/")).toBe("/records");
  expect(commandRoute(command, "a&b", "/")).toBe("/records?patientId=a%26b&tab=procedures&new=1");
  expect(commandRoute(command,"pet","/", "exam")).toContain("appointmentId=exam");
  expect(assistantRoutes.soap("a/b", "x&y")).toBe("/records/new-soap/a%2Fb?appointmentId=x%26y");
});
