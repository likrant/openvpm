"use client";

import { useTranslations } from "next-intl";
import {
  activationProgress,
  CLINIC_FUNNEL_DEFINITIONS,
  formatFunnelRate as formatPct,
  signupPaths,
} from "@/lib/admin/funnel-summary";
import { useState } from "react";
import {
  ShieldAlert,
  Building2,
  DollarSign,
  Clock,
  CheckCircle,
  AlertTriangle,
  TrendingUp,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { EmptyState } from "@/components/common/empty-state";
import { PageLoading } from "@/components/common/loading";
import { SmsRecoveryConsole } from "@/components/admin/sms-recovery-console";
import { ClinicPilotConsole } from "@/components/admin/clinic-pilot-console";
import { PlatformActivityPanel } from "@/components/admin/platform-activity-panel";
import { CommunityCheckinsPanel } from "@/components/admin/community-checkins-panel";
import { SelfHostedInstancesPanel } from "@/components/admin/self-hosted-instances-panel";
import { UsageBillingPanel } from "@/components/admin/usage-billing-panel";
import { BUILD_SCENE_LABELS } from "@/lib/build/catalog";
import { DEMO_DISCLOSURE_FOLLOWUP_V2 } from "@/lib/growth/demo-disclosure";

const EMPTY_UUID = "00000000-0000-4000-8000-000000000000";
const MESSAGING_HISTORY_LIMIT = 50;

const TELNYX_ACCESS_MESSAGES = {
  connected: "Connected. This key can read the Telnyx phone number inventory.",
  missing_key: "Set TELNYX_API_KEY on this deployment, then check again.",
  invalid_key: "Telnyx rejected this API key. Check that it is active.",
  permission_denied:
    "Telnyx denied access to the phone number inventory. Check the key’s permissions.",
  rate_limited: "Telnyx rate-limited the request. Try again later.",
  provider_error: "Telnyx returned an unexpected response. Try again later.",
  unreachable: "The connection to Telnyx failed or timed out. Try again.",
};

function formatUsd(n: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function formatDate(d: Date | string | null, timeZone?: string | null) {
  if (!d) return "—";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  const options: Intl.DateTimeFormatOptions = {
    timeZone: timeZone?.trim() || "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  };
  try {
    return date.toLocaleDateString("en-US", options);
  } catch {
    return date.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
  }
}

function formatAgeMinutes(minutes: number | null) {
  if (minutes === null) return "Current state";
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (24 * 60))}d`;
}

function formatDateTime(value: Date | string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

const statusStyles: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  trialing: "bg-blue-100 text-blue-700",
  past_due: "bg-red-100 text-red-700",
  canceled: "bg-gray-100 text-gray-500",
  none: "bg-gray-100 text-gray-500",
};

const recoveryTrialStyles: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  ending_soon: "bg-amber-100 text-amber-800",
  expired: "bg-red-100 text-red-700",
  no_trial: "bg-gray-100 text-gray-600",
};

const leadTierStyles: Record<string, string> = {
  hot: "bg-red-100 text-red-700",
  warm: "bg-amber-100 text-amber-800",
  nurture: "bg-gray-100 text-gray-600",
  self_host: "bg-indigo-100 text-indigo-700",
  customer: "bg-green-100 text-green-700",
};

function recoveryLabel(value: string) {
  return value.replaceAll("_", " ");
}

export default function AdminPage() {
  const tr = useTranslations("admin");
  const utils = trpc.useUtils();
  const [messagingHistorySelection, setMessagingHistorySelection] = useState<{
    practiceId: string;
    practiceName: string;
  } | null>(null);
  const { data, isLoading, error, refetch } = trpc.admin.overview.useQuery(
    undefined,
    {
      retry: false,
    },
  );
  const { data: funnel, error: funnelError } =
    trpc.admin.activationFunnel.useQuery({ days: 30 }, { retry: false });
  const { data: recoveryQueue, error: recoveryError } =
    trpc.admin.activationRecovery.useQuery(undefined, { retry: false });
  const { data: demoLeads, error: demoLeadsError } =
    trpc.admin.demoLeads.useQuery(undefined, { retry: false });
  const { data: nps } = trpc.admin.nps.useQuery(undefined, { retry: false });
  const { data: buildFunnel } = trpc.admin.buildFunnel.useQuery(undefined, {
    retry: false,
  });
  const { data: previewExperiment } = trpc.admin.previewExperiment.useQuery(
    undefined,
    { retry: false },
  );
  const setDemoLeadPaused = trpc.admin.setDemoLeadPaused.useMutation({
    onSuccess: () => utils.admin.demoLeads.invalidate(),
  });
  const { data: journey, error: journeyError } =
    trpc.admin.journeyFunnel.useQuery({ days: 30 }, { retry: false });
  const { data: messagingQueue, error: messagingQueueError } =
    trpc.admin.messagingRegistrationQueue.useQuery(undefined, { retry: false });
  const {
    data: messagingHistory,
    error: messagingHistoryError,
    isFetching: messagingHistoryFetching,
  } = trpc.admin.messagingRegistrationHistory.useQuery(
    {
      practiceId: messagingHistorySelection?.practiceId ?? EMPTY_UUID,
      limit: MESSAGING_HISTORY_LIMIT,
    },
    { enabled: Boolean(messagingHistorySelection), retry: false },
  );
  const { data: smsOperations, error: smsOperationsError } =
    trpc.admin.smsOperationsHealth.useQuery(undefined, { retry: false });
  const { data: smsConfiguration, error: smsConfigurationError } =
    trpc.admin.hostedSmsConfiguration.useQuery(undefined, { retry: false });
  const telnyxAccess = trpc.admin.checkTelnyxAccountAccess.useQuery(undefined, {
    enabled: false,
    retry: false,
    gcTime: 0,
  });
  const telnyxAccessMessage = telnyxAccess.isError
    ? "OpenVPM could not run the connection check. Try again."
    : telnyxAccess.data && TELNYX_ACCESS_MESSAGES[telnyxAccess.data];
  const [extendTrialError, setExtendTrialError] = useState<string | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [messagingError, setMessagingError] = useState<string | null>(null);
  const extendTrial = trpc.admin.extendTrial.useMutation({
    onSuccess: () => {
      setExtendTrialError(null);
      utils.admin.overview.invalidate();
    },
    onError: (err) => setExtendTrialError(err.message),
  });
  const setAnalyticsExcluded = trpc.admin.setAnalyticsExcluded.useMutation({
    onSuccess: () => {
      setAnalyticsError(null);
      utils.admin.overview.invalidate();
      utils.admin.activationFunnel.invalidate();
      utils.admin.activationRecovery.invalidate();
    },
    onError: (err) => setAnalyticsError(err.message),
  });
  const refreshMessagingQueue = () =>
    utils.admin.messagingRegistrationQueue.invalidate();
  const submitMessagingBrand = trpc.admin.submitMessagingBrand.useMutation({
    onSuccess: () => {
      setMessagingError(null);
      refreshMessagingQueue();
    },
    onError: (err) => setMessagingError(err.message),
  });
  const submitMessagingCampaign =
    trpc.admin.submitMessagingCampaign.useMutation({
      onSuccess: () => {
        setMessagingError(null);
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });
  const assignMessagingNumbers = trpc.admin.assignMessagingNumbers.useMutation({
    onSuccess: () => {
      setMessagingError(null);
      refreshMessagingQueue();
    },
    onError: (err) => setMessagingError(err.message),
  });
  const inspectMessagingProfile =
    trpc.admin.inspectMessagingProfile.useMutation({
      onSuccess: (result) => {
        setMessagingError(
          result.blockers.length > 0
            ? tr("providerProfileIsNotReady", { value: String(result.blockers.join("; ")) })
            : null,
        );
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });
  const setMessagingProfileEnabled =
    trpc.admin.setMessagingProfileEnabled.useMutation({
      onSuccess: () => {
        setMessagingError(null);
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });
  const attachMessagingProviderIds =
    trpc.admin.attachMessagingProviderIds.useMutation({
      onSuccess: () => {
        setMessagingError(null);
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });
  const clearStaleMessagingSubmissionLock =
    trpc.admin.clearStaleMessagingSubmissionLock.useMutation({
      onSuccess: () => {
        setMessagingError(null);
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });
  const reconcileMessagingRegistration =
    trpc.admin.reconcileMessagingRegistration.useMutation({
      onSuccess: () => {
        setMessagingError(null);
        refreshMessagingQueue();
      },
      onError: (err) => setMessagingError(err.message),
    });

  if (error?.data?.code === "FORBIDDEN") {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <ShieldAlert className="h-12 w-12 text-muted-foreground mb-4" />
        <h2 className="font-heading text-xl font-semibold">{tr("accessDenied")}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {tr("thisAreaIsForOpenVPMPlatformOperators")}
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title={tr("unableToLoadPlatformAdmin")}
        description={error.message}
        action={{ label: tr("retry"), onClick: () => refetch() }}
        className="border-destructive/30 bg-destructive/5"
      />
    );
  }

  if (isLoading) return <PageLoading className="py-24" />;

  if (!data) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title={tr("unableToLoadPlatformAdmin")}
        description={tr("theAdminOverviewFinishedWithoutReturningData")}
        action={{ label: tr("retry"), onClick: () => refetch() }}
        className="border-destructive/30 bg-destructive/5"
      />
    );
  }

  const kpis = [
    {
      label: tr("practices"),
      value: String(data.totals.practices),
      icon: Building2,
    },
    {
      label: tr("estMRR"),
      value: formatUsd(data.totals.estimatedMrr),
      icon: DollarSign,
    },
    {
      label: tr("activeTrials"),
      value: String(data.totals.activeTrials),
      icon: Clock,
    },
    { label: tr("active"), value: String(data.totals.active), icon: CheckCircle },
    {
      label: tr("pastDue"),
      value: String(data.totals.pastDue),
      icon: AlertTriangle,
    },
  ];

  return (
    <div>
      <div>
        <h2 className="font-heading text-xl font-semibold">{tr("platformAdmin")}</h2>
        <p className="text-sm text-muted-foreground">
          {tr("crossTenantOperationsOverview")}
        </p>
      </div>

      {/* KPIs */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div
              key={k.label}
              className="rounded-lg border border-border bg-card p-5"
            >
              <div className="flex items-center gap-2 text-muted-foreground">
                <Icon className="h-4 w-4" />
                <span className="text-sm">{k.label}</span>
              </div>
              <p className="mt-2 font-heading text-2xl font-bold">{k.value}</p>
            </div>
          );
        })}
      </div>

      <PlatformActivityPanel />
      <SelfHostedInstancesPanel />
      <CommunityCheckinsPanel />
      <UsageBillingPanel />

      <ClinicPilotConsole practices={data.practices} />

      {/* SMS operations health */}
      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <MessageSquare className="h-4 w-4" />
              <span className="text-sm">{tr("sMSOperationsHealth")}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {tr("readOnlyCarrierProviderProfileProviderEvent")}
            </p>
          </div>
          {smsOperations ? (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${
                smsOperations.status === "critical"
                  ? "bg-red-100 text-red-800"
                  : smsOperations.status === "attention"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-green-100 text-green-800"
              }`}
            >
              {smsOperations.status}
            </span>
          ) : null}
        </div>
        {smsConfiguration ? (
          <div className="mt-4 rounded-md border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{tr("hostedSMSConfiguration")}</p>
              <span className="text-xs text-muted-foreground">
                {smsConfiguration.rolloutIntended
                  ? smsConfiguration.providerIsTelnyx &&
                    smsConfiguration.apiKeyShapeValid &&
                    smsConfiguration.webhookPublicKeyShapeValid &&
                    smsConfiguration.registrationEncryptionKeyShapeValid &&
                    smsConfiguration.provisioningScopeExact &&
                    smsConfiguration.sendingScopeExact &&
                    smsConfiguration.staffPilotHandsetsConfigured !== false &&
                    smsConfiguration.inboundEnabled
                    ? tr("rolloutConfigured")
                    : tr("needsAttention")
                  : tr("safelyDeferred")}
              </span>
            </div>
            <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Telnyx provider", smsConfiguration.providerIsTelnyx],
                ["API key shape", smsConfiguration.apiKeyShapeValid],
                [
                  "Webhook key shape",
                  smsConfiguration.webhookPublicKeyShapeValid,
                ],
                [
                  "Registration key shape",
                  smsConfiguration.registrationEncryptionKeyShapeValid,
                ],
                [
                  "Provisioning scope exact",
                  smsConfiguration.provisioningScopeExact,
                ],
                ["Sending scope exact", smsConfiguration.sendingScopeExact],
                ["Inbound gate enabled", smsConfiguration.inboundEnabled],
                ...(smsConfiguration.staffPilotHandsetsConfigured === null
                  ? []
                  : [
                      [
                        "Staff pilot handset roster",
                        smsConfiguration.staffPilotHandsetsConfigured,
                      ],
                    ]),
              ].map(([label, valid]) => (
                <div
                  key={String(label)}
                  className="flex items-center justify-between rounded border border-border bg-background px-2 py-1.5"
                >
                  <span>{label}</span>
                  <span
                    className={
                      valid
                        ? "font-medium text-green-700"
                        : "font-medium text-red-700"
                    }
                  >
                    {valid ? tr("valid") : tr("fix")}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {tr("provisioning")} {smsConfiguration.provisioningEnabled ? tr("on") : tr("off")}
              {" · "}{tr("sending")} {smsConfiguration.sendingEnabled ? tr("on") : tr("off")}
              {" · "}{tr("scopes")} {smsConfiguration.provisioningPracticeScopeCount}/
              {smsConfiguration.sendingPracticeScopeCount}/
              {smsConfiguration.sendingLocationScopeCount} {tr("provisioningSendingPracticeSendingLocationNoSecret")}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                disabled={telnyxAccess.isFetching}
                onClick={() => void telnyxAccess.refetch()}
              >
                {telnyxAccess.isFetching
                  ? tr("checkingTelnyx")
                  : tr("checkTelnyxConnection")}
              </button>
              <span role="status" className="text-xs text-muted-foreground">
                {telnyxAccess.isFetching ? "" : telnyxAccessMessage}
              </span>
            </div>
          </div>
        ) : smsConfigurationError ? (
          <p className="mt-3 text-sm text-red-700">
            {tr("couldNotLoadHostedSMSConfigurationDiagnostics")}
          </p>
        ) : null}
        {smsOperations ? (
          <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                ["Critical", smsOperations.counts.critical, "text-red-700"],
                ["Attention", smsOperations.counts.attention, "text-amber-700"],
                [
                  "Send exceptions",
                  smsOperations.counts.sendAttempts,
                  "text-foreground",
                ],
                [
                  "Delivery exceptions",
                  smsOperations.counts.deliveryEvents +
                    smsOperations.counts.staleWithoutFinal,
                  "text-foreground",
                ],
                [
                  "Provider events",
                  smsOperations.counts.providerEvents,
                  smsOperations.counts.providerEventsQuarantined > 0 ||
                  smsOperations.counts.providerEventConflicts > 0
                    ? "text-red-700"
                    : "text-foreground",
                ],
              ].map(([label, value, tone]) => (
                <div
                  key={String(label)}
                  className="rounded-md border border-border p-3"
                >
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p
                    className={`mt-1 text-xl font-semibold tabular-nums ${tone}`}
                  >
                    {value}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {tr("carrier")} {smsOperations.counts.carrier} {tr("profile")}{" "}
              {smsOperations.counts.profile} {tr("providerAuditFailures")}{" "}
              {smsOperations.counts.providerAuditFailures} {tr("generated")}{" "}
              {new Date(smsOperations.generatedAt).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr("providerEvents")} {smsOperations.counts.providerEventsPending}{" "}
              {tr("pending")} {smsOperations.counts.providerEventsRetry} {tr("retry2")}{" "}
              {smsOperations.counts.providerEventsBlockedRecovery}{" "}
              {tr("recoveryBlocked")}{" "}
              {smsOperations.counts.providerEventsQuarantined} {tr("quarantined")}{" "}
              {smsOperations.counts.providerEventConflicts} {tr("identityConflicts")}{" "}
              {smsOperations.counts.providerEventsStale} {tr("stale")}
            </p>
            {smsOperations.items.length > 0 ? (
              <div className="mt-4 overflow-x-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{tr("priority")}</th>
                      <th className="px-3 py-2 font-medium">
                        {tr("clinicLocation")}
                      </th>
                      <th className="px-3 py-2 font-medium">{tr("category")}</th>
                      <th className="px-3 py-2 font-medium">{tr("age")}</th>
                      <th className="px-3 py-2 font-medium">{tr("reason")}</th>
                      <th className="px-3 py-2 font-medium">{tr("nextAction")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {smsOperations.items.map((item, index) => (
                      <tr
                        key={`${item.severity}-${item.category}-${item.practiceName}-${item.locationName ?? "practice"}-${index}`}
                        className="align-top"
                      >
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold uppercase ${
                              item.severity === "p0"
                                ? "bg-red-100 text-red-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {item.severity}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium">{item.practiceName}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.locationName ?? tr("practiceWide")}
                          </p>
                        </td>
                        <td className="px-3 py-2 capitalize text-muted-foreground">
                          {item.category.replaceAll("_", " ")}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {formatAgeMinutes(item.ageMinutes)}
                        </td>
                        <td className="px-3 py-2">{item.reason}</td>
                        <td className="px-3 py-2 font-medium">
                          {item.nextAction}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-4 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
                {tr("noSMSOperationalExceptionsNeedAttention")}
              </div>
            )}
            {smsOperations.truncated ? (
              <p className="mt-2 text-xs font-medium text-amber-700">
                {tr("resultsAreBoundedResolveTheOldestItems")}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {smsOperationsError
              ? tr("couldNotLoadSMSOperationsHealth")
              : tr("loadingSMSOperationsHealth")}
          </p>
        )}
      </div>

      <SmsRecoveryConsole />

      {/* Activation recovery queue */}
      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <TrendingUp className="h-4 w-4" />
          <span className="text-sm">{tr("clinicActivationRecovery")}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {tr("rankedByTheNextOperatorActionThen")}
        </p>
        {recoveryQueue ? (
          <div className="mt-4 overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{tr("rank")}</th>
                  <th className="px-3 py-2 font-medium">{tr("clinicContact")}</th>
                  <th className="px-3 py-2 font-medium">{tr("lead")}</th>
                  <th className="px-3 py-2 font-medium">{tr("trial")}</th>
                  <th className="px-3 py-2 font-medium">{tr("setup")}</th>
                  <th className="px-3 py-2 font-medium">{tr("realActivity")}</th>
                  <th className="px-3 py-2 font-medium">{tr("stage")}</th>
                  <th className="px-3 py-2 font-medium">{tr("nextAction")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recoveryQueue.map((clinic) => (
                  <tr
                    key={clinic.practiceId}
                    className="align-top hover:bg-muted/20"
                  >
                    <td className="px-3 py-2 font-medium tabular-nums">
                      {clinic.queueRank}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium">{clinic.practiceName}</p>
                      {clinic.verifiedAdminEmail &&
                      clinic.verifiedAdminEmailAt ? (
                        <a
                          href={`mailto:${clinic.verifiedAdminEmail}`}
                          className="mt-0.5 block text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                        >
                          {clinic.verifiedAdminName
                            ? `${clinic.verifiedAdminName} · `
                            : ""}
                          {clinic.verifiedAdminEmail}
                        </a>
                      ) : (
                        <p className="mt-0.5 text-xs font-medium text-amber-700">
                          {tr("noVerifiedAdminContact")}
                        </p>
                      )}
                    </td>
                    <td
                      className="px-3 py-2"
                      title={clinic.lead.reasons.join("\n")}
                    >
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                          leadTierStyles[clinic.lead.tier] ??
                          leadTierStyles.nurture
                        }`}
                      >
                        {recoveryLabel(clinic.lead.tier)}
                      </span>
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {clinic.lead.total} {tr("fit")} {clinic.lead.fit} {tr("intent")}{" "}
                        {clinic.lead.intent}
                      </p>
                      {clinic.lead.reasons[0] ? (
                        <p className="mt-0.5 max-w-[14rem] text-xs text-muted-foreground">
                          {clinic.lead.reasons[0]}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                          recoveryTrialStyles[clinic.trialState] ??
                          recoveryTrialStyles.no_trial
                        }`}
                      >
                        {recoveryLabel(clinic.trialState)}
                      </span>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {clinic.trialEndsAt
                          ? tr("ends", { value: String(formatDate(clinic.trialEndsAt, clinic.timezone)) })
                          : tr("noTrialEnd")}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      <p>{clinic.setupStage}</p>
                      {clinic.previewArm ? (
                        <p className="mt-0.5 text-xs">
                          {clinic.previewArm === "preview"
                            ? tr("signupPreviewBeforeCard")
                            : tr("signupCardFirst")}
                        </p>
                      ) : null}
                      {clinic.setupHelpRequestedAt ? (
                        <p className="mt-0.5 text-xs font-medium text-emerald-700">
                          {tr("helpRequested")}{" "}
                          {formatDate(
                            clinic.setupHelpRequestedAt,
                            clinic.timezone,
                          )}
                        </p>
                      ) : null}
                      {clinic.stopReason ? (
                        <p className="mt-0.5 max-w-[16rem] text-xs font-medium text-emerald-700">
                          {tr("stopped")} {recoveryLabel(clinic.stopReason)}
                          {clinic.stopReasonNote
                            ? ` — “${clinic.stopReasonNote}”`
                            : ""}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <p className="tabular-nums">
                        {clinic.realClientCount} {tr("clients")}{" "}
                        {clinic.realAppointmentCount} {tr("visits")}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {tr("last")}{" "}
                        {formatDate(
                          clinic.lastMeaningfulActivityAt,
                          clinic.timezone,
                        )}{" "}
                        {tr("stalled")} {clinic.stallAgeDays}d
                      </p>
                    </td>
                    <td className="px-3 py-2 capitalize text-muted-foreground">
                      {recoveryLabel(clinic.authoritativeStage)}
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium">{clinic.nextAction}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {tr("priority")} {clinic.nextActionPriority}
                      </p>
                    </td>
                  </tr>
                ))}
                {recoveryQueue.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      {tr("noClinicWorkspacesNeedActivationRecovery")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {recoveryError
              ? tr("couldNotLoadActivationRecovery")
              : tr("loadingActivationRecovery")}
          </p>
        )}
      </div>

      {/* Build your clinic: where visitors leave */}
      {buildFunnel && buildFunnel.scenes[0]!.reached > 0 ? (
        <div className="mt-6 rounded-lg border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-muted-foreground">
            <TrendingUp className="h-4 w-4" />
            <span className="text-sm">{tr("buildYourClinic")}</span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            All visitors active in the last 30 days, including returning visitors.
            Times show the median before continuing.
          </p>
          <div className="mt-4 space-y-1.5">
            {buildFunnel.scenes.map((step) => {
              const first = buildFunnel.scenes[0]!.reached || 1;
              const share = Math.round((step.reached / first) * 100);
              return (
                <div
                  key={step.scene}
                  className="grid grid-cols-[110px_1fr_110px] items-center gap-3 text-sm"
                >
                  <span className="text-muted-foreground">
                    {BUILD_SCENE_LABELS[step.scene]}
                  </span>
                  <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${share}%` }}
                    />
                  </div>
                  <span className="tabular-nums">
                    {step.reached}{" "}
                    <span className="text-xs text-muted-foreground">
                      {share}%
                      {step.medianSeconds != null
                        ? tr("s", { medianSeconds: String(step.medianSeconds) })
                        : ""}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-sm tabular-nums">
            {buildFunnel.submitted} submitted the account form ·{" "}
            {buildFunnel.addedCard} added a card
          </p>
        </div>
      ) : null}

      {/* Net Promoter Score */}
      {nps && nps.responses > 0 ? (
        <div className="mt-6 rounded-lg border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-muted-foreground">
            <TrendingUp className="h-4 w-4" />
            <span className="text-sm">{tr("netPromoterScore")}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="font-heading text-3xl font-semibold tabular-nums">
              {nps.score}
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {tr("npsSummary", {
                clinics: nps.responses,
                promoters: nps.promoters,
                passives: nps.passives,
                detractors: nps.detractors,
              })}
            </p>
          </div>
          <ul className="mt-4 divide-y divide-border rounded-md border border-border text-sm">
            {nps.recent.map((response) => (
              <li key={response.practiceId} className="flex gap-3 px-3 py-2">
                <span
                  className={`w-7 shrink-0 text-center font-semibold tabular-nums ${
                    response.category === "promoter"
                      ? "text-emerald-700"
                      : response.category === "detractor"
                        ? "text-destructive"
                        : "text-muted-foreground"
                  }`}
                >
                  {response.score}
                </span>
                <div className="min-w-0">
                  <p className="font-medium">
                    {response.practiceName}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {formatDate(response.answeredAt)}
                    </span>
                  </p>
                  {response.comment ? (
                    <p className="mt-0.5 text-muted-foreground">
                      “{response.comment}”
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Preview before card experiment */}
      {previewExperiment?.some((arm) => arm.registered > 0) ? (
        <div className="mt-6 rounded-lg border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-muted-foreground">
            <TrendingUp className="h-4 w-4" />
            <span className="text-sm">{tr("previewBeforeCard")}</span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("cardRequiredSignupsSplitBetweenExploringA")}
          </p>
          <div className="mt-4 overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{tr("signup")}</th>
                  <th className="px-3 py-2 font-medium">{tr("registered")}</th>
                  <th className="px-3 py-2 font-medium">{tr("finishedSetup")}</th>
                  <th className="px-3 py-2 font-medium">{tr("addedCard")}</th>
                  <th className="px-3 py-2 font-medium">{tr("paying")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {previewExperiment.map((arm) => (
                  <tr key={arm.arm}>
                    <td className="px-3 py-2 font-medium">
                      {arm.arm === "preview" ? tr("previewFirst") : tr("cardFirst")}
                    </td>
                    <td className="px-3 py-2">{arm.registered}</td>
                    {[arm.finishedSetup, arm.addedCard, arm.paying].map(
                      (count, i) => (
                        <td key={i} className="px-3 py-2">
                          {count}
                          <span className="ml-1 text-xs text-muted-foreground">
                            {arm.registered
                              ? `${Math.round((count / arm.registered) * 100)}%`
                              : ""}
                          </span>
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Demo leads */}
      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <TrendingUp className="h-4 w-4" />
          <span className="text-sm">{tr("demoLeads")}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Historical demo contacts, most recent first. New demo visits are anonymous.
          Follow-up stops when they create an account or when you pause them
          here to reply personally.
        </p>
        {demoLeads ? (
          <div className="mt-4 overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{tr("email")}</th>
                  <th className="px-3 py-2 font-medium">{tr("seen")}</th>
                  <th className="px-3 py-2 font-medium">{tr("explored")}</th>
                  <th className="px-3 py-2 font-medium">{tr("followUp")}</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {demoLeads.map((lead) => (
                  <tr key={lead.leadId} className="align-top hover:bg-muted/20">
                    <td className="px-3 py-2">
                      <a
                        href={`mailto:${lead.email}`}
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {lead.email}
                      </a>
                      {lead.registered ? (
                        <p className="mt-0.5 text-xs font-medium text-emerald-700">
                          {tr("createdAnAccount")}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <p>{tr("first")} {formatDate(lead.firstSeenAt)}</p>
                      <p>
                        {tr("leadVisits", { date: formatDate(lead.lastSeenAt), count: lead.seenCount })}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <p className="tabular-nums">
                        {tr("toolCount", { count: lead.toolCount })}
                      </p>
                      {lead.firstTool ? (
                        <p>{tr("first2")} {recoveryLabel(lead.firstTool)}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <p className="tabular-nums">
                        {lead.emailsSent} {tr("sent")}
                        {lead.lastEmailAt
                          ? tr("last2", { value: String(formatDate(lead.lastEmailAt)) })
                          : ""}
                      </p>
                      <p>
                        {lead.disclosureVersion === DEMO_DISCLOSURE_FOLLOWUP_V2
                          ? tr("gettingStartedSeries")
                          : tr("oneFeedbackEmail")}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {lead.registered ? null : (
                        <button
                          type="button"
                          disabled={setDemoLeadPaused.isPending}
                          onClick={() =>
                            setDemoLeadPaused.mutate({
                              leadId: lead.leadId,
                              paused: !lead.pausedAt,
                            })
                          }
                          className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-muted/40 disabled:opacity-50"
                        >
                          {lead.pausedAt ? tr("resume") : tr("pause")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {demoLeads.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      {tr("noDemoLeadsYet")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {demoLeadsError
              ? tr("couldNotLoadDemoLeads")
              : tr("loadingDemoLeads")}
          </p>
        )}
      </div>

      {/* Messaging carrier operations */}
      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <MessageSquare className="h-4 w-4" />
          <span className="text-sm">{tr("messagingCarrierRegistrations")}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {tr("brandAndCampaignSubmissionsIncurTelnyxCharges")}
        </p>
        {messagingError ? (
          <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {messagingError}
          </div>
        ) : null}
        {messagingQueue ? (
          <div className="mt-4 overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">{tr("clinic2")}</th>
                  <th className="px-3 py-2 font-medium">{tr("status")}</th>
                  <th className="px-3 py-2 font-medium">{tr("brand")}</th>
                  <th className="px-3 py-2 font-medium">{tr("campaign")}</th>
                  <th className="px-3 py-2 font-medium">{tr("numbers")}</th>
                  <th className="px-3 py-2 font-medium">{tr("operatorAction")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {messagingQueue.map((registration) => {
                  const busy = Boolean(registration.submissionLockAt);
                  const lockIsStale =
                    registration.submissionLockAt != null &&
                    Date.now() -
                      new Date(registration.submissionLockAt).getTime() >=
                      15 * 60 * 1000;
                  const anyMutationPending =
                    submitMessagingBrand.isPending ||
                    submitMessagingCampaign.isPending ||
                    assignMessagingNumbers.isPending ||
                    inspectMessagingProfile.isPending ||
                    setMessagingProfileEnabled.isPending ||
                    attachMessagingProviderIds.isPending ||
                    clearStaleMessagingSubmissionLock.isPending ||
                    reconcileMessagingRegistration.isPending;
                  return (
                    <tr key={registration.id}>
                      <td className="px-3 py-2">
                        <p className="font-medium">
                          {registration.practiceName}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {registration.programKind === "staff_pilot"
                            ? tr("internalStaffTestAccountsTechnologyAccountNotifications")
                            : tr("veterinaryClinicHealthcareMixedUse")}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {registration.legalName} {tr("eIN")}
                          {registration.taxIdLast4}
                        </p>
                        {registration.lastError ? (
                          <p className="mt-1 max-w-xs text-xs text-destructive">
                            {registration.lastError}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 capitalize">
                        {registration.status.replace("_", " ")}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {registration.providerBrandStatus ?? tr("notSubmitted")}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {registration.providerCampaignStatus ?? tr("notSubmitted")}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {registration.senders.length === 0
                          ? tr("noNumber")
                          : registration.senders
                              .map(
                                (sender) =>
                                  `${
                                    sender.senderLast4
                                      ? `Number ••••${sender.senderLast4}`
                                      : "Number not assigned"
                                  } (${sender.registrationStatus}; ${
                                    sender.providerProfileReady
                                      ? "provider ready"
                                      : "provider not verified"
                                  })${
                                    sender.registrationDetail
                                      ? ` — ${sender.registrationDetail}`
                                      : ""
                                  }`,
                              )
                              .join(", ")}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted"
                            onClick={() =>
                              setMessagingHistorySelection({
                                practiceId: registration.practiceId,
                                practiceName: registration.practiceName,
                              })
                            }
                          >
                            {tr("history")}
                          </button>
                          {!registration.providerBrandId ? (
                            <button
                              type="button"
                              disabled={busy || anyMutationPending}
                              className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    registration.lastError
                                      ? tr("retrySBrandOnlyAfterConfirmingIn", { practiceName: String(registration.practiceName) })
                                      : tr("submitSLegalBrandToTelnyxThis", { practiceName: String(registration.practiceName) }),
                                  )
                                ) {
                                  submitMessagingBrand.mutate({
                                    practiceId: registration.practiceId,
                                    confirmProviderCharges: true,
                                    retryAfterProviderReview: Boolean(
                                      registration.lastError,
                                    ),
                                  });
                                }
                              }}
                            >
                              {registration.lastError
                                ? tr("retryReviewedBrand")
                                : tr("submitBrand")}
                            </button>
                          ) : null}
                          {registration.providerBrandId &&
                          !registration.providerCampaignId ? (
                            <button
                              type="button"
                              disabled={busy || anyMutationPending}
                              className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    registration.lastError
                                      ? tr("retrySCampaignOnlyAfterConfirmingIn", { practiceName: String(registration.practiceName) })
                                      : tr("submitSCampaignToTelnyxThisIncurs", { practiceName: String(registration.practiceName) }),
                                  )
                                ) {
                                  submitMessagingCampaign.mutate({
                                    practiceId: registration.practiceId,
                                    confirmProviderCharges: true,
                                    retryAfterProviderReview: Boolean(
                                      registration.lastError,
                                    ),
                                  });
                                }
                              }}
                            >
                              {registration.lastError
                                ? tr("retryReviewedCampaign")
                                : tr("submitCampaign")}
                            </button>
                          ) : null}
                          {registration.providerCampaignId ? (
                            <button
                              type="button"
                              disabled={busy || anyMutationPending}
                              className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    tr("assignSTextingNumbersToItsApproved", { practiceName: String(registration.practiceName) }),
                                  )
                                ) {
                                  assignMessagingNumbers.mutate({
                                    practiceId: registration.practiceId,
                                    confirmProviderMutation: true,
                                  });
                                }
                              }}
                            >
                              {tr("assignNumbers")}
                            </button>
                          ) : null}
                          {registration.senders.map((sender) =>
                            sender.messagingProfileId ? (
                              <span
                                key={sender.locationId}
                                className="contents"
                              >
                                <button
                                  type="button"
                                  disabled={anyMutationPending}
                                  className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                                  onClick={() =>
                                    inspectMessagingProfile.mutate({
                                      practiceId: registration.practiceId,
                                      locationId: sender.locationId,
                                    })
                                  }
                                >
                                  {tr("inspectProfile")}
                                </button>
                                {!sender.providerProfileReady &&
                                registration.status === "active" &&
                                sender.registrationStatus === "active" ? (
                                  <button
                                    type="button"
                                    disabled={anyMutationPending}
                                    className="rounded border border-green-300 bg-green-50 px-2 py-1 text-xs font-medium text-green-900 hover:bg-green-100 disabled:opacity-50"
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          tr("installSExactClinicBrandedSTARTSTOP", { practiceName: String(registration.practiceName) }),
                                        )
                                      ) {
                                        setMessagingProfileEnabled.mutate({
                                          practiceId: registration.practiceId,
                                          locationId: sender.locationId,
                                          enabled: true,
                                          confirmProviderMutation: true,
                                        });
                                      }
                                    }}
                                  >
                                    {tr("enableProviderProfile")}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={anyMutationPending}
                                  className="rounded border border-destructive/40 px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50"
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        tr("disableSTelnyxProfileAndKeepClinic", { practiceName: String(registration.practiceName) }),
                                      )
                                    ) {
                                      setMessagingProfileEnabled.mutate({
                                        practiceId: registration.practiceId,
                                        locationId: sender.locationId,
                                        enabled: false,
                                        confirmProviderMutation: true,
                                      });
                                    }
                                  }}
                                >
                                  {tr("disableProviderProfile")}
                                </button>
                              </span>
                            ) : null,
                          )}
                          {registration.providerBrandId ? (
                            <button
                              type="button"
                              title={tr("readCurrentCarrierStatus")}
                              disabled={anyMutationPending}
                              className="inline-flex items-center rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
                              onClick={() =>
                                reconcileMessagingRegistration.mutate({
                                  practiceId: registration.practiceId,
                                })
                              }
                            >
                              <RefreshCw className="mr-1 h-3 w-3" /> {tr("refresh")}
                            </button>
                          ) : null}
                          {busy ? (
                            <>
                              <button
                                type="button"
                                disabled={anyMutationPending}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                                onClick={() => {
                                  const brandId = window.prompt(
                                    tr("afterReviewingTheTelnyxPortalEnterThe"),
                                  );
                                  if (!brandId) return;
                                  const campaignId = window.prompt(
                                    tr("optionalEnterTheExistingCampaignIDOr"),
                                  );
                                  attachMessagingProviderIds.mutate({
                                    practiceId: registration.practiceId,
                                    providerBrandId: brandId.trim(),
                                    providerCampaignId:
                                      campaignId?.trim() || undefined,
                                    confirmProviderPortalReviewed: true,
                                  });
                                }}
                              >
                                {tr("recoverProviderIDs")}
                              </button>
                              <button
                                type="button"
                                disabled={!lockIsStale || anyMutationPending}
                                title={
                                  lockIsStale
                                    ? tr("useOnlyAfterConfirmingNoMatchingObject")
                                    : tr("availableAfterThe15MinuteSafetyWindow")
                                }
                                className="rounded border border-destructive/40 px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50"
                                onClick={() => {
                                  const providerObject =
                                    registration.providerBrandId
                                      ? "campaign"
                                      : "brand";
                                  if (
                                    window.confirm(
                                      tr("iReviewedTheTelnyxPortalAndConfirmed", { providerObject: String(providerObject) }),
                                    )
                                  ) {
                                    clearStaleMessagingSubmissionLock.mutate({
                                      practiceId: registration.practiceId,
                                      providerObject,
                                      confirmProviderPortalReviewed: true,
                                      confirmNoProviderObjectExists:
                                        "NO_PROVIDER_OBJECT",
                                    });
                                  }
                                }}
                              >
                                {tr("noObjectClearStaleLock")}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {messagingQueue.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      {tr("noClinicsHaveSubmittedCarrierDetailsYet")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {messagingQueueError
              ? tr("couldNotLoadMessagingRegistrations")
              : tr("loadingMessagingRegistrations")}
          </p>
        )}
      </div>

      {/* Messaging carrier history */}
      {messagingHistorySelection ? (
        <div className="mt-4 rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">{tr("carrierLifecycleHistory")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {messagingHistorySelection.practiceName} {tr("newestFirstAtMost")} {MESSAGING_HISTORY_LIMIT} {tr("redactedOperationalEvents")}
              </p>
            </div>
            <button
              type="button"
              className="rounded border border-border px-2 py-1 text-xs font-medium hover:bg-muted"
              onClick={() => setMessagingHistorySelection(null)}
            >
              {tr("closeHistory")}
            </button>
          </div>
          {messagingHistoryError ? (
            <p className="mt-3 text-sm text-destructive">
              {tr("couldNotLoadCarrierLifecycleHistory")}
            </p>
          ) : messagingHistory ? (
            <>
              <div className="mt-4 overflow-x-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                      <th className="px-3 py-2 font-medium">{tr("recorded")}</th>
                      <th className="px-3 py-2 font-medium">{tr("lifecycleEvent")}</th>
                      <th className="px-3 py-2 font-medium">{tr("status")}</th>
                      <th className="px-3 py-2 font-medium">
                        {tr("operationalEvidence")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {messagingHistory.events.map((event) => (
                      <tr key={event.id} className="align-top">
                        <td className="px-3 py-2">
                          {formatDateTime(event.createdAt)}
                        </td>
                        <td className="px-3 py-2 capitalize">
                          <p>{recoveryLabel(event.eventType)}</p>
                          <p className="mt-1 text-muted-foreground">
                            {recoveryLabel(event.operation)} · {event.provider}
                          </p>
                        </td>
                        <td className="px-3 py-2 capitalize">
                          <p>
                            {recoveryLabel(
                              event.statusBefore ?? "not recorded",
                            )}{" "}
                            →{" "}
                            {recoveryLabel(event.statusAfter ?? "not recorded")}
                          </p>
                          <p className="mt-1 text-muted-foreground">
                            {tr("brand")} {event.providerBrandStatus ?? "—"} {tr("campaign2")}{" "}
                            {event.providerCampaignStatus ?? "—"}
                          </p>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          <p className="break-all">{tr("event")} {event.id}</p>
                          <p className="mt-1 break-all text-muted-foreground">
                            {tr("operation")} {event.operationId}
                          </p>
                          <p className="mt-1 break-all text-muted-foreground">
                            {tr("registration")} {event.registrationId} {tr("location")}{" "}
                            {event.locationId ?? "—"}
                          </p>
                          <p className="mt-1 capitalize text-muted-foreground">
                            {tr("reason2")} {recoveryLabel(event.reasonCode)}
                          </p>
                          <p className="mt-1 text-muted-foreground">
                            {tr("actor")} {event.actorLabel}
                          </p>
                        </td>
                      </tr>
                    ))}
                    {messagingHistory.events.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3 py-6 text-center text-muted-foreground"
                        >
                          {tr("noCarrierLifecycleEvidenceHasBeenRecorded")}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              {messagingHistory.truncated ? (
                <p className="mt-2 text-xs font-medium text-amber-700">
                  {tr("historyIsTruncatedAt")} {MESSAGING_HISTORY_LIMIT} {tr("eventsReviewTheNewestEvidenceBeforeTaking")}
                </p>
              ) : null}
            </>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {messagingHistoryFetching
                ? tr("loadingRedactedCarrierHistory")
                : tr("selectHistoryAgainToLoadCarrierEvidence")}
            </p>
          )}
        </div>
      ) : null}

      {/* Trial funnel */}
      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <TrendingUp className="h-4 w-4" />
          <span className="text-sm">{tr("productionJourneyCohorts30Days")}</span>
        </div>
        {journey ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
              {[
                ["Visit", journey.totals.visitors, null],
                ["Demo", journey.totals.demos, journey.totals.demoRate],
                [
                  "Registered",
                  journey.totals.registrations,
                  journey.totals.registrationRate,
                ],
                [
                  "Activated",
                  journey.totals.activated,
                  journey.totals.activationRate,
                ],
                [
                  "Payment method",
                  journey.totals.paymentMethodCollected,
                  journey.totals.paymentMethodRate,
                ],
                [
                  "First positive payment",
                  journey.totals.firstPositivePayment,
                  journey.totals.positivePaymentRate,
                ],
              ].map(([label, value, rate]) => (
                <div key={String(label)}>
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                    {value}
                    {typeof rate === "number" ? (
                      <span className="ml-2 text-sm font-normal text-muted-foreground">
                        {formatPct(rate)}
                      </span>
                    ) : null}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-2 text-sm text-muted-foreground">
              {signupPaths(journey.totals).map(([label, detail]) => (
                <p key={label}>
                  <strong className="text-foreground">{label}</strong> · {detail}
                </p>
              ))}
              <p className="text-xs">
                Each visitor counts once per step. A visitor can try both paths.
                Search and AI assistant counts require a tagged first visit.
                Registrations use saved clinic records even when tracking is blocked.
              </p>
            </div>
            <div className="mt-5 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2 xl:grid-cols-6">
              <p>{tr("leftBeforeTrying7d")} {journey.totals.leftBeforeTrying}</p>
              <p>{tr("demoWithoutSignup7d")} {journey.totals.demoAbandoned}</p>
              <p>
                {tr("signupStalled7d")} {journey.totals.registrationAbandoned}
              </p>
              <p>
                {tr("activationStalled7d")} {journey.totals.activationAbandoned}
              </p>
              <p>
                {tr("paymentMethodWithoutPositivePaymentAfterTrial")}{" "}
                {journey.totals.paymentAbandoned}
              </p>
              <p>{tr("clientErrors")} {journey.totals.clientErrors}</p>
            </div>

            <div className="mt-5 overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">{tr("cohortWeek")}</th>
                    <th className="px-3 py-2 font-medium">{tr("visit2")}</th>
                    <th className="px-3 py-2 font-medium">{tr("demo")}</th>
                    <th className="px-3 py-2 font-medium">{tr("registered")}</th>
                    <th className="px-3 py-2 font-medium">{tr("activated")}</th>
                    <th className="px-3 py-2 font-medium">{tr("paymentMethod")}</th>
                    <th className="px-3 py-2 font-medium">{tr("positivePayment")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {journey.weeks.map((week) => (
                    <tr key={week.weekStart}>
                      <td className="px-3 py-2 font-medium">
                        {week.weekStart}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {week.visitors}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{week.demos}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {week.registrations}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {week.activated}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {week.paymentMethodCollected}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {week.firstPositivePayment}
                      </td>
                    </tr>
                  ))}
                  {journey.weeks.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-3 py-6 text-center text-muted-foreground"
                      >
                        {tr("noFirstPartyJourneyCohortsRecordedYet")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Anonymous first touch is carried across openvpm.com, demo, and
              signup. Rates are visit-to-step for demo and registration, then
              activation and payment method per registration, and positive payment
              per collected method. Stalls require seven full days. An active trial with
              a collected payment method is not treated as payment-abandoned.
              {journey.totals.historicalUnattributedRegistrations > 0
                ? tr("historicalRegistrationSHaveNoCapturedJourney", { value: String(journey.totals.historicalUnattributedRegistrations) })
                : ""}
              {journey.totals.repairableAttributionGaps > 0
                ? tr("registrationSHaveAJourneyIDBut", { value: String(journey.totals.repairableAttributionGaps) })
                : ""}
            </p>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {journeyError
              ? tr("couldNotLoadJourneyCohorts")
              : tr("loadingJourneyCohorts")}
          </p>
        )}
      </div>

      <div className="mt-6 rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2 text-muted-foreground">
          <TrendingUp className="h-4 w-4" />
          <span className="text-sm">{tr("trialFunnel30Days")}</span>
        </div>
        {funnel ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-8">
              <div>
                <p className="text-sm text-muted-foreground">{tr("signups")}</p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.signups}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">
                  {tr("reachedWorkspace")}
                </p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.reachedWorkspace}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.reachedWorkspaceRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{tr("setupComplete")}</p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.setupCompleted}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.setupCompletionRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{tr("activated")}</p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.activated}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.activationRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">
                  {tr("firstVisitDone")}
                </p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.firstVisitCompleted}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.firstVisitCompletionRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{tr("paymentMethod")}</p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.paymentMethodCollected}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.paymentMethodRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">
                  {tr("firstPositivePayment")}
                </p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.firstPositivePayment}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.positivePaymentRate)}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">
                  {tr("currentlyActive")}
                </p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums">
                  {funnel.totals.currentlyActive}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {formatPct(funnel.totals.currentlyActiveRate)}
                  </span>
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {activationProgress(funnel)}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {tr("previewBeforeCard2")}
              </span>{" "}
              {tr("preview")} {funnel.signupArms.preview.signups} {tr("signupS")}{" "}
              {funnel.signupArms.preview.reachedWorkspace} {tr("reachedWorkspace2")}{" "}
              {funnel.signupArms.preview.activated} {tr("activated2")}
              {formatPct(funnel.signupArms.preview.activationRate)}) →{" "}
              {funnel.signupArms.preview.paymentMethodCollected} {tr("paymentMethodCardFirst")} {funnel.signupArms.control.signups} →{" "}
              {funnel.signupArms.control.reachedWorkspace} →{" "}
              {funnel.signupArms.control.activated} (
              {formatPct(funnel.signupArms.control.activationRate)}) →{" "}
              {funnel.signupArms.control.paymentMethodCollected} {tr("notInTheExperiment")} {funnel.signupArms.unassigned.signups}.
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              {CLINIC_FUNNEL_DEFINITIONS}
            </p>

            <div className="mt-4 rounded-lg border border-primary/15 bg-primary/5 p-4">
              <p className="text-sm font-medium">
                {tr("firstRealVisitBillingSetup")}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {tr("conversionOpportunities")}
                  </p>
                  <p className="mt-1 font-heading text-xl font-bold tabular-nums">
                    {funnel.firstVisitBillingConversion.opportunities}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("within24h")}</p>
                  <p className="mt-1 font-heading text-xl font-bold tabular-nums">
                    {funnel.firstVisitBillingConversion.convertedWithin24Hours}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {formatPct(
                        funnel.firstVisitBillingConversion
                          .conversionWithin24HoursRate,
                      )}
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{tr("within72h")}</p>
                  <p className="mt-1 font-heading text-xl font-bold tabular-nums">
                    {funnel.firstVisitBillingConversion.convertedWithin72Hours}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {formatPct(
                        funnel.firstVisitBillingConversion
                          .conversionWithin72HoursRate,
                      )}
                    </span>
                  </p>
                </div>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("usesOnlyFirstRealVisitsAtLeast")}
                {funnel.firstVisitBillingConversion.alreadyConnectedAtVisit}{tr("andAreNotInTheOpportunityDenominator")}
              </p>
            </div>
            <div className="mt-4 rounded-md border border-amber-300/60 bg-amber-50/50 p-3 text-xs text-muted-foreground dark:bg-amber-950/10">
              <p className="font-medium text-foreground">
                {tr("conversionEvidenceQuality")}
              </p>
              <p className="mt-1">
                {tr("legacyBusinessStageRowsAreExcludedUnknown")}
              </p>
              <p className="mt-2 font-medium text-foreground">
                {tr("jurisdictionCohortsUS")}{" "}
                {funnel.jurisdictionCohorts.confirmedUs.signups}
                {" → "}
                {funnel.jurisdictionCohorts.confirmedUs.activated} {tr("activated2")}
                {formatPct(
                  funnel.jurisdictionCohorts.confirmedUs.activationRate,
                )}
                {tr("nonUS")} {funnel.jurisdictionCohorts.confirmedNonUs.signups}
                {" → "}
                {funnel.jurisdictionCohorts.confirmedNonUs.activated} (
                {formatPct(
                  funnel.jurisdictionCohorts.confirmedNonUs.activationRate,
                )}
                {tr("historicalUnknown")}{" "}
                {funnel.jurisdictionCohorts.unknown.signups}
                {" → "}
                {funnel.jurisdictionCohorts.unknown.activated} (
                {formatPct(funnel.jurisdictionCohorts.unknown.activationRate)})
              </p>
              <p className="mt-2">
                {tr("legacyRows")} {funnel.dataQuality.legacyBusinessStageRows} {tr("unknownPaymentMethod")}{" "}
                {funnel.dataQuality.unknownPaymentMethodPractices} {tr("unknownPositivePayment")}{" "}
                {funnel.dataQuality.unknownPositivePaymentPractices}
                {" · "}{tr("missingRegistrations")}{" "}
                {funnel.dataQuality.missingRegistrationMilestones}
                {" · "}{tr("missingActivations")}{" "}
                {funnel.dataQuality.missingActivationMilestones}
                {" · "}{tr("unprojectedStripeEvidence")}{" "}
                {funnel.dataQuality.unprojectedStripeEvidence}
                {" · "}{tr("unmappedStripeEvidence")}{" "}
                {funnel.dataQuality.unmappedStripeEvidence}
              </p>
            </div>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {funnelError ? tr("couldNotLoadTheFunnel") : tr("loadingFunnel")}
          </p>
        )}
      </div>

      {/* Practices table */}
      {extendTrialError && (
        <div className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {tr("couldNotExtendTheTrial")} {extendTrialError}
        </div>
      )}
      {analyticsError && (
        <div className="mt-6 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {tr("couldNotUpdateFunnelInclusion")} {analyticsError}
        </div>
      )}
      <div className="mt-8 overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{tr("practice")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("plan")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("status")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("source")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("intent2")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("setup")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("metrics")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("trialEnds")}</th>
              <th className="px-4 py-2.5 font-medium text-right">{tr("locations")}</th>
              <th className="px-4 py-2.5 font-medium text-right">{tr("staff")}</th>
              <th className="px-4 py-2.5 font-medium text-right">{tr("baseMRR")}</th>
              <th className="px-4 py-2.5 font-medium text-right">{tr("clients2")}</th>
              <th className="px-4 py-2.5 font-medium text-right">{tr("patients")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("country")}</th>
              <th className="px-4 py-2.5 font-medium">{tr("joined")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.practices.map((p) => (
              <tr key={p.id} className="hover:bg-muted/20">
                <td className="px-4 py-2.5">
                  <p className="font-medium">{p.name}</p>
                  {p.adminEmail ? (
                    <a
                      href={`mailto:${p.adminEmail}`}
                      className="mt-0.5 block text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    >
                      {p.adminName ? `${p.adminName} · ` : ""}
                      {p.adminEmail}
                      {!p.adminEmailVerifiedAt ? tr("unverified") : ""}
                    </a>
                  ) : (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {tr("noActiveAdminContact")}
                    </p>
                  )}
                </td>
                <td className="px-4 py-2.5 capitalize">{p.tier}</td>
                <td className="px-4 py-2.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${
                      statusStyles[p.billingStatus] ||
                      "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {p.billingStatus.replace("_", " ")}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {p.acquisitionSource}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {p.onboardingIntent}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  <p>{p.setupStage}</p>
                  {p.setupHelpRequestedAt ? (
                    <p className="mt-0.5 text-xs font-medium text-emerald-700">
                      {tr("helpRequested")}{" "}
                      {formatDate(p.setupHelpRequestedAt, p.timezone)}
                    </p>
                  ) : null}
                </td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    title={
                      p.analyticsExcluded
                        ? tr("includeThisPracticeInConversionReporting")
                        : tr("excludeThisInternalOrTestPracticeFrom")
                    }
                    aria-pressed={p.analyticsExcluded}
                    disabled={setAnalyticsExcluded.isPending}
                    onClick={() =>
                      setAnalyticsExcluded.mutate({
                        practiceId: p.id,
                        excluded: !p.analyticsExcluded,
                      })
                    }
                    className={`rounded border px-1.5 py-0.5 text-xs font-medium disabled:opacity-50 ${
                      p.analyticsExcluded
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : "border-border text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {p.analyticsExcluded ? tr("excluded") : tr("exclude")}
                  </button>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    {formatDate(p.trialEndsAt, p.timezone)}
                    {p.billingStatus === "trialing" && (
                      <button
                        type="button"
                        title={tr("giveThisTrial14MoreDays")}
                        disabled={extendTrial.isPending}
                        onClick={() =>
                          extendTrial.mutate({ practiceId: p.id, days: 14 })
                        }
                        className="rounded border border-border px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        {tr("text14d")}
                      </button>
                    )}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {p.locationCount}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {p.userCount}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {formatUsd(p.estimatedMrr)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {p.clientCount}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {p.patientCount}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {p.country}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {formatDate(p.createdAt, p.timezone)}
                </td>
              </tr>
            ))}
            {data.practices.length === 0 && (
              <tr>
                <td
                  colSpan={15}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {tr("noPracticesYet")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
