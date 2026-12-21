import { and, eq, isNull } from "drizzle-orm";
import { practices } from "@openpims/db";
import type { Database } from "@openpims/db/client";

/** Optional private hosting policy. Unset retains standard upstream behavior. */
export function privateClinicPolicyEnabled(): boolean {
  return Boolean(process.env.CLINIC_PAID_FEATURES_MODE?.trim());
}

/** Call within a tenant/system transaction. Missing or invalid settings deny. */
export async function clinicPaidFeaturesAllowed(db: Database, practiceId: string): Promise<boolean> {
  const mode = process.env.CLINIC_PAID_FEATURES_MODE?.trim();
  if (!mode) return true;
  if (mode !== "database" || !practiceId.trim()) return false;
  const [practice] = await db.select({ tier: practices.subscriptionTier })
    .from(practices).where(and(eq(practices.id, practiceId), isNull(practices.deletedAt))).limit(1);
  return practice?.tier === "enterprise";
}

export const CLINIC_PAID_FEATURES_MESSAGE =
  "This clinic does not have access to paid AI and SMS features. Contact your administrator.";
