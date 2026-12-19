import { describe, expect, it } from "vitest";
import { getSeedPortalMessages } from "../../../../packages/db/seed-portal-messages";

describe("demo portal messages", () => {
  it("provides complete fictional messages in each supported language", () => {
    for (const language of ["en", "uk", "ro", "es-419", "it"]) {
      const messages = getSeedPortalMessages(language);
      expect(messages).toHaveLength(3);
      for (const message of messages) {
        expect(message.subject.length).toBeGreaterThan(0);
        expect(message.content.length).toBeGreaterThan(0);
      }
    }
  });

  it("defaults to English and rejects unsupported languages", () => {
    expect(getSeedPortalMessages()[1]?.subject).toBe("Rescheduling Tuesday appointment");
    expect(getSeedPortalMessages("uk")[1]?.subject).toBe("Перенесення візиту у вівторок");
    expect(() => getSeedPortalMessages("xx")).toThrow("Unsupported OPENVPM_SEED_LANGUAGE");
  });
});
