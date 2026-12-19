export type CommunicationStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export type CommunicationStatusInput = {
  status: string | null | undefined;
  channel?: string | null;
  direction?: string | null;
  readAt?: Date | string | null;
  reminderOutcome?: string | null;
};

const communicationStatusLabels: Record<CommunicationStatus, string> = {
  pending: "Pending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
};
export type CommunicationStatusKey =
  | CommunicationStatus
  | "deliveryUnknown"
  | "readByClinic"
  | "unread"
  | "readByClient"
  | "deliveredToPortal";

const unreadInboundStatuses = new Set(["pending", "sent", "delivered"]);

export function communicationStatusKey(
  input: CommunicationStatusInput
): CommunicationStatusKey | null {
  const status = input.status?.trim();
  if (!status) return null;

  // The provider never confirmed this send; it may have been delivered.
  if (status === "pending" && input.reminderOutcome === "outcome_unknown") {
    return "deliveryUnknown";
  }

  if (input.direction === "inbound") {
    if (input.readAt || status === "read") return "readByClinic";
    if (unreadInboundStatuses.has(status)) return "unread";
  }

  if (
    input.direction === "outbound" &&
    input.channel === "portal" &&
    status === "read"
  ) {
    return "readByClient";
  }

  if (
    input.direction === "outbound" &&
    input.channel === "portal" &&
    status === "delivered"
  ) {
    return "deliveredToPortal";
  }

  return Object.prototype.hasOwnProperty.call(communicationStatusLabels, status)
    ? (status as CommunicationStatus)
    : null;
}

const specialStatusLabels: Record<Exclude<CommunicationStatusKey, CommunicationStatus>, string> = {
  deliveryUnknown: "Delivery unknown",
  readByClinic: "Read by clinic",
  unread: "Unread",
  readByClient: "Read by client",
  deliveredToPortal: "Delivered to portal",
};

export function communicationStatusLabel(input: CommunicationStatusInput): string {
  const key = communicationStatusKey(input);
  if (!key) return input.status?.trim() ?? "";
  return key in communicationStatusLabels
    ? communicationStatusLabels[key as CommunicationStatus]
    : specialStatusLabels[key as keyof typeof specialStatusLabels];
}
