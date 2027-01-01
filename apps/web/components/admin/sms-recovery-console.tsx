"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

const EMPTY_UUID = "00000000-0000-4000-8000-000000000000";
const QUEUE_LIMIT = 25;
const WITHHELD_PHONE_LIKE_OPERATIONAL_ID = "[withheld: phone-like identifier]";
const PROVIDER_SUPPORT_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9_.:/#-]{2,254}$/;

type AttemptSelection = {
  practiceId: string;
  attemptId: string;
  classification:
    | "missing_provider_result"
    | "outcome_unknown"
    | "terminal_projection_pending";
};

type DeliverySelection = {
  eventId: string;
  queueReason:
    | "identity_conflict"
    | "unmatched"
    | "unknown_status"
    | "projection_miss";
  pendingHistoryId: string | null;
};

type ProviderEventSelection = {
  eventId: string;
  conflictId: string | null;
  practiceId: string | null;
  locationId: string | null;
  provider: string;
  kind: "inbound" | "delivery" | "a2p";
  state:
    | "pending"
    | "retry"
    | "blocked_recovery"
    | "quarantined"
    | "identity_conflict";
  lastErrorCode: string | null;
};

type ProviderEventResolution =
  | "authoritative_projection"
  | "conservative_opt_out"
  | "carrier_state_reconciled"
  | "provider_attested_no_projection";

type ProviderSupportReason =
  | "provider_support_invalid_callback"
  | "provider_support_duplicate_callback";

type AttemptOutcome = "accepted" | "definite_failure";
type DeliveryClassification = "sent" | "failed" | "delivered";
type DeliveryReason =
  | "exact_attribution_retry"
  | "provider_portal_status_review"
  | "projection_repair"
  | "identity_conflict_review"
  | "unmatched_evidence_review";

const selectClassName =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50";

function operationId() {
  return window.crypto.randomUUID();
}

