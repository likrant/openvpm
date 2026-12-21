import { afterEach, describe, expect, it, vi } from "vitest";
import { clinicPaidFeaturesAllowed } from "../clinic-paid-features";
import { readHostedAiAccess } from "../ai-access";
import type { Database } from "@openpims/db/client";

afterEach(() => vi.unstubAllEnvs());

function dbWithRows(rows: Array<{ tier: string | null }>): Database {
  return { select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) } as unknown as Database;
}

describe("private clinic paid features", () => {
  it("preserves upstream behavior when the policy is disabled", async () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "");
    expect(await clinicPaidFeaturesAllowed({} as Database, "clinic")).toBe(true);
  });
  it("fails closed for an invalid mode, missing clinic or absent grant", async () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "invalid");
    expect(await clinicPaidFeaturesAllowed({} as Database, "clinic")).toBe(false);
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "database");
    expect(await clinicPaidFeaturesAllowed(dbWithRows([]), "clinic")).toBe(false);
    expect(await clinicPaidFeaturesAllowed(dbWithRows([{ tier: "cloud" }]), "clinic")).toBe(false);
    expect(await clinicPaidFeaturesAllowed(dbWithRows([{ tier: null }]), "clinic")).toBe(false);
    expect(await clinicPaidFeaturesAllowed(dbWithRows([{ tier: "free" }]), "clinic")).toBe(false);
    expect(await clinicPaidFeaturesAllowed(dbWithRows([{ tier: "enterprise" }]), "")).toBe(false);
    expect(await clinicPaidFeaturesAllowed(dbWithRows([{ tier: "enterprise" }]), "clinic")).toBe(true);
  });
  it("enforces the clinic database grant even without hosted billing", async () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "database");
    expect(await readHostedAiAccess(dbWithRows([{ tier: "cloud" }]), "clinic", { enforced: false })).toMatchObject({ allowed: false });
    expect(await readHostedAiAccess(dbWithRows([{ tier: "enterprise" }]), "clinic", { enforced: false })).toMatchObject({ allowed: true });
  });
  it("never turns a database failure into permission", async () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "database");
    const db = { select: () => { throw new Error("database unavailable"); } } as unknown as Database;
    await expect(clinicPaidFeaturesAllowed(db, "clinic")).rejects.toThrow();
  });
});
