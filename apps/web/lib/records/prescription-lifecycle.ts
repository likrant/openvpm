export const PRESCRIPTION_LIFECYCLE_REASON_MAX_LENGTH = 500;
export const PRESCRIPTION_LIFECYCLE_REASON_MIN_LENGTH = 5;

export type PrescriptionStatus =
  | "active"
  | "completed"
  | "cancelled"
  | "expired";

export type PrescriptionEventType =
  | "created"
  | "refill_dispensed"
  | "refill_authorized"
  | "completed"
  | "cancelled"
  | "expired";

export function effectivePrescriptionStatus(input: {
  status: PrescriptionStatus;
  endDate: string | null;
  today: string;
}): PrescriptionStatus {
  if (
    input.status === "active" &&
    input.endDate !== null &&
    input.endDate < input.today
  ) {
    return "expired";
  }
  return input.status;
}

export function isPrescriptionLifecycleReasonValid(value: string): boolean {
  const length = value.trim().length;
  return (
    length >= PRESCRIPTION_LIFECYCLE_REASON_MIN_LENGTH &&
    length <= PRESCRIPTION_LIFECYCLE_REASON_MAX_LENGTH
  );
}

export function prescriptionLifecycleHistoryLabel(
  input: {
    eventType: PrescriptionEventType;
    productId: string | null;
    quantity: number | null;
  },
  translate: (key: PrescriptionEventType | "createdWithStock", values?: { quantity: number }) => string,
): string {
  if (
    input.eventType === "created" &&
    input.productId &&
    input.quantity != null &&
    input.quantity > 0
  ) {
    return translate("createdWithStock", { quantity: input.quantity });
  }
  return translate(input.eventType);
}
