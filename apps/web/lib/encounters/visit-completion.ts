export type VisitCompletionTarget =
  | "patient"
  | "soap"
  | "charge_capture"
  | "reconciliation"
  | "closeout"
  | "complete"
  | "blocked"
  | "loading";

export type VisitCompletionAction = {
  target: VisitCompletionTarget;
  message: "done" | "patient" | "start" | "checking" | "clinical" | "vet" | "charges" | "desk" | "match" | "verify" | "instructions" | "staff" | "pay" | "permission";
};

const PACKAGE_PRICED_MEDICATION_PATTERN =
  /(?:\(\s*\d+(?:\.\d+)?\s*(?:ct|count|ml|oz|g)\s*\)|\b(?:bottle|box|package)\b)/i;

export function requiresPrescriptionInventoryUnitReview(input: {
  description: string;
}): boolean {
  return PACKAGE_PRICED_MEDICATION_PATTERN.test(input.description);
}

export function getVisitCompletionAction(input: {
  appointmentStatus: string;
  hasPatient: boolean;
  closeoutStatus: string | null | undefined;
  stateReady: boolean;
  linkedSoapCount: number | undefined;
  hasActiveInvoice: boolean;
  unresolvedWorkCount: number | undefined;
  canCreateSoap: boolean;
  canManageBilling: boolean;
  canManageVisit: boolean;
}): VisitCompletionAction {
  if (
    input.appointmentStatus === "checked_out" ||
    input.closeoutStatus === "completed"
  ) {
    return {
      target: "complete",
      message: "done",
    };
  }

  if (!input.hasPatient) {
    return {
      target: "patient",
      message: "patient",
    };
  }

  if (input.appointmentStatus !== "in_exam") {
    return {
      target: "blocked",
      message: "start",
    };
  }

  if (!input.stateReady) {
    return {
      target: "loading",
      message: "checking",
    };
  }

  const clinicalRecordComplete =
    (input.linkedSoapCount ?? 0) > 0 ||
    input.closeoutStatus === "clinical_finalized";

  if (!clinicalRecordComplete) {
    return input.canCreateSoap
      ? {
          target: "soap",
          message: "clinical",
        }
      : {
          target: "blocked",
          message: "vet",
        };
  }

  if (!input.hasActiveInvoice) {
    return input.canManageBilling
      ? {
          target: "charge_capture",
          message: "charges",
        }
      : {
          target: "blocked",
          message: "desk",
        };
  }

  if ((input.unresolvedWorkCount ?? 0) > 0) {
    return input.canManageVisit
      ? {
          target: "reconciliation",
          message: "match",
        }
      : {
          target: "blocked",
          message: "verify",
        };
  }

  if (input.closeoutStatus !== "clinical_finalized") {
    return input.canManageVisit
      ? {
          target: "closeout",
          message: "instructions",
        }
      : {
          target: "blocked",
          message: "staff",
        };
  }

  return input.canManageVisit
    ? {
        target: "closeout",
        message: "pay",
      }
    : {
        target: "blocked",
        message: "permission",
      };
}
