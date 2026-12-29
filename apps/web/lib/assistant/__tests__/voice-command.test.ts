import { describe, expect, it, vi } from "vitest";
import { authorizeVoiceCommand, voiceCommandSchema, voicePatientSexForForm } from "../voice-command";
import { mergeVoiceFields } from "../voice-handoff";
const command = {
  kind: "patient_search" as const,
  query: "Джек",
  species: "canine" as const,
  sex: "male" as const,
  scheduleScope: null,
  client: { firstName: null, lastName: null, phone: null, email: null, address: null, city: null },
  patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null },
};
describe("voice command boundaries", () => {
  it("never derives a date of birth from age or the visit date", () => {
    const fill = {
      ...command,
      kind: "patient_new" as const,
      patient: { ...command.patient, dob: "2024-01-02" },
    };
    const date = (text: string, verified = false) =>
      authorizeVoiceCommand(fill, "admin", "other", false, text, verified)?.patient.dob;
    expect(date("Two years old")).toBeNull();
    expect(date("Прийом 2024-01-02")).toBeNull();
    expect(date("Дата народження: 2024-01-02", true)).toBe("2024-01-02");
  });
  it("only accepts supported actions and patient filters", () => {
    expect(voiceCommandSchema.parse(command).query).toBe("Джек");
    expect(voiceCommandSchema.safeParse({ ...command, kind: "delete_patient" }).success).toBe(false);
    expect(voiceCommandSchema.safeParse({ ...command, species: "unknown" }).success).toBe(false);
  });
  it("blocks cross-context form writes and all-doctor schedule for non-admin", () => {
    expect(
      authorizeVoiceCommand({ ...command, kind: "fill_client" }, "veterinarian", "patient_new", false),
    ).toBeNull();
    expect(
      authorizeVoiceCommand(
        { ...command, kind: "schedule", scheduleScope: "all" },
        "veterinarian",
        "other",
        false,
      ),
    ).toBeNull();
    expect(
      authorizeVoiceCommand({ ...command, kind: "schedule", scheduleScope: "all" }, "admin", "other", false)
        ?.kind,
    ).toBe("schedule");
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
    expect(mergeVoiceFields({ name: "Jack", breed: "" }, { name: "Max", breed: "Collie" }, confirm)).toEqual({
      name: "Jack",
      breed: "",
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(mergeVoiceFields({ name: "Jack", breed: "" }, { breed: "Collie" }, () => false)).toEqual({
      name: "Jack",
      breed: "Collie",
    });
  });
});

describe("clinical record navigation", () => {
  const record = {
    type: "prescription" as const,
    name: "Example",
    dosage: null,
    frequency: null,
    instructions: null,
    quantity: null,
    startDate: null,
    endDate: null,
    productName: null,
    lotNumber: null,
    manufacturer: null,
    nextDueDate: null,
    description: null,
    anesthesiaUsed: null,
    durationMinutes: null,
    notes: null,
  };
  it("only permits the allowlisted form and blocks document-triggered navigation", () => {
    const request = voiceCommandSchema.parse({ ...command, kind: "record_new", record });
    for (const text of [
      "УЗД не провели.",
      "Ultrasound was not performed.",
      "Не давати Example",
      "If worse give Example",
    ]) {
      expect(authorizeVoiceCommand(request, "veterinarian", "other", false, text)).toBeNull();
      expect(
        authorizeVoiceCommand({ ...request, kind: "record_fill" }, "veterinarian", "records", false, text),
      ).toBeNull();
    }
    expect(
      authorizeVoiceCommand(request, "veterinarian", "other", false, "Example", true)?.record?.name,
    ).toBe("Example");
    expect(authorizeVoiceCommand(request, "veterinarian", "other", true)).toBeNull();
    expect(
      authorizeVoiceCommand({ ...request, kind: "record_fill" }, "veterinarian", "patient_new", false),
    ).toBeNull();
    expect(
      authorizeVoiceCommand(
        { ...request, kind: "record_fill" },
        "veterinarian",
        "records",
        false,
        "Example",
        true,
      )?.kind,
    ).toBe("record_fill");
    expect(voiceCommandSchema.safeParse({ ...request, record: { ...record, type: "delete" } }).success).toBe(
      false,
    );
    expect(
      voiceCommandSchema.safeParse({ ...request, record: { ...record, patientId: "untrusted" } }).success,
    ).toBe(false);
  });
});
it("reviews replacements together and preserves the exact original on discard", () => {
  const patient = { name: "Mars", breed: "", color: "red" };
  const proposal = { name: "Luna", breed: "Collie", color: "" };
  const unchanged = mergeVoiceFields(patient, proposal, (diff) => {
    expect(diff).toContain('"Mars" → "Luna"');
    expect(diff).toContain('— → "Collie"');
    expect(diff).not.toContain("red");
    return false;
  });
  expect(unchanged).toBe(patient);
  expect(mergeVoiceFields(patient, proposal, () => true)).toEqual({
    name: "Luna",
    breed: "Collie",
    color: "red",
  });
});
