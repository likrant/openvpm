import { describe, expect, it } from "vitest";
import {
  hasSoapContent,
  normalizeSoapSection,
  soapSectionText,
} from "../soap-content";

describe("SOAP content helpers", () => {
  it("treats empty rich-text markup as empty clinical content", () => {
    expect(soapSectionText("<p><br></p>")).toBe("");
    expect(soapSectionText("<ul><li>&nbsp;</li></ul>")).toBe("");
    expect(normalizeSoapSection("<p> &nbsp; </p>")).toBeUndefined();
  });

  it("detects meaningful text inside rich-text markup and entities", () => {
    expect(soapSectionText("<p>Eating &amp; drinking normally</p>")).toBe(
      "Eating & drinking normally"
    );
    expect(
      hasSoapContent({
        subjective: "<p><br></p>",
        objective: "<p>Temp 101.2F</p>",
      })
    ).toBe(true);
  });
});


describe("owner handoff source", () => {
  it("uses only an unambiguous current finalized note from the selected visit", async () => {
    const { uniqueSignedVisitPlan } = await import("../soap-content");
    const note = { appointmentId: "visit-a", status: "finalized", correctionAction: null, plan: "<p>Rest &amp; review</p>" };
    expect(uniqueSignedVisitPlan([note], "visit-a")).toBe("Rest & review");
    expect(uniqueSignedVisitPlan([note], "visit-b")).toBe("");
    expect(uniqueSignedVisitPlan([{ ...note, status: "draft" }], "visit-a")).toBe("");
    expect(uniqueSignedVisitPlan([{ ...note, correctionAction: "void" }], "visit-a")).toBe("");
    expect(uniqueSignedVisitPlan([note, { ...note, plan: "Different plan" }], "visit-a")).toBe("");
  });
});
