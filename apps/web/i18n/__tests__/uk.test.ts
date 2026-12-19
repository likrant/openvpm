import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import uk from "@/messages/uk.json";
import { messagesFor } from "../catalog";
import { lookupMessage } from "../merge";
import { resolveLanguage } from "../resolve";

describe("Ukrainian UI", () => {
  it("keeps the practice name intact in the setup heading", () => {
    const title = new IntlMessageFormat(uk.dashboardActivationChecklist.setupTitle, "uk");
    expect(title.format({ practiceName: "O'Brien Vet" })).toBe(
      "Завершіть налаштування клініки «O'Brien Vet»"
    );
  });

  it("matches Ukrainian browsers and respects an explicit override", () => {
    const acceptLanguage = "uk-UA,en;q=0.8";
    expect(resolveLanguage({ acceptLanguage })).toBe("uk");
    expect(resolveLanguage({ acceptLanguage, cookie: "en" })).toBe("en");
    expect(lookupMessage(messagesFor("uk"), "auth.signIn.submit")).toBe("Увійти");
  });

  it.each([
    [1, "хвилину", "годину"],
    [2, "хвилини", "години"],
    [5, "хвилин", "годин"],
    [11, "хвилин", "годин"],
    [21, "хвилину", "годину"],
  ] as const)("formats retry intervals for %i", (count, minutes, hours) => {
    const format = (message: string) =>
      new IntlMessageFormat(message, "uk").format({ count });
    expect(format(uk.auth.signIn.rateLimitedMinutes)).toContain(`${count} ${minutes}.`);
    expect(format(uk.auth.signIn.rateLimitedHours)).toContain(`${count} ${hours}.`);
  });
});
