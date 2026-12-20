/** Optional self-host policy. An empty allowlist denies all paid provider calls. */
export function clinicPaidFeaturesAllowed(practiceId: string): boolean {
  const mode = process.env.CLINIC_PAID_FEATURES_MODE?.trim();
  if (!mode) return true;
  if (mode !== "allowlist") return false;
  const id = practiceId.trim();
  if (!id) return false;
  return (process.env.CLINIC_PRO_PRACTICE_IDS ?? "")
    .split(",")
    .some((value) => value.trim() === id);
}

export const CLINIC_PAID_FEATURES_MESSAGE =
  "This clinic does not have access to paid AI and SMS features. Contact your administrator.";
