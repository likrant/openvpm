import { describe, expect, it } from "vitest";
import { communicationStatusKey, communicationStatusLabel } from "../communications/status";
import { formatClinicalDateTime } from "../records/clinical-dates";
import en from "../../messages/en.json";
import uk from "../../messages/uk.json";
import ro from "../../messages/ro.json";
import es419 from "../../messages/es-419.json";
import italian from "../../messages/it.json";

describe("communication log localization", () => {
  it("uses stable keys for inbound and portal delivery states", () => {
    expect(communicationStatusKey({ status: "sent", direction: "inbound" })).toBe("unread");
    expect(communicationStatusKey({ status: "sent", direction: "inbound", readAt: "2026-12-15" })).toBe("readByClinic");
    expect(communicationStatusKey({ status: "read", direction: "outbound", channel: "portal" })).toBe("readByClient");
    expect(communicationStatusKey({ status: "delivered", direction: "outbound", channel: "portal" })).toBe("deliveredToPortal");
    expect(communicationStatusKey({ status: "pending", reminderOutcome: "outcome_unknown" })).toBe("deliveryUnknown");
    expect(communicationStatusKey({ status: "custom" })).toBeNull();
    expect(communicationStatusLabel({ status: "custom" })).toBe("custom");
  });

  it("provides all labels in every catalog", () => {
    const keys = ["phone", "sms", "email", "portal", "inbound", "outbound", "pending", "sent", "delivered", "read", "failed", "deliveryUnknown", "readByClinic", "unread", "readByClient", "deliveredToPortal"] as const;
    for (const catalog of [en, uk, ro, es419, italian]) {
      for (const key of keys) expect(catalog.communicationLogLabels[key]).toBeTruthy();
    }
  });

  it("formats dates in the selected language and clinic time zone", () => {
    const value = "2026-12-15T21:30:00Z";
    const result = formatClinicalDateTime(value, "America/New_York", "--", "uk");
    expect(result).toBe(new Date(value).toLocaleString("uk", {
      year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      timeZone: "America/New_York",
    }));
  });
});
