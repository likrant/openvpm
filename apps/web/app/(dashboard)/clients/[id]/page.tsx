"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Globe,
  Mail,
  MessageSquare,
  Phone,
  MapPin,
  Copy,
  ExternalLink,
  RefreshCw,
  HeartPulse,
  Loader2,
  PawPrint,
  Plus,
  Smartphone,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PATIENT_SPECIES, PATIENT_SPECIES_EMOJI } from "@/lib/patients/species";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  emitGuideSignal,
  GUIDE_SIGNALS,
} from "@/components/tour/guide-signals";
import { toast } from "sonner";
import { useCurrencyFormatter } from "@/lib/locale/useCurrency";
import {
  formatClinicalDate,
  formatClinicalDateTime,
} from "@/lib/records/clinical-dates";
import { communicationStatusKey } from "@/lib/communications/status";

const speciesEmoji: Record<string, string> = PATIENT_SPECIES_EMOJI;

const communicationChannels = ["phone", "sms", "email", "portal"] as const;
type CommunicationChannel = (typeof communicationChannels)[number];

function canManageClientDetailsRole(role?: string | null): boolean {
  return (
    role === "admin" ||
    role === "veterinarian" ||
    role === "technician" ||
    role === "front_desk"
  );
}

function canManageWellnessMembershipRole(role?: string | null): boolean {
  return role === "admin" || role === "front_desk";
}

function CommunicationChannelIcon({
  channel,
}: {
  channel: CommunicationChannel;
}) {
  const Icon =
    channel === "sms"
      ? Smartphone
      : channel === "email"
        ? Mail
        : channel === "portal"
          ? Globe
          : Phone;
  return <Icon className="h-3.5 w-3.5" />;
}

function ClientDetailLoadingPanel() {
  const tr = useTranslations("clientsId");
  return (
    <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card p-8 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {tr("loadingClient")}
    </div>
  );
}