function formatTimestamp(value: Date | string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function label(value: string | null | undefined) {
  return value ? value.replaceAll("_", " ") : "—";
}

function looksLikePhoneNumber(value: string) {
  return /^\+?\d[\d ().-]{6,18}$/.test(value.trim());
}

function safeProviderEvidenceId(value: string | null | undefined) {
  if (!value) return "—";
  return looksLikePhoneNumber(value)
    ? WITHHELD_PHONE_LIKE_OPERATIONAL_ID
    : value;
}

function providerEventResolutionOptions(
  selection: ProviderEventSelection | null,
): Array<{ value: ProviderEventResolution; text: string }> {
  if (!selection) return [];
  const isConflict = Boolean(selection.conflictId);
  if (!isConflict && selection.state !== "quarantined") return [];
  if (selection.kind === "inbound") {
    if (isConflict) {
      return selection.practiceId && selection.locationId
        ? [
            {
              value: "conservative_opt_out",
              text: "Conservative opt-out for conflicting inbound evidence",
            },
          ]
        : [];
    }
    if (!selection.practiceId || !selection.locationId) return [];
    const options: Array<{
      value: ProviderEventResolution;
      text: string;
    }> = [
      {
        value: "authoritative_projection",
        text: "Repair and verify inbound projection",
      },
    ];
    if (
      selection.practiceId &&
      selection.locationId &&
      (selection.lastErrorCode === "sender_identity_drift" ||
        selection.lastErrorCode === "immutable_attribution_drift")
    ) {
      options.push({
        value: "conservative_opt_out",
        text: "Conservative opt-out after sender identity drift",
      });
    }
    return options;
  }
  if (selection.kind === "a2p") {
    return selection.practiceId
      ? [
          {
            value: "carrier_state_reconciled",
            text: "Read back and reconcile current carrier state",
          },
        ]
      : [];
  }
  return [
    ...(selection.practiceId
      ? [
          {
            value: "authoritative_projection" as const,
            text: "Repair and verify delivery projection",
          },
        ]
      : []),
    {
      value: "provider_attested_no_projection",
      text: "Provider-attested invalid or duplicate callback",
    },
  ];
}

function EvidenceId({
  label: idLabel,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {idLabel}
      </dt>
      <dd className="mt-0.5 break-all font-mono text-xs">{value ?? "—"}</dd>
    </div>
  );
}

function QueueError({ children }: { children: string }) {
  return (
    <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      {children}
    </div>
  );
}

function ActionNotice({
  message,
  error,
}: {
  message: string | null;
  error: string | null;
}) {
  if (!message && !error) return null;
  return (
    <div
      role="status"
      className={`mt-3 rounded-md border px-3 py-2 text-sm ${
        error
          ? "border-destructive/30 bg-destructive/5 text-destructive"
          : "border-green-200 bg-green-50 text-green-900"
      }`}
    >
      {error ?? message}
    </div>
  );
}

function deliveryReasons(
  queueReason: DeliverySelection["queueReason"],
): Array<{ value: DeliveryReason; text: string }> {
  if (queueReason === "identity_conflict") {
    return [
      {
        value: "identity_conflict_review",
        text: "Quarantine exact identity conflict after review",
      },
    ];
  }
  if (queueReason === "unmatched") {
    return [
      {
        value: "unmatched_evidence_review",
        text: "Quarantine exact unmatched evidence after review",
      },
    ];
  }
  return [
    {
      value: "exact_attribution_retry",
      text: "Retry exact attribution and projection",
    },
    {
      value: "projection_repair",
      text: "Repair a verified projection miss",
    },
    {
      value: "provider_portal_status_review",
      text: "Record status verified in provider portal",
    },
  ];
}

export function SmsRecoveryConsole() {
  const tr = useTranslations("adminSmsRecoveryConsole");
  const utils = trpc.useUtils();
  const attemptQueue = trpc.admin.smsSendAttemptQueue.useQuery(
    { staleMinutes: 15, limit: QUEUE_LIMIT },
    { retry: false },
  );
  const deliveryQueue = trpc.admin.smsDeliveryEventQueue.useQuery(
    { staleMinutes: 60, limit: QUEUE_LIMIT },
    { retry: false },
  );
  const providerEventQueue = trpc.admin.smsProviderEventQueue.useQuery(
    { limit: QUEUE_LIMIT },
    { retry: false },
  );
  const [attemptSelection, setAttemptSelection] =
    useState<AttemptSelection | null>(null);
  const [deliverySelection, setDeliverySelection] =
    useState<DeliverySelection | null>(null);
  const [providerEventSelection, setProviderEventSelection] =
    useState<ProviderEventSelection | null>(null);
  const [providerEventResolution, setProviderEventResolution] = useState<
    ProviderEventResolution | ""
  >("");
  const [providerEventOperationId, setProviderEventOperationId] = useState<
    string | null
  >(null);
  const [providerEventReviewed, setProviderEventReviewed] = useState(false);
  const [providerSupportReference, setProviderSupportReference] = useState("");
  const [providerSupportReason, setProviderSupportReason] = useState<
    ProviderSupportReason | ""
  >("");
  const [providerAttestationConfirmed, setProviderAttestationConfirmed] =
    useState(false);
  const [attemptOutcome, setAttemptOutcome] = useState<AttemptOutcome | "">("");
  const [attemptEvidence, setAttemptEvidence] = useState("");
  const [providerMessageId, setProviderMessageId] = useState("");
  const [attemptReviewed, setAttemptReviewed] = useState(false);
  const [attemptReconciliationId, setAttemptReconciliationId] = useState<
    string | null
  >(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [resendReviewed, setResendReviewed] = useState(false);
  const [resendCompleted, setResendCompleted] = useState(false);
  const [deliveryReason, setDeliveryReason] = useState<DeliveryReason | "">("");
  const [deliveryClassification, setDeliveryClassification] = useState<
    DeliveryClassification | ""
  >("");
  const [deliveryReviewed, setDeliveryReviewed] = useState(false);
  const [deliveryReconciliationId, setDeliveryReconciliationId] = useState<
    string | null
  >(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const attemptDetail = trpc.admin.smsSendAttempt.useQuery(
    {
      practiceId: attemptSelection?.practiceId ?? EMPTY_UUID,
      attemptId: attemptSelection?.attemptId ?? EMPTY_UUID,
    },
    { enabled: Boolean(attemptSelection), retry: false },
  );
  const deliveryDetail = trpc.admin.smsDeliveryEventDetail.useQuery(
    {
      deliveryEventId: deliverySelection?.eventId ?? EMPTY_UUID,
      historyLimit: 100,
    },
    { enabled: Boolean(deliverySelection), retry: false },
  );
  const providerEventResolutionHistory =
    trpc.admin.smsProviderEventResolutionHistory.useQuery(
      { limit: QUEUE_LIMIT },
      { retry: false },
    );

  const effectiveAttemptEvent = useMemo(() => {
    const events = attemptDetail.data?.events ?? [];
    return (
      events.find((event) => event.kind === "reconciliation") ??
      events.find((event) => event.kind === "provider_result") ??
      null
    );
  }, [attemptDetail.data?.events]);
  const backendConfirmedFailure =
    effectiveAttemptEvent?.outcome === "definite_failure";

  const refreshQueues = () => {
    void Promise.all([
      utils.admin.smsSendAttemptQueue.invalidate(),
      utils.admin.smsDeliveryEventQueue.invalidate(),
      utils.admin.smsProviderEventQueue.invalidate(),
      utils.admin.smsProviderEventResolutionHistory.invalidate(),
      utils.admin.smsOperationsHealth.invalidate(),
    ]);
  };

  const reconcileAttempt = trpc.admin.reconcileSmsSendAttempt.useMutation({
    onSuccess: (result, variables) => {
      const expectedRecorded =
        result.attemptId === variables.attemptId &&
        result.outcome === variables.outcome;
      if (!expectedRecorded) {
        setActionError(
          tr("theBackendDidNotConfirmTheReviewed"),
        );
      } else {
        setActionError(null);
        setActionMessage(
          variables.outcome === "definite_failure"
            ? tr("definiteFailureRecordedRefreshingTheImmutableAttempt")
            : tr("providerAcceptanceRecordedAndProjectedFromThe"),
        );
        setAttemptReviewed(false);
        setAttemptReconciliationId(operationId());
      }
      void utils.admin.smsSendAttempt.invalidate({
        practiceId: variables.practiceId,
        attemptId: variables.attemptId,
      });
      refreshQueues();
    },
    onError: (error) => {
      setActionMessage(null);
      setActionError(error.message);
    },
  });
  const resendAttempt = trpc.admin.resendSmsSendAttempt.useMutation({
    onSuccess: (result, variables) => {
      const newAttemptRecorded =
        Boolean(result.attemptId) && result.attemptId !== variables.attemptId;
      setResendCompleted(newAttemptRecorded);
      setActionError(
        newAttemptRecorded
          ? null
          : "error" in result
            ? (result.error ?? tr("resendWasBlocked"))
            : tr("resendWasBlocked"),
      );
      setActionMessage(
        newAttemptRecorded
          ? result.success
            ? tr("explicitResendAcceptedAsNewAttempt", { attemptId: String(result.attemptId) })
            : tr("explicitResendCreatedAttemptProviderOutcome", { attemptId: String(result.attemptId), value: String(label(result.outcome)) })
          : null,
      );
      refreshQueues();
    },
    onError: (error) => {
      setActionMessage(null);
      setActionError(error.message);
    },
  });
  const reconcileDelivery = trpc.admin.reconcileSmsDeliveryEvent.useMutation({
    onSuccess: (result) => {
      setActionError(null);
      setActionMessage(
        tr("deliveryEvidenceReconciledAs", { value: String(label(result.classification)), value2: String(label(result.result)) }),
      );
      setDeliveryReviewed(false);
      setDeliveryReconciliationId(operationId());
      if (deliverySelection) {
        void utils.admin.smsDeliveryEventDetail.invalidate({
          deliveryEventId: deliverySelection.eventId,
          historyLimit: 100,
        });
      }
      refreshQueues();
    },
    onError: (error) => {
      setActionMessage(null);
      setActionError(error.message);
    },
  });
  const resolveProviderEvent = trpc.admin.resolveSmsProviderEvent.useMutation({
    onSuccess: (result) => {
      setActionError(null);
      setActionMessage(
        tr("auditedEvidenceIsRecordedForTheExact", { value: String(result.duplicate ? "Existing" : "New"), value2: String(label(result.resolution)) }),
      );
      setProviderEventReviewed(false);
      setProviderAttestationConfirmed(false);
      setProviderEventOperationId(operationId());
      refreshQueues();
    },
    onError: (error) => {
      setActionMessage(null);
      setActionError(error.message);
    },
  });
  const reconcileProviderA2p =
    trpc.admin.reconcileMessagingRegistration.useMutation({
      onSuccess: (result) => {
        setActionError(null);
        setActionMessage(
          tr("currentCarrierStateWasReadBackAnd", { value: String(result.resolutionId ? "audited resolution evidence was recorded" : "reconciliation evidence was recorded") }),
        );
        setProviderEventReviewed(false);
        setProviderEventOperationId(operationId());
        refreshQueues();
      },
      onError: (error) => {
        setActionMessage(null);
        setActionError(error.message);
      },
    });

  const selectAttempt = (selection: AttemptSelection) => {
    setAttemptSelection(selection);
    setDeliverySelection(null);
    setProviderEventSelection(null);
    setAttemptOutcome("");
    setAttemptEvidence("");
    setProviderMessageId("");
    setAttemptReviewed(false);
    setAttemptReconciliationId(operationId());
    setResendId(operationId());
    setResendReviewed(false);
    setResendCompleted(false);
    setActionMessage(null);
    setActionError(null);
  };

  const selectDelivery = (selection: DeliverySelection) => {
    setDeliverySelection(selection);
    setAttemptSelection(null);
    setProviderEventSelection(null);
    setDeliveryReason("");
    setDeliveryClassification("");
    setDeliveryReviewed(false);
    setDeliveryReconciliationId(operationId());
    setActionMessage(null);
    setActionError(null);
  };

  const selectProviderEvent = (selection: ProviderEventSelection) => {
    setProviderEventSelection(selection);
    setAttemptSelection(null);
    setDeliverySelection(null);
    setProviderEventResolution("");
    setProviderEventOperationId(operationId());
    setProviderEventReviewed(false);
    setProviderSupportReference("");
    setProviderSupportReason("");
    setProviderAttestationConfirmed(false);
    setActionMessage(null);
    setActionError(null);
  };

  const terminalProjectionOutcome =
    attemptSelection?.classification === "terminal_projection_pending" &&
    (effectiveAttemptEvent?.outcome === "accepted" ||
      effectiveAttemptEvent?.outcome === "definite_failure")
      ? effectiveAttemptEvent.outcome
      : null;
  const reviewedAttemptOutcome = terminalProjectionOutcome || attemptOutcome;
  const reviewedProviderMessageId =
    terminalProjectionOutcome === "accepted"
      ? (effectiveAttemptEvent?.providerMessageId ?? "")
      : providerMessageId.trim();
  const providerIdLooksSensitive =
    reviewedProviderMessageId === WITHHELD_PHONE_LIKE_OPERATIONAL_ID ||
    looksLikePhoneNumber(reviewedProviderMessageId);
  const canReconcileAttempt = Boolean(
    attemptSelection &&
    attemptDetail.data &&
    attemptReconciliationId &&
    reviewedAttemptOutcome &&
    attemptEvidence &&
    attemptReviewed &&
    (reviewedAttemptOutcome !== "accepted" ||
      (reviewedProviderMessageId && !providerIdLooksSensitive)) &&
    !reconcileAttempt.isPending,
  );

  const deliveryReasonOptions = deliverySelection
    ? deliveryReasons(deliverySelection.queueReason)
    : [];
  const reviewedHistory =
    deliverySelection?.pendingHistoryId && deliveryDetail.data
      ? deliveryDetail.data.history.find(
          (history) => history.id === deliverySelection.pendingHistoryId,
        )
      : null;
  const quarantineReason =
    deliveryReason === "identity_conflict_review" ||
    deliveryReason === "unmatched_evidence_review";
  const exactQuarantineEvidence =
    deliveryReason === "identity_conflict_review"
      ? reviewedHistory?.result === "ambiguous"
      : deliveryReason === "unmatched_evidence_review"
        ? reviewedHistory?.result === "unmatched"
        : !deliverySelection?.pendingHistoryId;
  const canReconcileDelivery = Boolean(
    deliverySelection &&
    deliveryDetail.data &&
    deliveryReconciliationId &&
    deliveryReason &&
    deliveryReviewed &&
    exactQuarantineEvidence &&
    !deliveryDetail.data.truncated &&
    (deliveryReason !== "provider_portal_status_review" ||
      deliveryClassification) &&
    !reconcileDelivery.isPending,
  );
  const providerEventResolutionOptionsForSelection =
    providerEventResolutionOptions(providerEventSelection);
  const providerSupportReferenceInvalid = Boolean(
    providerSupportReference &&
    (!PROVIDER_SUPPORT_REFERENCE.test(providerSupportReference) ||
      looksLikePhoneNumber(providerSupportReference)),
  );
  const providerAttestationReady =
    providerEventResolution !== "provider_attested_no_projection" ||
    (providerSupportReference.trim().length >= 3 &&
      !providerSupportReferenceInvalid &&
      Boolean(providerSupportReason) &&
      providerAttestationConfirmed);
  const canResolveProviderEvent = Boolean(
    providerEventSelection &&
    providerEventOperationId &&
    providerEventResolution &&
    providerEventReviewed &&
    providerAttestationReady &&
    !resolveProviderEvent.isPending &&
    !reconcileProviderA2p.isPending,
  );

  return (
    <section className="mt-6 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <ShieldCheck className="h-4 w-4" />
            <span className="text-sm">{tr("sMSEvidenceRecovery")}</span>
          </div>
          <p className="mt-2 max-w-3xl text-xs text-muted-foreground">
            {tr("boundedOldestFirstOperationalEvidenceOnlyPhone")}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            attemptQueue.isFetching ||
            deliveryQueue.isFetching ||
            providerEventQueue.isFetching
          }
          onClick={refreshQueues}
        >
          <RefreshCw className="mr-2 h-4 w-4" />
          {tr("refreshEvidence")}
        </Button>
      </div>

      <ActionNotice message={actionMessage} error={actionError} />

      <div className="mt-5">
        <h3 className="text-sm font-semibold">{tr("providerEventProjection")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("redactedLifecycleStateOnlyMessageBodiesPhone")}
        </p>
        {providerEventQueue.error ? (
          <QueueError>
            {tr("couldNotLoadTheProviderEventProjection")}
          </QueueError>
        ) : providerEventQueue.data ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {tr("pending")} {providerEventQueue.data.counts.pending} {tr("retry")}{" "}
              {providerEventQueue.data.counts.retry} {tr("recoveryBlocked")}{" "}
              {providerEventQueue.data.counts.blockedRecovery} {tr("quarantined")}{" "}
              {providerEventQueue.data.counts.quarantined} {tr("identityConflicts")}{" "}
              {providerEventQueue.data.counts.conflicts} {tr("stale")}{" "}
              {providerEventQueue.data.counts.stale}
            </p>
            <div className="mt-3 overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{tr("received")}</th>
                    <th className="px-3 py-2 font-medium">{tr("clinicLocation")}</th>
                    <th className="px-3 py-2 font-medium">{tr("kindState")}</th>
                    <th className="px-3 py-2 font-medium">{tr("redactedEvidence")}</th>
                    <th className="px-3 py-2 font-medium">{tr("action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {providerEventQueue.data.items.map((item, index) => (
                    <tr
                      key={`${item.eventId}:${item.conflictId ?? item.state}:${index}`}
                    >
                      <td className="px-3 py-2 align-top">
                        <p>{formatTimestamp(item.receivedAt)}</p>
                        {item.stale ? (
                          <p className="text-xs font-medium text-amber-700">
                            {tr("stale2")}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p>{item.practiceName}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.locationName ?? tr("practiceWideUnresolved")}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top capitalize">
                        {label(item.kind)} · {label(item.state)}
                        <p className="text-xs text-muted-foreground">
                          {item.provider} {tr("attempt")} {item.attemptCount}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="break-all font-mono text-xs">
                          {tr("event")} {item.eventId}
                        </p>
                        {item.conflictId ? (
                          <p className="mt-1 break-all font-mono text-xs">
                            {tr("conflict")} {item.conflictId}
                          </p>
                        ) : null}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {tr("reason")} {item.lastErrorCode ?? "—"}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        {providerEventResolutionOptions({
                          eventId: item.eventId,
                          conflictId: item.conflictId,
                          practiceId: item.practiceId,
                          locationId: item.locationId,
                          provider: item.provider,
                          kind: item.kind,
                          state: item.state,
                          lastErrorCode: item.lastErrorCode,
                        }).length ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              selectProviderEvent({
                                eventId: item.eventId,
                                conflictId: item.conflictId,
                                practiceId: item.practiceId,
                                locationId: item.locationId,
                                provider: item.provider,
                                kind: item.kind,
                                state: item.state,
                                lastErrorCode: item.lastErrorCode,
                              })
                            }
                          >
                            {tr("reviewIncident")}
                            <ChevronRight className="ml-1 h-4 w-4" />
                          </Button>
                        ) : (
                          <span className="text-xs font-medium text-amber-700">
                            {tr("projectionOrAttributionRequired")}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {providerEventQueue.data.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-6 text-center text-muted-foreground"
                      >
                        {tr("noProviderEventsNeedProjectionOrOperator")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {providerEventQueue.data.truncated ? (
              <p className="mt-2 text-xs font-medium text-amber-700">
                {tr("queueIsBoundedResolveTheOldestItems")}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {tr("loadingProviderEventEvidence")}
          </p>
        )}
      </div>

      {providerEventSelection ? (
        <div className="mt-6 rounded-md border border-amber-300 bg-amber-50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-amber-950">
                {tr("exactProviderEventIncident")}
              </h3>
              <p className="mt-1 break-all font-mono text-xs text-amber-900">
                {tr("event")} {providerEventSelection.eventId}
              </p>
              {providerEventSelection.conflictId ? (
                <p className="mt-1 break-all font-mono text-xs text-amber-900">
                  {tr("conflict")} {providerEventSelection.conflictId}
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setProviderEventSelection(null)}
            >
              {tr("close")}
            </Button>
          </div>
          <p className="mt-3 text-xs text-amber-950">
            {label(providerEventSelection.kind)} ·{" "}
            {providerEventSelection.provider} ·{" "}
            {label(providerEventSelection.state)} {tr("reason2")}{" "}
            {providerEventSelection.lastErrorCode ?? "—"}{tr("onlyModesPermittedForThisExactIncident")}
          </p>
          <label className="mt-4 block text-xs font-medium text-amber-950">
            {tr("auditedResolution")}
            <select
              className={`${selectClassName} mt-1 bg-background`}
              value={providerEventResolution}
              onChange={(event) => {
                setProviderEventResolution(
                  event.target.value as ProviderEventResolution | "",
                );
                setProviderEventReviewed(false);
                setProviderAttestationConfirmed(false);
              }}
            >
              <option value="">{tr("chooseAnAllowedResolution")}</option>
              {providerEventResolutionOptionsForSelection.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.text}
                </option>
              ))}
            </select>
          </label>

          {providerEventResolution === "carrier_state_reconciled" ? (
            <p className="mt-3 rounded-md border border-amber-300 bg-background px-3 py-2 text-xs text-amber-950">
              {tr("thisPerformsACurrentCarrierReadbackWhile")}
            </p>
          ) : null}

          {providerEventResolution === "provider_attested_no_projection" ? (
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className="text-xs font-medium text-amber-950">
                {tr("providerSupportTicketReference")}
                <Input
                  className="mt-1 bg-background font-mono"
                  value={providerSupportReference}
                  maxLength={255}
                  autoComplete="off"
                  aria-invalid={providerSupportReferenceInvalid}
                  placeholder={tr("tICKET12345")}
                  onChange={(event) => {
                    setProviderSupportReference(event.target.value);
                    setProviderAttestationConfirmed(false);
                  }}
                />
              </label>
              <label className="text-xs font-medium text-amber-950">
                {tr("providerSupportedFinding")}
                <select
                  className={`${selectClassName} mt-1 bg-background`}
                  value={providerSupportReason}
                  onChange={(event) => {
                    setProviderSupportReason(
                      event.target.value as ProviderSupportReason | "",
                    );
                    setProviderAttestationConfirmed(false);
                  }}
                >
                  <option value="">{tr("chooseProviderFinding")}</option>
                  <option value="provider_support_invalid_callback">
                    {tr("invalidCallbackNoTenantProjection")}
                  </option>
                  <option value="provider_support_duplicate_callback">
                    {tr("duplicateCallbackNoNewTenantProjection")}
                  </option>
                </select>
              </label>
              {providerSupportReferenceInvalid ? (
                <p className="text-xs font-medium text-destructive md:col-span-2">
                  {tr("phoneLikeValuesCannotBeUsedAs")}
                </p>
              ) : null}
              <label className="flex items-start gap-2 text-xs text-amber-950 md:col-span-2">
                <Checkbox
                  checked={providerAttestationConfirmed}
                  onChange={(event) =>
                    setProviderAttestationConfirmed(event.target.checked)
                  }
                />
                <span>
                  {tr("iExplicitlyAttestThatProviderSupportVerified")}
                </span>
              </label>
            </div>
          ) : null}

          <label className="mt-4 flex items-start gap-2 text-xs text-amber-950">
            <Checkbox
              checked={providerEventReviewed}
              onChange={(event) =>
                setProviderEventReviewed(event.target.checked)
              }
            />
            <span>
              {tr("iSelectedThisExactEvent")}
              {providerEventSelection.conflictId ? tr("andConflict") : ""}{tr("reviewedTheRedactedIncidentStateAndUnderstand")}
            </span>
          </label>
          <p className="mt-3 break-all font-mono text-[11px] text-amber-900">
            {tr("resolutionUUID")} {providerEventOperationId}
          </p>
          <Button
            type="button"
            className="mt-3"
            disabled={!canResolveProviderEvent}
            onClick={() => {
              if (
                !providerEventOperationId ||
                !providerEventResolution ||
                !providerEventSelection
              ) {
                return;
              }
              if (
                !window.confirm(
                  tr("applyToExactProviderEventThisAppends", { value: String(label(providerEventResolution)), eventId: String(providerEventSelection.eventId), value3: String(providerEventSelection.conflictId ? ` and conflict ${providerEventSelection.conflictId}` : "") }),
                )
              ) {
                return;
              }
              setActionError(null);
              setActionMessage(null);
              if (providerEventResolution === "carrier_state_reconciled") {
                if (!providerEventSelection.practiceId) return;
                reconcileProviderA2p.mutate({
                  practiceId: providerEventSelection.practiceId,
                  remediation: {
                    providerEventId: providerEventSelection.eventId,
                    conflictId: providerEventSelection.conflictId ?? undefined,
                    operationId: providerEventOperationId,
                  },
                });
                return;
              }
              if (
                providerEventResolution === "provider_attested_no_projection"
              ) {
                if (!providerSupportReason) return;
                resolveProviderEvent.mutate({
                  eventId: providerEventSelection.eventId,
                  conflictId: providerEventSelection.conflictId,
                  operationId: providerEventOperationId,
                  resolution: providerEventResolution,
                  externalEvidenceReference: providerSupportReference.trim(),
                  reasonCode: providerSupportReason,
                  providerAttestationConfirmed: true,
                });
                return;
              }
              resolveProviderEvent.mutate({
                eventId: providerEventSelection.eventId,
                conflictId: providerEventSelection.conflictId,
                operationId: providerEventOperationId,
                resolution: providerEventResolution,
              });
            }}
          >
            <ShieldCheck className="mr-2 h-4 w-4" />
            {tr("applyAuditedResolution")}
          </Button>
        </div>
      ) : null}

      <div className="mt-5">
        <h3 className="text-sm font-semibold">
          {tr("providerEventResolutionHistory")}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("newest")} {QUEUE_LIMIT} {tr("immutableResolutionRecordsThisViewContainsOperational")}
        </p>
        {providerEventResolutionHistory.error ? (
          <QueueError>
            {tr("couldNotLoadProviderEventResolutionHistory")}
          </QueueError>
        ) : providerEventResolutionHistory.data ? (
          <>
            <div className="mt-3 overflow-x-auto rounded-md border border-border">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{tr("resolved")}</th>
                    <th className="px-3 py-2 font-medium">{tr("incident")}</th>
                    <th className="px-3 py-2 font-medium">
                      {tr("resolutionEvidence")}
                    </th>
                    <th className="px-3 py-2 font-medium">{tr("operator")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {providerEventResolutionHistory.data.events.map((item) => (
                    <tr key={item.resolutionId}>
                      <td className="px-3 py-2 align-top">
                        {formatTimestamp(item.resolvedAt)}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="break-all font-mono">
                          {tr("event")} {item.eventId}
                        </p>
                        <p className="mt-1 break-all font-mono text-muted-foreground">
                          {tr("conflict")} {item.conflictId ?? "—"}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top capitalize">
                        {label(item.kind)} · {label(item.resolution)}
                        <p className="mt-1 text-muted-foreground">
                          {label(item.reasonCode)} · {label(item.evidenceType)}
                        </p>
                        {item.externalEvidenceReference ? (
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("reference")}{" "}
                            {safeProviderEvidenceId(
                              item.externalEvidenceReference,
                            )}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {item.operatorLabel}
                      </td>
                    </tr>
                  ))}
                  {providerEventResolutionHistory.data.events.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-3 py-5 text-center text-muted-foreground"
                      >
                        {tr("noProviderEventResolutionsAreRecorded")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {providerEventResolutionHistory.data.truncated ? (
              <p className="mt-2 text-xs font-medium text-amber-700">
                {tr("resolutionHistoryIsBoundedToTheNewest")} {QUEUE_LIMIT} {tr("rows")}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {tr("loadingProviderEventResolutionHistory")}
          </p>
        )}
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">{tr("sendAttemptExceptions")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("atMost")} {QUEUE_LIMIT} {tr("rowsOrphanCommunicationClaimsAreVisibleFor")}
          </p>
          {attemptQueue.error ? (
            <QueueError>
              {tr("couldNotLoadTheSendAttemptRecovery")}
            </QueueError>
          ) : attemptQueue.data ? (
            <div className="mt-3 overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{tr("ageProvider")}</th>
                    <th className="px-3 py-2 font-medium">{tr("evidence")}</th>
                    <th className="px-3 py-2 font-medium">{tr("action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {attemptQueue.data.items.map((item) => (
                    <tr
                      key={`${item.practiceId}:${item.attemptId ?? item.communicationId}`}
                    >
                      <td className="px-3 py-2 align-top">
                        <p>{formatTimestamp(item.createdAt)}</p>
                        <p className="text-xs capitalize text-muted-foreground">
                          {item.provider ?? tr("noAttempt")} ·{" "}
                          {label(item.classification)}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="break-all font-mono text-xs">
                          {tr("practice")} {item.practiceId}
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                          {item.attemptId
                            ? tr("attempt2", { attemptId: String(item.attemptId) })
                            : tr("communication", { value: String(item.communicationId ?? "unavailable") })}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        {item.attemptId ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              selectAttempt({
                                practiceId: item.practiceId,
                                attemptId: item.attemptId!,
                                classification:
                                  item.classification as AttemptSelection["classification"],
                              })
                            }
                          >
                            {tr("inspectHistory")}
                            <ChevronRight className="ml-1 h-4 w-4" />
                          </Button>
                        ) : (
                          <span className="text-xs font-medium text-amber-700">
                            {tr("manualInvestigationOnly")}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {attemptQueue.data.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-3 py-6 text-center text-muted-foreground"
                      >
                        {tr("noStaleSendAttemptsNeedRecovery")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("loadingSendEvidence")}
            </p>
          )}
        </div>

        <div>
          <h3 className="text-sm font-semibold">{tr("deliveryEventExceptions")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("atMost")} {QUEUE_LIMIT} {tr("actionableEventsStaleAcceptedSendsWithoutA")}
          </p>
          {deliveryQueue.error ? (
            <QueueError>
              {tr("couldNotLoadTheDeliveryEventRecovery")}
            </QueueError>
          ) : deliveryQueue.data ? (
            <div className="mt-3 overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">
                      {tr("receivedProvider")}
                    </th>
                    <th className="px-3 py-2 font-medium">{tr("evidence")}</th>
                    <th className="px-3 py-2 font-medium">{tr("action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {deliveryQueue.data.items.map((item) => (
                    <tr key={item.eventId}>
                      <td className="px-3 py-2 align-top">
                        <p>{formatTimestamp(item.receivedAt)}</p>
                        <p className="text-xs capitalize text-muted-foreground">
                          {item.provider} · {label(item.queueReason)}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <p className="break-all font-mono text-xs">
                          {tr("event")} {item.eventId}
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                          {tr("incident2")}{" "}
                          {item.pendingHistoryId ?? tr("derivedStatusProjection")}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            selectDelivery({
                              eventId: item.eventId!,
                              queueReason:
                                item.queueReason as DeliverySelection["queueReason"],
                              pendingHistoryId: item.pendingHistoryId,
                            })
                          }
                        >
                          {tr("inspectHistory")}
                          <ChevronRight className="ml-1 h-4 w-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {deliveryQueue.data.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-3 py-6 text-center text-muted-foreground"
                      >
                        {tr("noDeliveryEventsNeedReconciliation")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("loadingDeliveryEvidence")}
            </p>
          )}
          {deliveryQueue.data?.staleAcceptedWithoutFinalDelivery.length ? (
            <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {deliveryQueue.data.staleAcceptedWithoutFinalDelivery.length}{" "}
              {tr("acceptedSendSHaveNoFinalCallback")}
            </div>
          ) : null}
        </div>
      </div>

      {attemptSelection ? (
        <div className="mt-6 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">{tr("exactSendAttemptHistory")}</h3>
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {attemptSelection.practiceId}:{attemptSelection.attemptId}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setAttemptSelection(null)}
            >
              {tr("close")}
            </Button>
          </div>
          {attemptDetail.error ? (
            <QueueError>
              {tr("couldNotLoadThisExactSendAttempt")}
            </QueueError>
          ) : attemptDetail.data ? (
            <>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <EvidenceId
                  label={tr("attempt3")}
                  value={attemptDetail.data.attempt.id}
                />
                <EvidenceId
                  label={tr("practice2")}
                  value={attemptDetail.data.attempt.practiceId}
                />
                <EvidenceId
                  label={tr("location")}
                  value={attemptDetail.data.attempt.locationId}
                />
                <EvidenceId
                  label={tr("communication2")}
                  value={attemptDetail.data.attempt.communicationId}
                />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                {tr("created")} {formatTimestamp(attemptDetail.data.attempt.createdAt)}{" "}
                {tr("provider")} {attemptDetail.data.attempt.provider} {tr("source")}{" "}
                {label(attemptDetail.data.attempt.source)}
              </p>
              <div className="mt-4 overflow-x-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{tr("recorded")}</th>
                      <th className="px-3 py-2 font-medium">{tr("kindOutcome")}</th>
                      <th className="px-3 py-2 font-medium">
                        {tr("immutableEvidenceIDs")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {attemptDetail.data.events.map((event) => (
                      <tr key={event.id}>
                        <td className="px-3 py-2 align-top">
                          {formatTimestamp(event.createdAt)}
                        </td>
                        <td className="px-3 py-2 align-top capitalize">
                          {label(event.kind)} · {label(event.outcome)}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <p className="break-all font-mono">
                            {tr("event")} {event.id}
                          </p>
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("providerMessage")}{" "}
                            {safeProviderEvidenceId(event.providerMessageId)}
                          </p>
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("key")} {event.eventKey}
                          </p>
                        </td>
                      </tr>
                    ))}
                    {attemptDetail.data.events.length === 0 ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-3 py-5 text-center text-muted-foreground"
                        >
                          {tr("noProviderResultEvidenceHasBeenRecorded")}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("freeTextEventDetailAndOperatorIdentity")}
              </p>

              {!effectiveAttemptEvent ||
              effectiveAttemptEvent.outcome === "outcome_unknown" ||
              terminalProjectionOutcome ? (
                <div className="mt-5 rounded-md border border-amber-300 bg-amber-50 p-4">
                  <h4 className="text-sm font-semibold text-amber-950">
                    {tr("reconcileReviewedProviderOutcome")}
                  </h4>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <label className="text-xs font-medium">
                      {tr("reviewedOutcome")}
                      {terminalProjectionOutcome ? (
                        <Input
                          className="mt-1 capitalize"
                          value={label(terminalProjectionOutcome)}
                          readOnly
                        />
                      ) : (
                        <select
                          className={`${selectClassName} mt-1`}
                          value={attemptOutcome}
                          onChange={(event) => {
                            setAttemptOutcome(
                              event.target.value as AttemptOutcome | "",
                            );
                            if (event.target.value !== "accepted")
                              setProviderMessageId("");
                            setAttemptReviewed(false);
                          }}
                        >
                          <option value="">{tr("chooseReviewedOutcome")}</option>
                          <option value="accepted">{tr("acceptedByProvider")}</option>
                          <option value="definite_failure">
                            {tr("definiteFailure")}
                          </option>
                        </select>
                      )}
                    </label>
                    <label className="text-xs font-medium">
                      {tr("evidenceSource")}
                      <select
                        className={`${selectClassName} mt-1`}
                        value={attemptEvidence}
                        onChange={(event) => {
                          setAttemptEvidence(event.target.value);
                          setAttemptReviewed(false);
                        }}
                      >
                        <option value="">{tr("chooseEvidenceReviewed")}</option>
                        <option value="provider_portal_status">
                          {tr("providerPortalStatus")}
                        </option>
                        <option value="provider_support_confirmation">
                          {tr("providerSupportConfirmation")}
                        </option>
                        <option value="durable_provider_audit">
                          {tr("durableProviderAuditRecord")}
                        </option>
                      </select>
                    </label>
                  </div>
                  {reviewedAttemptOutcome === "accepted" &&
                  !terminalProjectionOutcome ? (
                    <label className="mt-3 block text-xs font-medium">
                      {tr("exactProviderMessageID")}
                      <Input
                        className="mt-1 font-mono"
                        value={providerMessageId}
                        maxLength={255}
                        autoComplete="off"
                        aria-invalid={providerIdLooksSensitive}
                        placeholder={tr("providerEvidenceIDOnly")}
                        onChange={(event) => {
                          setProviderMessageId(event.target.value);
                          setAttemptReviewed(false);
                        }}
                      />
                    </label>
                  ) : null}
                  {providerIdLooksSensitive ? (
                    <p className="mt-2 text-xs font-medium text-destructive">
                      {tr("thisValueIsPhoneLikeOrWas")}
                    </p>
                  ) : null}
                  <label className="mt-3 flex items-start gap-2 text-xs text-amber-950">
                    <Checkbox
                      checked={attemptReviewed}
                      onChange={(event) =>
                        setAttemptReviewed(event.target.checked)
                      }
                    />
                    <span>
                      {tr("iReviewedThisExactAttemptAndIts")}
                    </span>
                  </label>
                  <p className="mt-3 break-all font-mono text-[11px] text-amber-900">
                    {tr("reconciliationUUID")} {attemptReconciliationId}
                  </p>
                  <Button
                    type="button"
                    className="mt-3"
                    disabled={!canReconcileAttempt}
                    onClick={() => {
                      if (
                        !attemptSelection ||
                        !attemptReconciliationId ||
                        !reviewedAttemptOutcome ||
                        !attemptEvidence
                      ) {
                        return;
                      }
                      const acceptedProviderId =
                        reviewedAttemptOutcome === "accepted"
                          ? reviewedProviderMessageId
                          : undefined;
                      if (
                        !window.confirm(
                          tr("recordForExactAttemptThisWritesImmutable", { value: String(label(reviewedAttemptOutcome)), attemptId: String(attemptSelection.attemptId) }),
                        )
                      ) {
                        return;
                      }
                      setActionError(null);
                      setActionMessage(null);
                      reconcileAttempt.mutate({
                        practiceId: attemptSelection.practiceId,
                        attemptId: attemptSelection.attemptId,
                        reconciliationId: attemptReconciliationId,
                        outcome: reviewedAttemptOutcome,
                        providerMessageId: acceptedProviderId,
                        detail: `Evidence source ${attemptEvidence}; reviewed outcome ${reviewedAttemptOutcome}; exact immutable attempt history reviewed; sensitive content excluded.`,
                      });
                    }}
                  >
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                    {tr("recordReviewedOutcome")}
                  </Button>
                </div>
              ) : (
                <div className="mt-5 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
                  {tr("backendConfirmedTerminalOutcome")}{" "}
                  {label(effectiveAttemptEvent.outcome)}.
                </div>
              )}

              {backendConfirmedFailure ? (
                <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-4">
                  <h4 className="text-sm font-semibold">
                    {tr("explicitResendAfterDefiniteFailure")}
                  </h4>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tr("theBackendLedgerConfirmsADefiniteFailure")}
                  </p>
                  <label className="mt-3 flex items-start gap-2 text-xs">
                    <Checkbox
                      checked={resendReviewed}
                      disabled={resendCompleted}
                      onChange={(event) =>
                        setResendReviewed(event.target.checked)
                      }
                    />
                    <span>
                      {tr("iConfirmThisIsTheExactFailed")}
                    </span>
                  </label>
                  <p className="mt-3 break-all font-mono text-[11px] text-muted-foreground">
                    {tr("resendUUID")} {resendId}
                  </p>
                  <Button
                    type="button"
                    variant="destructive"
                    className="mt-3"
                    disabled={
                      !resendReviewed ||
                      !resendId ||
                      resendCompleted ||
                      resendAttempt.isPending
                    }
                    onClick={() => {
                      if (!resendId) return;
                      if (
                        !window.confirm(
                          tr("sendOneNewSMSForDefinitivelyFailed", { attemptId: String(attemptSelection.attemptId) }),
                        )
                      ) {
                        return;
                      }
                      setActionError(null);
                      setActionMessage(null);
                      resendAttempt.mutate({
                        practiceId: attemptSelection.practiceId,
                        attemptId: attemptSelection.attemptId,
                        resendId,
                      });
                    }}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {resendCompleted
                      ? tr("resendAlreadyRequested")
                      : tr("confirmOneResend")}
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("loadingExactAttemptHistory")}
            </p>
          )}
        </div>
      ) : null}

      {deliverySelection ? (
        <div className="mt-6 rounded-md border border-border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold">{tr("exactDeliveryEventHistory")}</h3>
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {deliverySelection.eventId}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDeliverySelection(null)}
            >
              {tr("close")}
            </Button>
          </div>
          {deliveryDetail.error ? (
            <QueueError>
              {tr("couldNotLoadThisExactDeliveryEvent")}
            </QueueError>
          ) : deliveryDetail.data ? (
            <>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <EvidenceId
                  label={tr("event2")}
                  value={deliveryDetail.data.event.id}
                />
                <EvidenceId
                  label={tr("providerEvent")}
                  value={deliveryDetail.data.event.providerEventId}
                />
                <EvidenceId
                  label={tr("providerMessage2")}
                  value={safeProviderEvidenceId(
                    deliveryDetail.data.event.providerMessageId,
                  )}
                />
                <EvidenceId
                  label={tr("payloadFingerprint")}
                  value={deliveryDetail.data.event.payloadFingerprintSha256}
                />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                {tr("received")} {formatTimestamp(deliveryDetail.data.event.receivedAt)}{" "}
                {tr("provider")} {deliveryDetail.data.event.provider} {tr("event3")}{" "}
                {label(deliveryDetail.data.event.providerEventType)} {tr("observed")}{" "}
                {label(deliveryDetail.data.event.providerStatus)} {tr("classified")}{" "}
                {label(deliveryDetail.data.event.classification)} {tr("errorCode")}{" "}
                {deliveryDetail.data.event.providerErrorCode ?? "—"}
              </p>
              <div className="mt-4 overflow-x-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{tr("recorded")}</th>
                      <th className="px-3 py-2 font-medium">{tr("kindResult")}</th>
                      <th className="px-3 py-2 font-medium">
                        {tr("exactEvidenceLinks")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {deliveryDetail.data.history.map((history) => (
                      <tr key={history.id}>
                        <td className="px-3 py-2 align-top">
                          {formatTimestamp(history.createdAt)}
                        </td>
                        <td className="px-3 py-2 align-top capitalize">
                          {label(history.kind)} · {label(history.result)} ·{" "}
                          {label(history.classification)}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <p className="break-all font-mono">
                            {tr("history")} {history.id}
                          </p>
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("reviewed")} {history.reviewedHistoryId ?? "—"}
                          </p>
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("practice")} {history.practiceId ?? "—"} {tr("attempt")}{" "}
                            {history.attemptId ?? "—"}
                          </p>
                          <p className="mt-1 break-all font-mono text-muted-foreground">
                            {tr("key")} {history.eventKey}
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("freeTextHistoryDetailAndOperatorIdentity")}
              </p>
              {deliveryDetail.data.truncated ? (
                <p className="mt-2 text-xs font-medium text-destructive">
                  {tr("thisEventHasMoreHistoryThanThe")}
                </p>
              ) : null}
              {deliveryDetail.data.candidateAttempts.length ? (
                <div className="mt-3 rounded-md border border-border p-3">
                  <p className="text-xs font-semibold">
                    {tr("exactAttributionCandidates")}
                  </p>
                  <ul className="mt-2 space-y-1 font-mono text-xs">
                    {deliveryDetail.data.candidateAttempts.map((candidate) => (
                      <li
                        key={`${candidate.practiceId}:${candidate.attemptId}`}
                        className="break-all"
                      >
                        {candidate.practiceId}:{candidate.attemptId}
                      </li>
                    ))}
                  </ul>
                  {deliveryDetail.data.candidateAttemptsTruncated ? (
                    <p className="mt-2 text-xs font-medium text-amber-700">
                      {tr("candidateEvidenceIsTruncatedDoNotReconcile")}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-5 rounded-md border border-amber-300 bg-amber-50 p-4">
                <h4 className="text-sm font-semibold text-amber-950">
                  {tr("reconcileReviewedDeliveryEvidence")}
                </h4>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <label className="text-xs font-medium">
                    {tr("reason3")}
                    <select
                      className={`${selectClassName} mt-1`}
                      value={deliveryReason}
                      onChange={(event) => {
                        const next = event.target.value as DeliveryReason | "";
                        setDeliveryReason(next);
                        if (next !== "provider_portal_status_review") {
                          setDeliveryClassification("");
                        }
                        setDeliveryReviewed(false);
                      }}
                    >
                      <option value="">{tr("chooseExactRecoveryReason")}</option>
                      {deliveryReasonOptions.map((reason) => (
                        <option key={reason.value} value={reason.value}>
                          {reason.text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-medium">
                    {tr("reviewedClassification")}
                    <select
                      className={`${selectClassName} mt-1`}
                      value={deliveryClassification}
                      disabled={
                        deliveryReason !== "provider_portal_status_review"
                      }
                      onChange={(event) => {
                        setDeliveryClassification(
                          event.target.value as DeliveryClassification | "",
                        );
                        setDeliveryReviewed(false);
                      }}
                    >
                      <option value="">
                        {deliveryReason === "provider_portal_status_review"
                          ? tr("chooseProviderConfirmedStatus")
                          : tr("derivedFromDurableEvidence")}
                      </option>
                      <option value="sent">{tr("sent")}</option>
                      <option value="failed">{tr("failed")}</option>
                      <option value="delivered">{tr("delivered")}</option>
                    </select>
                  </label>
                </div>
                {quarantineReason ? (
                  <p className="mt-3 break-all font-mono text-[11px] text-amber-900">
                    {tr("exactReviewedIncident")}{" "}
                    {deliverySelection.pendingHistoryId ?? tr("missing")}
                  </p>
                ) : null}
                {!exactQuarantineEvidence ? (
                  <p className="mt-2 text-xs font-medium text-destructive">
                    {tr("theExactUnresolvedHistoryRowIsAbsent")}
                  </p>
                ) : null}
                <label className="mt-3 flex items-start gap-2 text-xs text-amber-950">
                  <Checkbox
                    checked={deliveryReviewed}
                    onChange={(event) =>
                      setDeliveryReviewed(event.target.checked)
                    }
                  />
                  <span>
                    {tr("iReviewedThisExactEventTheComplete")}
                  </span>
                </label>
                <p className="mt-3 break-all font-mono text-[11px] text-amber-900">
                  {tr("reconciliationUUID")} {deliveryReconciliationId}
                </p>
                <Button
                  type="button"
                  className="mt-3"
                  disabled={
                    !canReconcileDelivery ||
                    deliveryDetail.data.candidateAttemptsTruncated
                  }
                  onClick={() => {
                    if (
                      !deliveryReason ||
                      !deliveryReconciliationId ||
                      !deliverySelection
                    ) {
                      return;
                    }
                    if (
                      !window.confirm(
                        tr("applyToExactDeliveryEventThisAppends", { value: String(label(deliveryReason)), eventId: String(deliverySelection.eventId) }),
                      )
                    ) {
                      return;
                    }
                    setActionError(null);
                    setActionMessage(null);
                    reconcileDelivery.mutate({
                      deliveryEventId: deliverySelection.eventId,
                      reconciliationId: deliveryReconciliationId,
                      reviewedHistoryId: quarantineReason
                        ? (deliverySelection.pendingHistoryId ?? undefined)
                        : undefined,
                      classification:
                        deliveryReason === "provider_portal_status_review"
                          ? deliveryClassification || undefined
                          : undefined,
                      reasonCode: deliveryReason,
                    });
                  }}
                >
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  {tr("recordReviewedDeliveryAction")}
                </Button>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("loadingExactDeliveryHistory")}
            </p>
          )}
        </div>
      ) : null}

      {attemptQueue.data?.items.length === QUEUE_LIMIT ||
      deliveryQueue.data?.items.length === QUEUE_LIMIT ? (
        <div className="mt-4 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{tr("aQueueReachedItsDisplayBoundResolve")}
        </div>
      ) : null}
    </section>
  );
}
