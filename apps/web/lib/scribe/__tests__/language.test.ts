import { describe, expect, it } from "vitest";
import { buildScribePrompt, SCRIBE_SYSTEM_PROMPT } from "../draft";
import { scribeLanguageForTag } from "../language";
import { formatScribeNote, scribeSections } from "../policy";

describe("Scribe interface language", () => {
  it("requests the chosen language even when the transcript uses another language", () => {
    const prompt = buildScribePrompt({ transcript: "Вымышленный кот пришёл на осмотр.", language: "uk" });
    expect(prompt).toContain("Write all four JSON values in Ukrainian, regardless of the transcript language");
    expect(prompt).toContain("Вымышленный кот пришёл на осмотр.");
    expect(SCRIBE_SYSTEM_PROMPT).toContain('Temperature: [add]');
  });

  it("accepts only supported interface languages and falls back to English", () => {
    expect(scribeLanguageForTag("uk")).toBe("uk");
    expect(scribeLanguageForTag("es-419")).toBe("es-419");
    expect(scribeLanguageForTag("unknown instructions")).toBe("en");
  });

  it("shows and copies the same localized SOAP section labels", () => {
    expect(scribeSections("uk").map(({ label }) => label)).toEqual([
      "Скарги й анамнез", "Об’єктивні дані", "Оцінка стану", "План",
    ]);
    expect(formatScribeNote({ subjective: "Тест", objective: "", assessment: "", plan: "План дій" }, "uk"))
      .toBe("Скарги й анамнез\nТест\n\nПлан\nПлан дій");
  });
});
