import { describe, expect, it } from "vitest";
import { availableNavigation, CORE_PATHS } from "@/lib/navigation";
import { messagesFor } from "../catalog";
import { deepMergeMessages, lookupMessage } from "../merge";

describe("sidebar messages", () => {
  it("resolves labels and tool descriptions even for optional tools", () => {
    const items = availableNavigation("admin", true, true);
    for (const language of ["en", "uk", "ro"] as const) {
      const messages = messagesFor(language);
      for (const item of items) {
        expect(lookupMessage(messages, `sidebar.labels.${item.label}`)).toBeTruthy();
        if (CORE_PATHS.includes(item.href) || item.href === "/settings") continue;
        expect(lookupMessage(messages, `sidebar.descriptions.${item.description}`)).toBeTruthy();
      }
    }
  });

  it("keeps English for missing sidebar translations", () => {
    expect(lookupMessage(messagesFor("uk"), "sidebar.labels.patients")).toBe("Пацієнти");
    const partial = deepMergeMessages(messagesFor("en"), { sidebar: {} });
    expect(lookupMessage(partial, "sidebar.labels.patients")).toBe("Patients");
  });
});
