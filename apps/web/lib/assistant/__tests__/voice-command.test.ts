import { describe, expect, it, vi } from "vitest";
import { authorizeVoiceCommand, voiceCommandSchema, voicePatientSexForForm } from "../voice-command";
import { mergeVoiceFields } from "../voice-handoff";
const command = { kind: "patient_search" as const, query: "Джек", species: "canine" as const, sex: "male" as const, scheduleScope: null, client: { firstName: null, lastName: null, phone: null, email: null, address: null, city: null }, patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null } };
describe("voice command boundaries", () => {
  it("only accepts supported actions and patient filters", () => {
    expect(voiceCommandSchema.parse(command).query).toBe("Джек");
    expect(voiceCommandSchema.safeParse({ ...command, kind: "delete_patient" }).success).toBe(false);
    expect(voiceCommandSchema.safeParse({ ...command, species: "unknown" }).success).toBe(false);
  });
  it("blocks cross-context form writes and all-doctor schedule for non-admin", () => {
    expect(authorizeVoiceCommand({ ...command, kind: "fill_client" }, "veterinarian", "patient_new", false)).toBeNull();
    expect(authorizeVoiceCommand({ ...command, kind: "schedule", scheduleScope: "all" }, "veterinarian", "other", false)).toBeNull();
    expect(authorizeVoiceCommand({ ...command, kind: "schedule", scheduleScope: "all" }, "admin", "other", false)?.kind).toBe("schedule");
    expect(authorizeVoiceCommand(command, "admin", "other", true)).toBeNull();
  });
  it("uses the requested intact default for a plain sex", () => {
    expect(voicePatientSexForForm("male")).toBe("male");
    expect(voicePatientSexForForm("female")).toBe("female");
    expect(voicePatientSexForForm("male_neutered")).toBe("male_neutered");
    expect(voicePatientSexForForm("female_spayed")).toBe("female_spayed");
  });
  it("preserves existing fields when the clinician declines replacement", () => {
    const confirm = vi.fn(() => false);
    expect(mergeVoiceFields({ name: "Jack", breed: "" }, { name: "Max", breed: "Collie" }, confirm)).toEqual({ name: "Jack", breed: "" });
    expect(confirm).toHaveBeenCalledOnce();
    expect(mergeVoiceFields({ name: "Jack", breed: "" }, { breed: "Collie" }, () => false)).toEqual({ name: "Jack", breed: "Collie" });
  });
});
