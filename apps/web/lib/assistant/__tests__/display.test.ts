import { describe, expect, it } from "vitest";
import { displaySexKey, displaySpeciesKey, missingFieldParts } from "../display";
describe("assistant display translation keys", () => {
  it("maps common species codes and preserves unknown data", () => {
    expect(displaySpeciesKey("canine")).toBe("canine");
    expect(displaySpeciesKey("DOG")).toBe("canine");
    expect(displaySpeciesKey("невідомий вид")).toBeNull();
    expect(displaySpeciesKey("constructor")).toBeNull();
  });
  it("distinguishes plain male from explicitly neutered", () => {
    expect(displaySexKey("male")).toBe("displayMale");
    expect(displaySexKey("male_neutered")).toBe("displayNeuteredMale");
    expect(displaySexKey("unknown")).toBeNull();
    expect(displaySexKey("constructor")).toBeNull();
  });
  it("maps structured missing fields and leaves prose untouched", () => {
    expect(missingFieldParts("owner.phone")).toEqual({ entity: "client", field: "phone" });
    expect(missingFieldParts("patient.breed")).toEqual({ entity: "patient", field: "breed" });
    expect(missingFieldParts("client.firstName")).toEqual({ entity: "client", field: "firstName" });
    expect(missingFieldParts("Тварину не вказано")).toBeNull();
    expect(missingFieldParts("owner.constructor")).toBeNull();
  });
});
