import { afterEach, describe, expect, it, vi } from "vitest";
import { clinicPaidFeaturesAllowed } from "../clinic-paid-features";
import { readHostedAiAccess } from "../ai-access";
import type { Database } from "@openpims/db/client";

afterEach(() => vi.unstubAllEnvs());

describe("private clinic paid features", () => {
  it("preserves upstream behavior when the policy is disabled", () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "");
    expect(clinicPaidFeaturesAllowed("clinic-free")).toBe(true);
  });
  it("fails closed for an invalid configured mode", () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "allowlst");
    vi.stubEnv("CLINIC_PRO_PRACTICE_IDS", "clinic-pro");
    expect(clinicPaidFeaturesAllowed("clinic-pro")).toBe(false);
  });
  it("denies an empty list and accepts only exact clinic IDs", () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "allowlist");
    vi.stubEnv("CLINIC_PRO_PRACTICE_IDS", "");
    expect(clinicPaidFeaturesAllowed("clinic-free")).toBe(false);
    vi.stubEnv("CLINIC_PRO_PRACTICE_IDS", " clinic-pro,other ");
    expect(clinicPaidFeaturesAllowed("clinic-pro")).toBe(true);
    expect(clinicPaidFeaturesAllowed("clinic")).toBe(false);
    expect(clinicPaidFeaturesAllowed("")).toBe(false);
    expect(clinicPaidFeaturesAllowed("*")).toBe(false);
  });
  it("blocks AI on self-host even when hosted billing is disabled", async () => {
    vi.stubEnv("CLINIC_PAID_FEATURES_MODE", "allowlist");
    vi.stubEnv("CLINIC_PRO_PRACTICE_IDS", "clinic-pro");
    const db = {} as Database;
    expect(await readHostedAiAccess(db, "clinic-free", { enforced: false })).toMatchObject({ allowed: false });
    expect(await readHostedAiAccess(db, "clinic-pro", { enforced: false })).toMatchObject({ allowed: true });
  });
});