export default function ClientDetailPage() {
  const tr = useTranslations("clientsId");
  const speciesLabels = useTranslations("species");
  const patientLabels = useTranslations("patients");

  function speciesLabel(value: string) {
    const key = PATIENT_SPECIES.find((species) => species === value);
    return key ? speciesLabels(key) : value;
  }

  function patientStatusLabel(status: string | null | undefined) {
    if (!status || status === "active") return patientLabels("statusActive");
    if (status === "inactive") return patientLabels("statusInactive");
    if (status === "deceased") return patientLabels("statusDeceased");
    return status;
  }
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: session } = useSession();
  const [confirmRotatePortal, setConfirmRotatePortal] = useState(false);
  const [issuedPortalToken, setIssuedPortalToken] = useState<string | null>(
    null,
  );
  const canManageClientDetails = canManageClientDetailsRole(
    session?.user?.role
  );
  const canManageWellnessMemberships = canManageWellnessMembershipRole(
    session?.user?.role
  );

  const { data: client, isLoading, error } = trpc.clients.getById.useQuery(
    { id: params.id },
    { enabled: !!params.id }
  );
  const rotatePortalToken = trpc.clients.rotatePortalAccessToken.useMutation({
    onSuccess: (result) => {
      setIssuedPortalToken(result.accessToken);
      utils.clients.getById.invalidate({ id: params.id });
      setConfirmRotatePortal(false);
      toast.success(tr("oneTimePortalLinkCreated"));
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  if (isLoading) {
    return <ClientDetailLoadingPanel />;
  }

  if (error || !client) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("unableToLoadClient")}
        description={
          error?.message ??
          tr("chooseAClientFromTheClientsList")
        }
        action={{
          label: tr("backToClients"),
          onClick: () => router.push("/clients"),
          icon: ArrowLeft,
        }}
      />
    );
  }

  const address = [client.address, client.city, client.state, client.zip]
    .filter(Boolean)
    .join(", ");
  const portalPath = issuedPortalToken
    ? `/portal/access/${issuedPortalToken}`
    : null;

  const copyPortalLink = async () => {
    if (!portalPath) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${portalPath}`
      );
      toast.success(tr("portalLinkCopied"));
      emitGuideSignal(GUIDE_SIGNALS.portalLinkCopied);
    } catch {
      toast.error(tr("couldNotCopyPortalLink"));
    }
  };

  const handlePortalTokenAction = () => {
    if (!canManageClientDetails) return;
    if (client.portalAccessState !== "not_issued" && !confirmRotatePortal) {
      setConfirmRotatePortal(true);
      return;
    }
    rotatePortalToken.mutate({ id: client.id });
  };

  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => router.push("/clients")}
        className="mb-4"
      >
        <ArrowLeft className="mr-2 h-4 w-4" />
        {tr("backToClients")}
      </Button>

      <div className="rounded-lg border border-border bg-card p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="font-heading text-xl font-semibold">
              {client.firstName} {client.lastName}
            </h2>
            <div className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
              {client.email && (
                <span className="flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  {client.email}
                </span>
              )}
              {client.phone && (
                <span className="flex items-center gap-2">
                  <Phone className="h-4 w-4" />
                  {client.phone}
                </span>
              )}
              {address && (
                <span className="flex items-center gap-2">
                  <MapPin className="h-4 w-4" />
                  {address}
                </span>
              )}
            </div>
          </div>
          {canManageClientDetails && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push(`/clients/${client.id}/edit`)}
            >
              {tr("edit")}
            </Button>
          )}
        </div>
      </div>

      <div
        data-tour="client-portal-link"
        className="mt-6 rounded-lg border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h3 className="font-heading text-lg font-semibold">
              {tr("clientPortal")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("createAPrivateOneTimeLinkSo")}
            </p>
            {!canManageClientDetails ? (
              <p className="mt-3 text-sm text-muted-foreground">
                {tr("portalLinksAreAvailableToStaffWith")}
              </p>
            ) : portalPath ? (
              <div className="mt-3 break-all rounded-md border border-border bg-muted px-3 py-2 text-sm">
                {portalPath}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                {client.portalAccessState === "ready"
                  ? tr("aOneTimeLinkIsActiveBut")
                  : client.portalAccessState === "consumed"
                    ? tr("theClientHasUsedTheirLatestLink")
                    : client.portalAccessState === "expired"
                      ? tr("theLatestOneTimeLinkHasExpired")
                      : tr("noPortalLinkHasBeenIssuedFor")}
              </p>
            )}
            {confirmRotatePortal ? (
              <p className="mt-2 text-xs text-amber-700">
                {tr("resettingAccessInvalidatesThePreviousLinkAnd")}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {canManageClientDetails && portalPath ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={copyPortalLink}
                  className="gap-2"
                >
                  <Copy className="h-4 w-4" />
                  {tr("copy")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  asChild
                  className="gap-2"
                >
                  <a href={portalPath} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-4 w-4" />
                    {tr("open")}
                  </a>
                </Button>
              </>
            ) : null}
            {canManageClientDetails && (
              <Button
                variant={confirmRotatePortal ? "destructive" : "outline"}
                size="sm"
                onClick={handlePortalTokenAction}
                disabled={rotatePortalToken.isPending}
                className="gap-2"
              >
                <RefreshCw className="h-4 w-4" />
                {rotatePortalToken.isPending
                  ? tr("updating")
                  : client.portalAccessState !== "not_issued"
                    ? confirmRotatePortal
                      ? tr("confirmReset")
                      : tr("resetAccess")
                    : tr("createLink")}
              </Button>
            )}
            {canManageClientDetails && confirmRotatePortal ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmRotatePortal(false)}
              >
                {tr("cancel")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <CommunicationLogPanel clientId={client.id} />

      <ClientFormsPanel clientId={client.id} />

      <WellnessEnrollmentPanel
        client={client}
        canManageWellnessMemberships={canManageWellnessMemberships}
      />

      <div className="mt-6">
        <h3 className="font-heading text-lg font-semibold mb-4">
          {tr("patients")}{client.patients.length})
        </h3>
        {client.patients.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {client.patients.map((patient) => (
              <div
                key={patient.id}
                onClick={() => router.push(`/patients/${patient.id}`)}
                className="cursor-pointer rounded-lg border border-border bg-card p-4 hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <span className="text-lg">
                    {speciesEmoji[patient.species ?? "other"] ?? "\uD83D\uDC3E"}
                  </span>
                  <span className="font-medium">{patient.name}</span>
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  {patient.species && speciesLabel(patient.species)}
                  {patient.breed ? ` \u00B7 ${patient.breed}` : ""}
                </div>
                <div className="mt-1">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                      patient.status === "active"
                        ? "bg-emerald-100 text-emerald-700"
                        : patient.status === "deceased"
                          ? "bg-gray-100 text-gray-600"
                          : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {patientStatusLabel(patient.status)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={PawPrint}
            title={tr("noPatientsForThisClientYet")}
            action={
              canManageClientDetails
                ? {
                    label: tr("addPatient"),
                    onClick: () => {
                      const ownerName = `${client.firstName} ${client.lastName}`;
                      router.push(
                        `/patients/new?clientId=${encodeURIComponent(client.id)}&clientName=${encodeURIComponent(ownerName)}`
                      );
                    },
                    icon: Plus,
                  }
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}

/** Forms this client sent (online, on paper, or with a booking request), as filed. */
function ClientFormsPanel({ clientId }: { clientId: string }) {
  const tr = useTranslations("clientsId");
  const { data: submissions } = trpc.forms.clientSubmissions.useQuery({ clientId });
  if (!submissions?.length) return null;
  return (
    <div className="mt-6 rounded-lg border border-border bg-card p-6">
      <h3 className="font-heading text-lg font-semibold">{tr("forms")}</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {tr("ownerReportedAnswersAsSent")}
      </p>
      <ul className="mt-4 divide-y rounded-md border">
        {submissions.map((submission) => (
          <li key={submission.id}>
            <Link
              href={`/forms/submissions/${submission.id}`}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/50"
            >
              <span className="font-medium">{submission.formName}</span>
              <span className="text-muted-foreground">
                {submission.source === "paper"
                  ? tr("paper")
                  : submission.source === "booking"
                    ? tr("withABookingRequest")
                    : ""}
                {new Date(submission.submittedAt).toLocaleDateString()}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CommunicationLogPanel({ clientId }: { clientId: string }) {
  const tr = useTranslations("clientsId");
  const labels = useTranslations("communicationLogLabels");
  const locale = useLocale();
  const {
    data: communicationSettings,
    isLoading: settingsLoading,
    error: settingsError,
  } = trpc.communications.settings.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const {
    data: communications,
    isLoading,
    error,
  } = trpc.communications.getByClient.useQuery(
    { clientId },
    { enabled: !!clientId }
  );
  const communicationLogError = error ?? settingsError;
  const isCommunicationLogLoading = isLoading || settingsLoading;
  const communicationSettingsMissing =
    !settingsLoading && !settingsError && !communicationSettings;
  const communicationsMissing = !isLoading && !error && !communications;
  const communicationLogMissing =
    communicationSettingsMissing || communicationsMissing;
  const verifiedCommunicationSettings =
    communicationLogError || isCommunicationLogLoading || communicationLogMissing
      ? null
      : communicationSettings;

  return (
    <div className="mt-6 rounded-lg border border-border bg-card p-6">
      <div>
        <h3 className="font-heading text-lg font-semibold">
          {tr("communicationLog")}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr("callsTextsEmailsAndPortalRequestsLinked")}
        </p>
      </div>

      {communicationLogError || communicationLogMissing ? (
        <div className="mt-4 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
          {communicationLogError?.message ??
            tr("unableToLoadCommunicationLogPleaseRetry")}
        </div>
      ) : isCommunicationLogLoading ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {tr("loadingCommunicationLog")}
        </div>
      ) : verifiedCommunicationSettings &&
        communications &&
        communications.length > 0 ? (
        <div className="mt-4 divide-y divide-border rounded-lg border border-border">
          {communications.map((message) => {
            const channel =
              message.channel as CommunicationChannel;
            const directionKey = message.direction === "outbound" ? "outbound" : "inbound";
            const statusKey = communicationStatusKey(message);

            return (
              <article key={message.id} className="p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="gap-1.5">
                        <CommunicationChannelIcon channel={channel} />
                        {communicationChannels.includes(channel)
                          ? labels(channel)
                          : message.channel}
                      </Badge>
                      <span className="text-xs font-medium uppercase text-muted-foreground">
                        {labels(directionKey)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {statusKey ? labels(statusKey) : message.status?.trim() ?? ""}
                      </span>
                    </div>
                    {message.subject ? (
                      <p className="text-sm font-medium">{message.subject}</p>
                    ) : null}
                    <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                      {message.content?.trim() || tr("noContent")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    {formatClinicalDateTime(
                      message.createdAt,
                      verifiedCommunicationSettings.timezone,
                      "--",
                      locale
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          className="mt-4"
          icon={MessageSquare}
          title={tr("noCommunicationLogYet")}
          description={tr("messagesCallsAndPortalRequestsLinkedTo")}
        />
      )}
    </div>
  );
}

function WellnessEnrollmentPanel({
  client,
  canManageWellnessMemberships,
}: {
  client: {
    id: string;
    patients: Array<{
      id: string;
      name: string;
      species: string | null;
      status: string | null;
    }>;
  };
  canManageWellnessMemberships: boolean;
}) {
  const tr = useTranslations("clientsId");
  const formatCurrency = useCurrencyFormatter();
  const utils = trpc.useUtils();
  const { data: plans, isLoading, error } = trpc.wellness.listPlans.useQuery();
  const enrollmentsQuery = trpc.wellness.listEnrollments.useQuery({
    clientId: client.id,
    status: "active",
  });
  const plansMissing = !isLoading && !error && !plans;
  const enrollmentsMissing =
    !enrollmentsQuery.isLoading &&
    !enrollmentsQuery.error &&
    !enrollmentsQuery.data;
  const verifiedWellnessPlans =
    error || plansMissing || !plans ? null : plans;
  const verifiedEnrollments =
    enrollmentsQuery.error ||
    enrollmentsQuery.isLoading ||
    enrollmentsMissing ||
    !enrollmentsQuery.data
      ? null
      : enrollmentsQuery.data;
  const enrollmentsReady = verifiedEnrollments !== null;
  const activePlans = verifiedWellnessPlans
    ? verifiedWellnessPlans.filter((plan) => plan.active)
    : [];
  const activeEnrollments = verifiedEnrollments ?? [];
  const activePatients = client.patients.filter(
    (patient) => (patient.status ?? "active") === "active"
  );
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedPatientId, setSelectedPatientId] = useState(
    activePatients[0]?.id ?? ""
  );
  const enroll = trpc.wellness.enroll.useMutation({
    onSuccess: () => {
      toast.success(tr("wellnessEnrollmentCreated"));
      utils.wellness.listEnrollments.invalidate({
        clientId: client.id,
        status: "active",
      });
      utils.wellness.listDue.invalidate();
      setSelectedPlanId("");
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });
  const cancelEnrollment = trpc.wellness.cancel.useMutation({
    onSuccess: () => {
      toast.success(tr("wellnessEnrollmentCancelled"));
      utils.wellness.listEnrollments.invalidate({
        clientId: client.id,
        status: "active",
      });
      utils.wellness.listDue.invalidate();
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  const handleCancelEnrollment = (enrollmentId: string) => {
    if (!window.confirm(tr("cancelThisWellnessEnrollment"))) return;
    cancelEnrollment.mutate({ enrollmentId });
  };
  const canCreateEnrollment =
    canManageWellnessMemberships &&
    Boolean(selectedPlanId) &&
    !enroll.isPending &&
    enrollmentsReady;

  return (
    <div className="mt-6 rounded-lg border border-border bg-card p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <HeartPulse className="mt-0.5 h-5 w-5 text-primary" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-heading text-lg font-semibold">
                {tr("wellnessMembership")}
              </h3>
              <Badge variant="secondary">{tr("invoiceSchedule")}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {isLoading
                ? tr("loadingPlans")
                : error
                ? error.message
                : plansMissing
                ? tr("unableToLoadWellnessPlansPleaseRetry")
                : activePlans.length === 0
                ? tr("noActiveWellnessPlansConfigured")
                : tr("activePlans", { count: activePlans.length })}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr("enrollmentCreatesScheduledInvoicesSavedCardsAre")}
            </p>
          </div>
        </div>

        {canManageWellnessMemberships && activePlans.length > 0 && (
          <div className="grid w-full gap-2 sm:grid-cols-[1fr_1fr_auto] lg:max-w-2xl">
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(e.target.value)}
              disabled={enroll.isPending || !enrollmentsReady}
            >
              <option value="">{tr("selectPlan")}</option>
              {activePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </select>
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedPatientId}
              onChange={(e) => setSelectedPatientId(e.target.value)}
              disabled={enroll.isPending || !enrollmentsReady}
            >
              <option value="">{tr("clientAccount")}</option>
              {activePatients.map((patient) => (
                <option key={patient.id} value={patient.id}>
                  {patient.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={!canCreateEnrollment}
              onClick={() =>
                enroll.mutate({
                  planId: selectedPlanId,
                  clientId: client.id,
                  patientId: selectedPatientId || undefined,
                })
              }
            >
              {enroll.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <HeartPulse className="mr-2 h-4 w-4" />
              )}
              {tr("enroll")}
            </Button>
          </div>
        )}
      </div>
      {enrollmentsQuery.error ? (
        <div className="mt-4 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
          {enrollmentsQuery.error.message}
        </div>
      ) : enrollmentsMissing ? (
        <div className="mt-4 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
          {tr("unableToLoadWellnessMembershipsPleaseRetry")}
        </div>
      ) : enrollmentsQuery.isLoading ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {tr("loadingMemberships")}
        </div>
      ) : activeEnrollments.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <th className="px-4 py-3 text-left font-medium">{tr("plan")}</th>
                <th className="px-4 py-3 text-left font-medium">{tr("patient")}</th>
                <th className="px-4 py-3 text-left font-medium">
                  {tr("nextInvoice")}
                </th>
                <th className="px-4 py-3 text-right font-medium">{tr("price")}</th>
                <th className="px-4 py-3 text-right font-medium">
                  {canManageWellnessMemberships ? tr("actions") : tr("access")}
                </th>
              </tr>
            </thead>
            <tbody>
              {activeEnrollments.map((enrollment) => (
                <tr
                  key={enrollment.enrollmentId}
                  className="border-b border-border last:border-0"
                >
                  <td className="px-4 py-3 font-medium">
                    {enrollment.planName}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {enrollment.patientName || tr("clientAccount")}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {formatClinicalDate(
                      enrollment.nextBillingDate,
                      enrollment.timezone,
                      "\u2014"
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrency(enrollment.price)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canManageWellnessMemberships ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={cancelEnrollment.isPending}
                        onClick={() =>
                          handleCancelEnrollment(enrollment.enrollmentId)
                        }
                        title={tr("cancelEnrollment")}
                      >
                        {cancelEnrollment.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <X className="h-4 w-4 text-destructive" />
                        )}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {tr("readOnly")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
