"use client";

import { ImportedReports } from "@/components/assistant/imported-reports";
import { useLocale, useTranslations } from "next-intl";
import { browserUuid } from "@/lib/browser-uuid";

import { ReconciliationReasonActions } from "@/components/records/reconciliation-reason-actions";

import { isValidSettingsTaxRate } from "@/lib/settings-policy";
import { isSupportedQuantity, quantityLineTotalCents } from "@/lib/quantity";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";

import { useSession } from "next-auth/react";
import type { inferRouterOutputs } from "@trpc/server";
import {
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  CalendarClock,
  Check,
  ClipboardCheck,
  ClipboardList,
  Copy,
  Download,
  FileText,
  FlaskConical,
  Loader2,
  Package,
  Pill,
  Plus,
  Receipt,
  Stethoscope,
  Save,
  Scissors,
  Syringe,
  Trash2,
  UserRound,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { formatCurrency } from "@/lib/locale/format";
import {
  BILLING_INVOICE_MAX_ITEMS,
  isBillingInvoiceLineTotalValid,
  isBillingInvoiceSubtotalValid,
} from "@/lib/billing/policy";
import { centsToMoney, moneyToCents } from "@/lib/billing/invoice-balance";
import { tryCalculateInvoiceTaxTotals } from "@/lib/billing/invoice-tax";
import { formatDateInputForTimeZone } from "@/lib/date-input";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import { useOnlineStatus } from "@/lib/use-online-status";
import { PATIENT_SPECIES } from "@/lib/patients/species";
import { isUserRole } from "@/lib/navigation";
import { providerDisplayName } from "@/lib/provider-display-name";
import {
  getChargeCaptureLock,
  type ChargeCaptureLock,
} from "@/lib/encounters/charge-capture-access";
import {
  getVisitCompletionAction,
  requiresPrescriptionInventoryUnitReview,
} from "@/lib/encounters/visit-completion";
import {
  APPOINTMENT_PATIENT_SEARCH_MAX_LENGTH,
  isAppointmentPatientSearchInputValid,
} from "@/lib/scheduling/appointment-policy";
import { PaymentSection } from "@/components/billing/payment-section";
import { ServicePicker } from "@/components/billing/service-picker";
import { CapturePhotos } from "@/components/records/capture-photos";
import { RecordVisitButton } from "@/components/scribe/visit-scribe-panel";
import { uniqueSignedVisitPlan } from "@/lib/records/soap-content";
import { scribeLanguageForTag } from "@/lib/scribe/language";
import { getAssistantDocumentPending, subscribeAssistantDocumentPending } from "@/lib/assistant/voice-handoff";
import { ConsentSign } from "@/components/records/consent-sign";
import { EncounterVitalsCard } from "@/components/records/encounter-vitals-card";
import { AmbulatorySoapCard } from "@/components/records/ambulatory-soap-card";
import { AmbulatoryVisitRecordsCard } from "@/components/records/ambulatory-visit-records-card";
import { RecentClinicalItems } from "@/components/records/recent-clinical-items";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/common/empty-state";
import type { AppRouter } from "@/server/routers/_app";

const TreatmentPlanComposer = dynamic(
  () =>
    import("@/components/encounters/treatment-plan-composer").then(
      (module) => module.TreatmentPlanComposer,
    ),
  { ssr: false, loading: () => null },
);

type RouterOutputs = inferRouterOutputs<AppRouter>;
type CloseoutQueryState = {
  data: RouterOutputs["encounters"]["getCloseout"] | undefined;
  error: { message: string } | null;
  isLoading: boolean;
};
type InvoiceQueryState = {
  data: RouterOutputs["billing"]["listInvoices"] | undefined;
  error: { message: string } | null;
  isLoading: boolean;
};

type ChargeItem = {
  key: string;
  description: string;
  quantity: number;
  unitPrice: string;
  itemType: "service" | "product";
  itemId?: string;
  taxable: boolean;
  sourcePrescriptionId?: string;
  sourceDispenseChargeId?: string;
};

type ClinicalDraftFields = {
  diagnosisSummary: string;
  dischargeInstructions: string;
  warningSigns: string;
  noInstructionsReason: string;
  prescriptionDisposition: "" | "prescribed" | "not_needed";
  followUpDisposition: "" | "none" | "needed" | "scheduled";
  followUpNotes: string;
  followUpAppointmentId: string;
  followUpDueDate: string;
  followUpAssignedTo: string;
  documentationExceptionReason: string;
};

function chargeItemsFingerprint(items: ChargeItem[]): string {
  return JSON.stringify(
    items.map((item) => [
      item.description,
      item.quantity,
      item.unitPrice,
      item.itemType,
      item.itemId ?? null,
      item.taxable,
      item.sourcePrescriptionId ?? null,
      item.sourceDispenseChargeId ?? null,
    ]),
  );
}

function clinicalDraftFingerprint(fields: ClinicalDraftFields): string {
  return JSON.stringify([
    fields.diagnosisSummary,
    fields.dischargeInstructions,
    fields.warningSigns,
    fields.noInstructionsReason,
    fields.prescriptionDisposition,
    fields.followUpDisposition,
    fields.followUpNotes,
    fields.followUpAppointmentId,
    fields.followUpDueDate,
    fields.followUpAssignedTo,
    fields.documentationExceptionReason,
  ]);
}

const APPOINTMENT_STATUS_LABELS = {
  scheduled: "finish.st_scheduled",
  confirmed: "finish.st_confirmed",
  checked_in: "finish.st_checked_in",
  in_exam: "finish.st_in_exam",
  checked_out: "finish.st_checked_out",
  no_show: "finish.st_no_show",
  cancelled: "finish.st_cancelled",
} as const;

function canManageVisit(role?: string | null): boolean {
  return (
    role === "admin" ||
    role === "veterinarian" ||
    role === "technician" ||
    role === "front_desk"
  );
}

function canCreateSoap(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian";
}

function canRecordVitals(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian" || role === "technician";
}

function canRecordVisitWork(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian" || role === "technician";
}

function canRecordProcedure(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian";
}

function canManageBilling(role?: string | null): boolean {
  return role === "admin" || role === "front_desk";
}

function nextVisitAction(status: string, tr: ReturnType<typeof useTranslations<"encountersAppointmentId">>): {
  label: string;
  status: "checked_in" | "in_exam";
} | null {
  if (status === "scheduled" || status === "confirmed") {
    return { label: tr("checkInPatient"), status: "checked_in" };
  }
  if (status === "checked_in") {
    return { label: tr("beginExam"), status: "in_exam" };
  }
  return null;
}

function useSpeciesLabel() {
  const species = useTranslations("species");
  return (value?: string | null) => {
    const key = PATIENT_SPECIES.find((item) => item === value?.toLowerCase());
    return key ? species(key) : value;
  };
}

function PatientAssignmentPanel({
  appointmentId,
  clientName,
}: {
  appointmentId: string;
  clientName: string;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const speciesLabel = useSpeciesLabel();
  const utils = trpc.useUtils();
  const [search, setSearch] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<{
    id: string;
    name: string;
    species: string | null;
    breed: string | null;
    clientFirstName: string | null;
    clientLastName: string | null;
  } | null>(null);
  const deferredSearch = useDeferredValue(search.trim());
  const searchIsValid = isAppointmentPatientSearchInputValid(search);
  const canSearch = deferredSearch.length > 0 && searchIsValid;
  const patientSearch = trpc.patients.search.useQuery(
    { query: deferredSearch, status: "active" },
    { enabled: canSearch },
  );
  const attachPatient = trpc.appointments.attachPatient.useMutation({
    onSuccess: async () => {
      toast.success(tr("patientAttachedToVisit"));
      await Promise.all([
        utils.appointments.getById.invalidate({ id: appointmentId }),
        utils.appointments.list.invalidate(),
        utils.encounters.getCloseout.invalidate({ appointmentId }),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
      <div className="flex items-start gap-3">
        <UserRound className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-medium">{tr("attachAPatientBeforeClinicalCare")}</p>
          <p className="mt-1 text-sm">
            {clientName
              ? "Choose a patient belonging to " + clientName + "."
              : tr("chooseThePatientAndOpenVPMWillAttach")}{" "}
            {tr("theExamCannotStartUntilBothRecords")}
          </p>
        </div>
      </div>

      {selectedPatient ? (
        <div className="mt-4 rounded-md border border-amber-300 bg-background/80 p-3 text-sm text-foreground dark:border-amber-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">{selectedPatient.name}</p>
              <p className="text-xs text-muted-foreground">
                {[speciesLabel(selectedPatient.species), selectedPatient.breed]
                  .filter(Boolean)
                  .join(" · ") || tr("patientDetailsUnavailable")}
                {selectedPatient.clientFirstName
                  ? " · " +
                    selectedPatient.clientFirstName +
                    " " +
                    (selectedPatient.clientLastName ?? "")
                  : ""}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={attachPatient.isPending}
                onClick={() => setSelectedPatient(null)}
              >
                {tr("change")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={attachPatient.isPending}
                onClick={() =>
                  attachPatient.mutate({
                    id: appointmentId,
                    patientId: selectedPatient.id,
                  })
                }
              >
                {attachPatient.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {tr("attachPatient")}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <Input
            value={search}
            maxLength={APPOINTMENT_PATIENT_SEARCH_MAX_LENGTH}
            aria-label={tr("searchPatientToAttach")}
            aria-invalid={!searchIsValid}
            placeholder={tr("searchPatientOwnerOrBreed")}
            onChange={(event) => setSearch(event.target.value)}
          />
          {!searchIsValid ? (
            <p className="mt-2 text-xs text-destructive">
              {tr("patientSearchIsTooLong")}
            </p>
          ) : patientSearch.error ? (
            <p className="mt-2 text-xs text-destructive">
              {tr("patientSearchFailedRetryBeforeAttachingA")}
            </p>
          ) : canSearch && patientSearch.isLoading ? (
            <p className="mt-2 inline-flex items-center gap-2 text-xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {tr("searchingPatients")}
            </p>
          ) : canSearch && patientSearch.data?.length === 0 ? (
            <p className="mt-2 text-xs">
              {tr.rich("patientNotFound", {
                create: (chunks) => <Link className="font-medium underline" href="/patients/new">{chunks}</Link>,
              })}
            </p>
          ) : patientSearch.data?.length ? (
            <div className="mt-2 overflow-hidden rounded-md border border-amber-300 bg-background text-foreground dark:border-amber-800">
              {patientSearch.data.map((patient) => (
                <button
                  type="button"
                  key={patient.id}
                  className="flex w-full items-center justify-between gap-3 border-b border-border px-3 py-2 text-left text-sm last:border-0 hover:bg-muted"
                  onClick={() => setSelectedPatient(patient)}
                >
                  <span>
                    <span className="font-medium">{patient.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {[speciesLabel(patient.species), patient.breed]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {[patient.clientFirstName, patient.clientLastName]
                      .filter(Boolean)
                      .join(" ") || tr("noActiveClient")}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function formatAppointmentTime(visitLocale: string,
  value: Date | string,
  timeZone?: string | null,
): string {
  try {
    return new Date(value).toLocaleString(visitLocale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: timeZone ?? undefined,
    });
  } catch {
    return new Date(value).toLocaleString(visitLocale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
}

function addDateInputDays(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(
    2,
    "0",
  )}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function defaultPayLaterDueDate(timeZone?: string | null): string {
  const today = formatDateInputForTimeZone(new Date(), timeZone);
  return addDateInputDays(today, 30);
}

function formatClinicDate(visitLocale: string, value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, day!)).toLocaleDateString(
    visitLocale,
    {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    },
  );
}

function EncounterLoading() {
  const tr = useTranslations("encountersAppointmentId");
  return (
    <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card p-12 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {tr("loadingVisitWorkspace")}
    </div>
  );
}

function VisitPayment({invoiceId, appointmentId, timeZone}: {
  invoiceId: string;
  appointmentId: string;
  timeZone?: string | null;
}) {
  const tr = useTranslations("billing");
  const detail = trpc.billing.getInvoice.useQuery({id: invoiceId}, {refetchOnMount:"always"});
  const invoice = detail.data;
  if (detail.isLoading) return <p>{tr("loadingInvoiceDetails")}</p>;
  if (detail.error || !invoice || invoice.appointmentId !== appointmentId || invoice.isEstimate || invoice.status === "void")
    return <p role="alert">{tr("failedToLoadInvoiceDetails")}</p>;
  return <PaymentSection
    invoiceId={invoiceId}
    invoicePaidAmount={invoice.paidAmount}
    invoiceAdjustedAmount={invoice.adjustedAmount}
    invoiceBalanceDue={invoice.balanceDue}
    invoiceDueDate={invoice.dueDate}
    invoiceStatus={invoice.status}
    billingTimeZone={timeZone}
    canManageBilling
  />;
}

export function EncounterWorkspace({ appointmentId, forPatient, treatmentPlans = true }: {
  treatmentPlans?: boolean;
  appointmentId: string;
  /** In the assistant, show only the visit controls for the selected patient. */
  forPatient?: string;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const visitLocale = useLocale();
  const speciesLabel = useSpeciesLabel();
  const { data: session, status: sessionStatus } = useSession();
  const utils = trpc.useUtils();
  const [ambulatorySoapPlan, setAmbulatorySoapPlan] = useState("");

  const appointmentQuery = trpc.appointments.getById.useQuery(
    { id: appointmentId },
    { enabled: Boolean(appointmentId) },
  );
  const appointment = appointmentQuery.data;
  const patientQuery = trpc.patients.getById.useQuery(
    { id: appointment?.patientId ?? "" },
    { enabled: Boolean(appointment?.patientId) },
  );
  const taxConfigQuery = trpc.billing.getTaxConfig.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const invoicesQuery = trpc.billing.listInvoices.useQuery(
    { appointmentId, limit: 25, offset: 0 },
    { enabled: Boolean(appointmentId) },
  );
  const closeoutQuery = trpc.encounters.getCloseout.useQuery(
    { appointmentId },
    { enabled: Boolean(appointmentId) },
  );
  const visitSoapNotes = trpc.records.listSoapNotes.useQuery(
    { patientId: appointment?.patientId ?? "" },
    { enabled: Boolean(appointment?.patientId) && (closeoutQuery.data?.linkedSoapCount ?? 0) > 0 },
  );
  const recordsSettingsQuery = trpc.records.settings.useQuery();

  const updateStatus = trpc.appointments.updateStatus.useMutation({
    onSuccess: () => {
      toast.success(tr("visitStatusUpdated"));
      utils.appointments.getById.invalidate({ id: appointmentId });
      utils.appointments.list.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  if (sessionStatus === "loading" || appointmentQuery.isLoading) {
    return <EncounterLoading />;
  }

  if (appointmentQuery.error || !appointment) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("unableToLoadThisVisit")}
        description={
          appointmentQuery.error?.message ??
          tr("theAppointmentMayHaveBeenRemovedOr")
        }
        action={{
          label: tr("backToSchedule"),
          onClick: () => window.location.assign("/schedule"),
          icon: ArrowLeft,
        }}
      />
    );
  }

  const role = session?.user?.role;
  const patient = patientQuery.data;
  const finalizedSoapPlan = uniqueSignedVisitPlan(visitSoapNotes.data ?? [], appointmentId);
  const ambulatoryProfile = recordsSettingsQuery.data?.ambulatoryWorkspace;
  const isAmbulatoryWorkspace =
    appointment.origin === "field" && ambulatoryProfile?.enabled === true;
  const ambulatorySettingsReady =
    appointment.origin !== "field" ||
    (Boolean(ambulatoryProfile) && !recordsSettingsQuery.error);
  const clientName = [appointment.clientFirstName, appointment.clientLastName]
    .filter(Boolean)
    .join(" ");
  const nextAction = nextVisitAction(appointment.status, tr);
  const visitClinicalStateReady =
    Boolean(closeoutQuery.data) &&
    !closeoutQuery.error &&
    ambulatorySettingsReady;
  const visitOpenForClinicalEntry =
    visitClinicalStateReady &&
    appointment.status === "in_exam" &&
    closeoutQuery.data?.closeout?.status !== "clinical_finalized" &&
    closeoutQuery.data?.closeout?.status !== "completed";
  const missingClinicalTarget = !appointment.patientId || !appointment.clientId;
  const activeInvoices =
    invoicesQuery.data?.items.filter(
      (invoice) => !invoice.isEstimate && invoice.status !== "void",
    ) ?? [];
  const visitInvoices = invoicesQuery.data?.items ?? [];

  const closeoutPanels = (
    <>
      {isAmbulatoryWorkspace && appointment.patientId ? (
        <VisitCloseout
          appointment={appointment}
          appointmentId={appointmentId}
          role={role}
          closeoutQuery={closeoutQuery}
          invoicesQuery={invoicesQuery}
          compact={ambulatoryProfile?.compactCloseout === true}
          soapPlan={ambulatorySoapPlan}
        />
      ) : null}

      {treatmentPlans && !isAmbulatoryWorkspace &&
      canRecordVitals(role) &&
      appointment.patientId &&
      appointment.clientId ? (
        <TreatmentPlanComposer
          appointmentId={appointment.id}
          clientId={appointment.clientId}
          patientId={appointment.patientId}
          patientName={appointment.patientName ?? "Patient"}
        />
      ) : null}

      {!isAmbulatoryWorkspace ? (
        <VisitCloseout
          appointment={appointment}
          appointmentId={appointmentId}
          role={role}
          closeoutQuery={closeoutQuery}
          invoicesQuery={invoicesQuery}
          soapPlan={finalizedSoapPlan}
        />
      ) : null}

      <EncounterInvoices
        appointmentId={appointmentId}
        invoicesQuery={invoicesQuery}
        visitInvoices={visitInvoices}
        closed={appointment.status === "checked_out"}
        canManage={
          canManageBilling(role) &&
          closeoutQuery.data?.closeout?.status !== "completed"
        }
      />

      <VisitWorkReconciliation
        appointmentId={appointmentId}
        canManage={canManageVisit(role) && appointment.status === "in_exam"}
        canCorrect={
          appointment.status === "in_exam" &&
          (role === "admin" ||
            role === "veterinarian" ||
            role === "front_desk")
        }
        canNoCharge={canManageBilling(role)}
        canVoid={role === "admin" || role === "veterinarian"}
      />
    </>
  );
  const billingPanel = (
    <div id="charge-capture" className="scroll-mt-4">
      <ChargeCapture
        allowIssue={Boolean(forPatient) && activeInvoices.length === 1}
        appointmentId={appointmentId}
        clientId={appointment.clientId}
        patientId={appointment.patientId}
        lock={getChargeCaptureLock({
          roleCanManageBilling: canManageBilling(role),
          appointmentStatus: appointment.status,
          appointmentStatusLabel: tr(APPOINTMENT_STATUS_LABELS[appointment.status]),
          closeoutStatus: closeoutQuery.data?.closeout?.status,
        })}
        activeInvoice={
          activeInvoices[0]
            ? {
                id: activeInvoices[0].id,
                status: activeInvoices[0].status,
              }
            : null
        }
        invoiceStateReady={
          Boolean(invoicesQuery.data) && !invoicesQuery.error
        }
        invoiceStateLoading={invoicesQuery.isLoading}
        linkedPrescriptions={closeoutQuery.data?.medications ?? []}
      />
    </div>
  );

  if (forPatient) {
    if (appointment.patientId !== forPatient || !appointment.clientId) {
      return <p role="alert">{tr("unableToLoadThisVisit")}</p>;
    }
    return (
      <div className="grid min-w-0 grid-cols-1 gap-4 [&>*]:min-w-0">
        {closeoutPanels}
        {appointment.status === "in_exam" && billingPanel}
        {appointment.status === "in_exam" && canManageBilling(role) && activeInvoices.length === 1 && activeInvoices[0]?.status !== "draft" && (
          <VisitPayment key={activeInvoices[0]!.id} invoiceId={activeInvoices[0]!.id}
            appointmentId={appointmentId} timeZone={taxConfigQuery.data?.timezone} />
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/schedule">
            <ArrowLeft className="mr-2 h-4 w-4" />
            {tr("backToSchedule")}
          </Link>
        </Button>
      </div>

      {appointment.patientId ? (
        <RecentClinicalItems
          patientId={appointment.patientId}
          appointmentId={appointmentId}
          enabled={isAmbulatoryWorkspace}
        />
      ) : null}

      {isAmbulatoryWorkspace && appointment.status === "in_exam" ? (
        <section
          className="rounded-lg border border-primary/20 bg-primary/5 p-4"
          aria-label={tr("fieldBillingAndDocumentation")}
        >
          <p className="font-medium">{tr("billNowFinishNotesLater")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("saveAnyNotesYouHaveEnteredThen")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {canManageBilling(role) ? (
              <Button variant="outline" size="sm" asChild>
                <a href="#charge-capture">{tr("chargesAndPayment")}</a>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" asChild>
              <Link href="/">{tr("unfinishedFieldVisits")}</Link>
            </Button>
          </div>
        </section>
      ) : null}

      <header className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-2xl font-semibold">
                {appointment.patientName ?? tr("unassignedVisit")}
              </h1>
              <Badge variant="outline">
                {tr(APPOINTMENT_STATUS_LABELS[appointment.status])}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {appointment.origin === "field"
                ? tr("fieldVisit")
                : (appointment.typeName ?? tr("appointment"))}{" "}
              · {clientName || tr("noClient")}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4" />
                {formatAppointmentTime(visitLocale,
                  appointment.startTime,
                  taxConfigQuery.data?.timezone,
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <UserRound className="h-4 w-4" />
                {providerDisplayName(appointment.doctorName, tr("finish.unassigned"))}
              </span>
              {appointment.locationName || appointment.roomName ? (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4" />
                  {[appointment.locationName, appointment.roomName]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        {nextAction && canManageVisit(role) ? (
          <Button
            disabled={
              updateStatus.isPending ||
              (nextAction.status === "in_exam" && missingClinicalTarget)
            }
            title={
              nextAction.status === "in_exam" && missingClinicalTarget
                ? tr("attachAPatientBeforeStartingTheExam")
                : undefined
            }
            onClick={() =>
              updateStatus.mutate({
                id: appointmentId,
                status: nextAction.status,
              })
            }
          >
            {updateStatus.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Check className="mr-2 h-4 w-4" />
            )}
            {nextAction.label}
          </Button>
        ) : appointment.status === "in_exam" && canManageVisit(role) ? (
          <Button
            onClick={() => {
              const closeout = document.getElementById("visit-closeout");
              closeout?.scrollIntoView({ behavior: "smooth", block: "start" });
              closeout?.focus({ preventScroll: true });
            }}
          >
            <ClipboardCheck className="mr-2 h-4 w-4" />
            {tr("reviewCloseout")}
          </Button>
        ) : null}
      </header>

      <VisitCompletionGuide
        appointmentId={appointmentId}
        appointmentStatus={appointment.status}
        patientId={appointment.patientId}
        role={role}
        closeoutQuery={closeoutQuery}
        invoicesQuery={invoicesQuery}
        hasActiveInvoice={activeInvoices.length > 0}
      />

      {appointment.notes ? (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm">
          <span className="font-medium">{tr("visitNote")}</span> {appointment.notes}
        </div>
      ) : null}

      {appointment.origin === "field" &&
      (recordsSettingsQuery.error || !ambulatoryProfile) ? (
        <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
          {tr("ambulatorySettingsCouldNotBeVerifiedClinical")}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        <div className="flex flex-col gap-6">
          <Card id="clinical-work" className="scroll-mt-4">
            <CardHeader>
              <CardTitle>{tr("clinicalWork")}</CardTitle>
              <CardDescription>
                {tr("documentAndCaptureVisitWorkWithoutLosing")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!appointment.patientId ? (
                canManageVisit(role) ? (
                  <PatientAssignmentPanel
                    appointmentId={appointmentId}
                    clientName={clientName}
                  />
                ) : (
                  <EmptyState
                    icon={UserRound}
                    title={tr("patientAssignmentRequired")}
                    description={tr("aTeammateWithVisitAccessMustAttach")}
                    className="p-8"
                  />
                )
              ) : patientQuery.error ||
                (!patientQuery.isLoading && !patient) ? (
                <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
                  {tr("unableToLoadThePatientChartRefresh")}
                </div>
              ) : patientQuery.isLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {tr("loadingPatientContext")}
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="rounded-md border border-border bg-muted/20 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{patient?.name}</p>
                        <p className="text-sm capitalize text-muted-foreground">
                          {[speciesLabel(patient?.species), patient?.breed]
                            .filter(Boolean)
                            .join(" · ") || tr("patientDetailsUnavailable")}
                        </p>
                      </div>
                      {!patient?.allergies.length ? (
                        <Badge variant="secondary">{tr("noRecordedAllergies")}</Badge>
                      ) : null}
                    </div>
                    {patient?.allergies.length ? (
                      <div
                        className="mt-3 grid gap-2"
                        role="alert"
                        aria-label={tr("currentAllergyWarnings")}
                      >
                        {patient.allergies.map((allergy) => (
                          <div
                            key={allergy.id}
                            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-destructive">
                                {allergy.allergen}
                              </span>
                              <span className="text-xs font-semibold uppercase tracking-wide text-destructive">
                                {allergy.severity}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-foreground">
                              {tr("reaction")} {allergy.reaction || tr("notDocumented")}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {canCreateSoap(role) &&
                    !isAmbulatoryWorkspace &&
                    closeoutQuery.data?.linkedSoapCount === 0 &&
                    !closeoutQuery.data?.soapDraft &&
                    closeoutQuery.data?.missingSoapReplacement ? (
                      <Button size="sm" asChild>
                        <Link
                          href={`/records/replace-soap/${appointment.patientId}?sourceNoteId=${closeoutQuery.data.missingSoapReplacement.sourceNoteId}&return=patient`}
                        >
                          <FileText className="mr-2 h-4 w-4" />
                          {tr("createMissingSOAPReplacement")}
                        </Link>
                      </Button>
                    ) : null}
                    {canCreateSoap(role) &&
                    !isAmbulatoryWorkspace &&
                    appointment.status === "in_exam" &&
                    closeoutQuery.data?.linkedSoapCount === 0 &&
                    !closeoutQuery.data?.missingSoapReplacement &&
                    closeoutQuery.data?.closeout?.status !==
                      "clinical_finalized" &&
                    closeoutQuery.data?.closeout?.status !== "completed" ? (
                      <Button size="sm" asChild>
                        <a
                          href={`/records/new-soap/${appointment.patientId}?appointmentId=${appointmentId}`}
                        >
                          <FileText className="mr-2 h-4 w-4" />
                          {closeoutQuery.data?.soapDraft
                            ? tr("resumeSOAPDraft")
                            : tr("writeSOAPNote")}
                        </a>
                      </Button>
                    ) : null}
                    {canCreateSoap(role) &&
                    !isAmbulatoryWorkspace &&
                    appointment.status === "in_exam" &&
                    appointment.patientId &&
                    closeoutQuery.data?.linkedSoapCount === 0 &&
                    !closeoutQuery.data?.missingSoapReplacement &&
                    closeoutQuery.data?.closeout?.status !==
                      "clinical_finalized" &&
                    closeoutQuery.data?.closeout?.status !== "completed" ? (
                      <RecordVisitButton
                        role={role}
                        patientId={appointment.patientId}
                        appointmentId={appointmentId}
                      />
                    ) : null}
                    {canCreateSoap(role) &&
                    !isAmbulatoryWorkspace &&
                    visitOpenForClinicalEntry ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          href={`/records?patientId=${appointment.patientId}&appointmentId=${appointmentId}&tab=prescriptions&new=1`}
                        >
                          <Pill className="mr-2 h-4 w-4" />
                          {tr("prescribe")}
                        </Link>
                      </Button>
                    ) : null}
                    <ImportedReports patientId={appointment.patientId} appointmentId={appointmentId} />
                    {canRecordVisitWork(role) && visitOpenForClinicalEntry ? (
                      <>
                        {!isAmbulatoryWorkspace ? (
                          <Button size="sm" variant="outline" asChild>
                            <Link
                              href={`/records?patientId=${appointment.patientId}&appointmentId=${appointmentId}&tab=vaccinations&new=1`}
                            >
                              <Syringe className="mr-2 h-4 w-4" />
                              {tr("vaccination")}
                            </Link>
                          </Button>
                        ) : null}
                        <Button size="sm" variant="outline" asChild>
                          <Link
                            href={`/records?patientId=${appointment.patientId}&appointmentId=${appointmentId}&tab=labResults&new=1`}
                          >
                            <FlaskConical className="mr-2 h-4 w-4" />
                            {tr("labResult")}
                          </Link>
                        </Button>
                      </>
                    ) : null}
                    {canRecordProcedure(role) && visitOpenForClinicalEntry ? (
                      <Button size="sm" variant="outline" asChild>
                        <Link
                          href={`/records?patientId=${appointment.patientId}&appointmentId=${appointmentId}&tab=procedures&new=1`}
                        >
                          <Scissors className="mr-2 h-4 w-4" />
                          {tr("procedure")}
                        </Link>
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/patients/${appointment.patientId}`}>
                        <ClipboardList className="mr-2 h-4 w-4" />
                        {tr("openPatientChart")}
                      </Link>
                    </Button>
                    {canManageVisit(role) ? (
                      <>
                        <CapturePhotos
                          patientId={appointment.patientId}
                          appointmentId={appointmentId}
                        />
                        <ConsentSign
                          patientId={appointment.patientId}
                          appointmentId={appointmentId}
                        />
                      </>
                    ) : null}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {tr("useTheseVisitActionsSoSOAPNotes")}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {isAmbulatoryWorkspace && appointment.patientId ? (
            <AmbulatorySoapCard
              patientId={appointment.patientId}
              appointmentId={appointmentId}
              canWrite={canCreateSoap(role)}
              visitOpen={visitOpenForClinicalEntry}
              linkedSoapCount={closeoutQuery.data?.linkedSoapCount ?? 0}
              onPlanChange={setAmbulatorySoapPlan}
            />
          ) : null}

          {appointment.patientId ? (
            <EncounterVitalsCard
              patientId={appointment.patientId}
              appointmentId={appointment.id}
              canRecord={visitOpenForClinicalEntry && canRecordVitals(role)}
              canCorrect={canCreateSoap(role)}
              visitStateReady={visitClinicalStateReady}
              visitOpen={visitOpenForClinicalEntry}
              timeZone={taxConfigQuery.data?.timezone}
              units={
                recordsSettingsQuery.error
                  ? null
                  : (recordsSettingsQuery.data?.units ?? null)
              }
              unitsLoading={recordsSettingsQuery.isLoading}
              onRetryUnits={() => void recordsSettingsQuery.refetch()}
              bodyConditionScale={
                isAmbulatoryWorkspace
                  ? ambulatoryProfile?.bodyConditionScale
                  : 9
              }
            />
          ) : null}

          {isAmbulatoryWorkspace && appointment.patientId ? (
            <AmbulatoryVisitRecordsCard
              patientId={appointment.patientId}
              appointmentId={appointmentId}
              role={role}
              visitOpen={visitOpenForClinicalEntry}
              timeZone={taxConfigQuery.data?.timezone}
            />
          ) : null}

          {closeoutPanels}
        </div>
        {billingPanel}
      </div>
    </div>
  );
}

function VisitCompletionGuide({
  appointmentId,
  appointmentStatus,
  patientId,
  role,
  closeoutQuery,
  invoicesQuery,
  hasActiveInvoice,
}: {
  appointmentId: string;
  appointmentStatus: string;
  patientId: string | null;
  role?: string | null;
  closeoutQuery: CloseoutQueryState;
  invoicesQuery: InvoiceQueryState;
  hasActiveInvoice: boolean;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const reconciliation = trpc.encounters.getVisitReconciliation.useQuery(
    { appointmentId },
    { enabled: Boolean(appointmentId && patientId) },
  );
  const closeoutStatus = closeoutQuery.data?.closeout?.status;
  const completed = closeoutStatus === "completed";
  const clinicalRecordComplete =
    (closeoutQuery.data?.linkedSoapCount ?? 0) > 0 ||
    closeoutStatus === "clinical_finalized" ||
    completed;
  const billingComplete =
    hasActiveInvoice ||
    (completed &&
      closeoutQuery.data?.closeout?.chargeDisposition === "no_charge");
  const reconciliationComplete =
    Boolean(reconciliation.data) && reconciliation.data?.unresolvedCount === 0;
  const handoffComplete = closeoutStatus === "clinical_finalized" || completed;
  const stateReady =
    Boolean(closeoutQuery.data) &&
    !closeoutQuery.error &&
    Boolean(invoicesQuery.data) &&
    !invoicesQuery.error &&
    Boolean(reconciliation.data) &&
    !reconciliation.error;
  const action = getVisitCompletionAction({
    appointmentStatus,
    hasPatient: Boolean(patientId),
    closeoutStatus,
    stateReady,
    linkedSoapCount: closeoutQuery.data?.linkedSoapCount,
    hasActiveInvoice,
    unresolvedWorkCount: reconciliation.data?.unresolvedCount,
    canCreateSoap: canCreateSoap(role),
    canManageBilling: canManageBilling(role),
    canManageVisit: canManageVisit(role),
  });
  const steps = [
    { label: tr("clinicalRecord"), complete: clinicalRecordComplete },
    { label: tr("visitCharges"), complete: billingComplete },
    { label: tr("reconcileWork"), complete: reconciliationComplete },
    { label: tr("ownerHandoff"), complete: handoffComplete },
    { label: tr("checkout"), complete: completed },
  ];
  const actionHref =
    action.target === "patient"
      ? "#clinical-work"
      : action.target === "soap" && patientId
        ? `/records/new-soap/${patientId}?appointmentId=${appointmentId}`
        : action.target === "charge_capture"
          ? "#charge-capture"
          : action.target === "reconciliation"
            ? "#visit-work-reconciliation"
            : action.target === "closeout"
              ? "#visit-closeout"
              : action.target === "complete"
                ? "/schedule"
                : null;
  const actionLabel =
    action.target === "patient"
      ? tr("attachPatient")
      : action.target === "soap"
        ? tr("finish.soapButton")
        : action.target === "charge_capture"
          ? tr("captureVisitCharges")
          : action.target === "reconciliation"
            ? tr("reconcileWork")
            : action.target === "closeout"
              ? handoffComplete
                ? tr("finish.closeButton")
                : tr("finish.finishButton")
              : action.target === "complete"
                ? tr("backToSchedule")
                : null;

  return (
    <Card className="border-primary/30 bg-primary/[0.03]">
      <CardHeader className="pb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              {completed ? tr("visitCloseout") : tr("finishThisVisit")}
            </p>
            <CardTitle className="mt-1">{tr(`finish.${action.message}`)}</CardTitle>
            <CardDescription className="mt-1 max-w-2xl">
              {tr(`finish.${action.message}Info`)}
            </CardDescription>
          </div>
          {actionHref && actionLabel ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild>
                <a href={actionHref}>
                  {actionLabel}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </a>
              </Button>
              {action.target === "soap" && patientId ? (
                // Shown only where Scribe is switched on and usable.
                <RecordVisitButton
                  role={role}
                  patientId={patientId}
                  appointmentId={appointmentId}
                  size="default"
                />
              ) : null}
              {action.target === "charge_capture" ? (
                <Button variant="ghost" asChild>
                  <a href="#visit-closeout">{tr("noChargeContinueHandoff")}</a>
                </Button>
              ) : null}
            </div>
          ) : action.target === "loading" ? (
            <div className="inline-flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {tr("checkingVisit")}
            </div>
          ) : null}
        </div>
        {action.target === "soap" ? (
          <p className="text-xs text-muted-foreground">
            {tr("trulyExemptVisitUseTheDocumentedSOAP")}
          </p>
        ) : action.target === "charge_capture" ? (
          <p className="text-xs text-muted-foreground">
            {tr("openVPMWillNotBillASuggestionAutomatically")}
          </p>
        ) : null}
      </CardHeader>
      <CardContent>
        <ol
          className="grid gap-2 sm:grid-cols-5"
          aria-label={tr("visitCompletionProgress")}
        >
          {steps.map((step, index) => (
            <li
              key={step.label}
              className="flex items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
            >
              <span
                className={
                  step.complete
                    ? "flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                    : "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground"
                }
              >
                {step.complete ? <Check className="h-3 w-3" /> : index + 1}
              </span>
              <span
                className={
                  step.complete ? "font-medium" : "text-muted-foreground"
                }
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function splitOwnerInstructions(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function OwnerSummaryDraft({ appointmentId, patientId, instructions, onApply, onPendingChange }: {
  appointmentId: string; patientId: string; instructions: string;
  onApply: (value: string) => void; onPendingChange: (pending: boolean) => void;
}) {
  const tr = useTranslations("ownerSummary");
  const locale = useLocale();
  const utils = trpc.useUtils();
  const availability = trpc.scribe.availability.useQuery(undefined, { retry: false });
  const generate = trpc.scribe.proposeOwnerSummary.useMutation();
  const [proposal, setProposal] = useState<{ text: string; uncertainty: string[]; sourcePlan: string; sourceId: string; originalInstructions: string } | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const instructionsRef = useRef(instructions); instructionsRef.current = instructions;
  const pending = generate.isPending || checking || proposal !== null;
  useEffect(() => { onPendingChange(pending); }, [onPendingChange, pending]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);
  useUnsavedChangesGuard(pending, tr("leave"));
  if ((!availability.data?.enabled || !availability.data?.configured || !availability.data?.available) && !pending && !error) return null;
  async function prepare() {
    setError(""); setProposal(null);
    const originalInstructions = instructionsRef.current;
    try {
      const result = await generate.mutateAsync({ appointmentId, patientId, language: scribeLanguageForTag(locale) });
      setProposal({ ...result, originalInstructions });
    } catch { setError(tr("error")); }
  }
  async function apply() {
    if (!proposal || !proposal.text.trim() || checking) return;
    setError(""); setChecking(true);
    try {
      await utils.records.listSoapNotes.invalidate({ patientId });
      const notes = await utils.records.listSoapNotes.fetch({ patientId });
      const current = notes.filter(note => note.appointmentId === appointmentId && note.status === "finalized" && !note.correctionAction);
      if (current.length !== 1 || current[0]!.id !== proposal.sourceId || uniqueSignedVisitPlan(notes, appointmentId) !== proposal.sourcePlan || instructionsRef.current !== proposal.originalInstructions) {
        setError(tr("stale")); return;
      }
      if (instructionsRef.current.trim() && !window.confirm(tr("replace"))) return;
      onApply(proposal.text); setProposal(null);
    } catch { setError(tr("error")); } finally { setChecking(false); }
  }
  return <section className="space-y-2 rounded-lg border p-4 text-sm" aria-label={tr("title")}>
    <h3 className="font-semibold">{tr("title")}</h3><p>{tr("notice")}</p>
    {!proposal && <Button type="button" variant="outline" disabled={generate.isPending || checking} onClick={() => void prepare()}>{generate.isPending ? tr("working") : tr("prepare")}</Button>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {proposal && <div className="space-y-2">
      <p className="font-medium">{tr("source")}</p><p className="whitespace-pre-wrap">{proposal.sourcePlan}</p>
      <label className="block">{tr("draft")}<textarea className="min-h-28 w-full rounded border bg-background p-2" maxLength={8000} value={proposal.text} onChange={event => setProposal({ ...proposal, text: event.target.value })} /></label>
      {proposal.uncertainty.map((item, index) => <p key={index}>{tr("uncertain")}: {item}</p>)}
      <p>{tr("review")}</p>
      {instructions !== proposal.originalInstructions && <p role="alert" className="text-destructive">{tr("stale")}</p>}
      <Button type="button" disabled={!proposal.text.trim() || checking || instructions !== proposal.originalInstructions} onClick={() => void apply()}>{tr("apply")}</Button>
      <Button type="button" variant="ghost" disabled={checking} onClick={() => setProposal(null)}>{tr("discard")}</Button>
    </div>}
  </section>;
}

function VisitCloseout({
  appointment,
  appointmentId,
  role,
  closeoutQuery,
  invoicesQuery,
  compact = false,
  soapPlan = "",
}: {
  appointment: {
    status: string;
    patientId: string | null;
    patientName: string | null;
    patientSpecies: string | null;
    clientFirstName: string | null;
    clientLastName: string | null;
    doctorName: string | null;
    startTime: Date | string;
    typeRequiresDoctor: number | null;
  };
  appointmentId: string;
  role?: string | null;
  closeoutQuery: CloseoutQueryState;
  invoicesQuery: InvoiceQueryState;
  compact?: boolean;
  soapPlan?: string;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const visitLocale = useLocale();
  const utils = trpc.useUtils();
  const isOnline = useOnlineStatus();
  const [compactExpanded, setCompactExpanded] = useState(!compact);
  const data = closeoutQuery.data;
  const closeout = data?.closeout ?? null;
  const activeInvoice = data?.invoices[0] ?? null;
  const hydratedRevision = useRef<string | null>(null);
  const hydratedInvoice = useRef<string | null>(null);
  const [diagnosisSummary, setDiagnosisSummary] = useState("");
  const [dischargeInstructions, setDischargeInstructions] = useState("");
  const assistantTr = useTranslations("floatingAssistant");
  const [assistantDocumentPending, setAssistantDocumentPending] = useState(false);
  useEffect(() => { const update = () => setAssistantDocumentPending(getAssistantDocumentPending()); update(); return subscribeAssistantDocumentPending(update); }, []);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  useEffect(() => { setPdfUrl(null); }, [appointmentId, closeout?.revision]);
  const [ownerSummaryPending, setOwnerSummaryPending] = useState(false);
  const ownerSummaryPendingRef = useRef(false);
  const onOwnerSummaryPendingChange = useCallback((pending: boolean) => { ownerSummaryPendingRef.current = pending; setOwnerSummaryPending(pending); }, []);
  const [warningSigns, setWarningSigns] = useState("");
  const [noInstructionsReason, setNoInstructionsReason] = useState("");
  const [prescriptionDisposition, setPrescriptionDisposition] = useState<
    "" | "prescribed" | "not_needed"
  >("");
  const [followUpDisposition, setFollowUpDisposition] = useState<
    "" | "none" | "needed" | "scheduled"
  >("");
  const [followUpNotes, setFollowUpNotes] = useState("");
  const [followUpAppointmentId, setFollowUpAppointmentId] = useState("");
  const [followUpDueDate, setFollowUpDueDate] = useState("");
  const [followUpAssignedTo, setFollowUpAssignedTo] = useState("");
  const [documentationExceptionReason, setDocumentationExceptionReason] =
    useState("");
  const [chargeDisposition, setChargeDisposition] = useState<
    "" | "paid" | "accounts_receivable" | "no_charge"
  >("");
  const [noChargeReason, setNoChargeReason] = useState("");
  const [invoiceDueDate, setInvoiceDueDate] = useState("");
  const [handoffMethod, setHandoffMethod] = useState<
    "" | "print" | "verbal" | "declined"
  >("");
  const [amendmentReason, setAmendmentReason] = useState("");
  const [followUpResolution, setFollowUpResolution] = useState<
    "" | "scheduled" | "completed" | "not_needed"
  >("");
  const [resolutionAppointmentId, setResolutionAppointmentId] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [draftSaveState, setDraftSaveState] = useState<
    "idle" | "unsaved" | "saving" | "saved" | "error" | "conflict"
  >("idle");
  const [lastDraftSavedAt, setLastDraftSavedAt] = useState<Date | null>(null);
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);
  const [copiedPlanSnapshot, setCopiedPlanSnapshot] = useState<{
    plan: string;
    instructions: string;
  } | null>(null);
  const draftInitializedRef = useRef(false);
  const revisionRef = useRef(0);
  const lastSavedFingerprintRef = useRef("");
  const savePromiseRef = useRef<Promise<unknown> | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const conflictRef = useRef(false);
  const fieldsRef = useRef<ClinicalDraftFields>({
    diagnosisSummary,
    dischargeInstructions,
    warningSigns,
    noInstructionsReason,
    prescriptionDisposition,
    followUpDisposition,
    followUpNotes,
    followUpAppointmentId,
    followUpDueDate,
    followUpAssignedTo,
    documentationExceptionReason,
  });
  fieldsRef.current = {
    diagnosisSummary,
    dischargeInstructions,
    warningSigns,
    noInstructionsReason,
    prescriptionDisposition,
    followUpDisposition,
    followUpNotes,
    followUpAppointmentId,
    followUpDueDate,
    followUpAssignedTo,
    documentationExceptionReason,
  };

  const applyClinicalFields = useCallback((fields: ClinicalDraftFields) => {
    setDiagnosisSummary(fields.diagnosisSummary);
    setDischargeInstructions(fields.dischargeInstructions);
    setWarningSigns(fields.warningSigns);
    setNoInstructionsReason(fields.noInstructionsReason);
    setPrescriptionDisposition(fields.prescriptionDisposition);
    setFollowUpDisposition(fields.followUpDisposition);
    setFollowUpNotes(fields.followUpNotes);
    setFollowUpAppointmentId(fields.followUpAppointmentId);
    setFollowUpDueDate(fields.followUpDueDate);
    setFollowUpAssignedTo(fields.followUpAssignedTo);
    setDocumentationExceptionReason(fields.documentationExceptionReason);
    setCopiedPlanSnapshot(null);
    fieldsRef.current = fields;
  }, []);

  useEffect(() => {
    if (!data) return;
    const key = closeout ? `${closeout.id}:${closeout.revision}` : "empty";
    if (hydratedRevision.current === key) return;
    const clinicalSource = closeout?.amendmentDraft ?? closeout;
    const serverFields: ClinicalDraftFields = {
      diagnosisSummary: clinicalSource?.diagnosisSummary ?? "",
      dischargeInstructions: clinicalSource?.dischargeInstructions ?? "",
      warningSigns: clinicalSource?.warningSigns ?? "",
      noInstructionsReason: clinicalSource?.noInstructionsReason ?? "",
      prescriptionDisposition: clinicalSource?.prescriptionDisposition ?? "",
      followUpDisposition: clinicalSource?.followUpDisposition ?? "",
      followUpNotes: clinicalSource?.followUpNotes ?? "",
      followUpAppointmentId: clinicalSource?.followUpAppointmentId ?? "",
      followUpDueDate: clinicalSource?.followUpDueDate ?? "",
      followUpAssignedTo: clinicalSource?.followUpAssignedTo ?? "",
      documentationExceptionReason:
        clinicalSource?.documentationExceptionReason ?? "",
    };
    const serverRevision = closeout?.revision ?? 0;
    const localDirty =
      clinicalDraftFingerprint(fieldsRef.current) !==
      lastSavedFingerprintRef.current;
    if (
      draftInitializedRef.current &&
      serverRevision > revisionRef.current &&
      (localDirty || savePromiseRef.current)
    ) {
      conflictRef.current = true;
      setConflictRevision(serverRevision);
      setDraftSaveState("conflict");
      return;
    }
    if (draftInitializedRef.current && serverRevision <= revisionRef.current) {
      hydratedRevision.current = key;
      return;
    }
    applyClinicalFields(serverFields);
    revisionRef.current = serverRevision;
    lastSavedFingerprintRef.current = clinicalDraftFingerprint(serverFields);
    setLastDraftSavedAt(closeout?.updatedAt ?? null);
    setDraftSaveState(closeout ? "saved" : "idle");
    conflictRef.current = false;
    setConflictRevision(null);
    draftInitializedRef.current = true;
    setChargeDisposition(closeout?.chargeDisposition ?? "");
    setNoChargeReason(closeout?.noChargeReason ?? "");
    setHandoffMethod(closeout?.handoffMethod ?? "");
    hydratedRevision.current = key;
  }, [applyClinicalFields, closeout, data]);

  useEffect(() => {
    if (!data) return;
    const key = activeInvoice
      ? `${activeInvoice.id}:${activeInvoice.dueDate ?? "unscheduled"}`
      : "no-invoice";
    if (hydratedInvoice.current === key) return;
    setInvoiceDueDate(
      activeInvoice?.dueDate ?? defaultPayLaterDueDate(data.practice.timezone),
    );
    hydratedInvoice.current = key;
  }, [activeInvoice, data]);

  const refresh = async () => {
    await Promise.all([
      utils.encounters.getCloseout.invalidate({ appointmentId }),
      utils.appointments.getById.invalidate({ id: appointmentId }),
      utils.appointments.list.invalidate(),
      utils.billing.listInvoices.invalidate({
        appointmentId,
        limit: 25,
        offset: 0,
      }),
      utils.whiteboard.getActive.invalidate(),
    ]);
  };

  const saveDraft = trpc.encounters.saveDraft.useMutation();
  const saveDraftRef = useRef(saveDraft.mutateAsync);
  saveDraftRef.current = saveDraft.mutateAsync;
  const finalizeClinical = trpc.encounters.finalizeClinical.useMutation({
    onSuccess: async () => {
      conflictRef.current = false;
      setConflictRevision(null);
      setDraftSaveState("saved");
      toast.success(tr("clinicalHandoffFinalized"));
      await refresh();
    },
    onError: async (error) => {
      if ((error as { data?: { code?: string } }).data?.code === "CONFLICT") {
        conflictRef.current = true;
        try {
          const latest = await utils.encounters.getCloseout.fetch({
            appointmentId,
          });
          setConflictRevision(latest.closeout?.revision ?? 0);
        } catch {
          setConflictRevision(null);
        }
        setDraftSaveState("conflict");
      }
      toast.error(error.message);
    },
  });
  const completeVisit = trpc.encounters.completeVisit.useMutation({
    onSuccess: async () => {
      toast.success(tr("visitCompletedSafely"));
      await refresh();
    },
    onError: (error) => toast.error(error.message),
  });
  const reopenClinical = trpc.encounters.reopenClinical.useMutation({
    onSuccess: async () => {
      toast.success(
        tr("amendmentDraftStartedTheSignedHandoffRemains"),
      );
      setAmendmentReason("");
      await refresh();
    },
    onError: (error) => toast.error(error.message),
  });
  const resolveNeededFollowUp =
    trpc.encounters.resolveNeededFollowUp.useMutation({
      onSuccess: async () => {
        toast.success(tr("followUpObligationResolvedWithAttribution"));
        setFollowUpResolution("");
        setResolutionAppointmentId("");
        setResolutionNotes("");
        await refresh();
        await utils.encounters.listPendingFollowUps.invalidate();
      },
      onError: (error) => toast.error(error.message),
    });

  const canDraftClinical =
    role === "admin" || role === "veterinarian" || role === "technician";
  const canFinalizeClinical =
    data?.canFinalizeDoctorRequiredVisit === true ||
    (appointment.typeRequiresDoctor === 0 &&
      (role === "admin" || role === "technician"));
  const signedClinical =
    closeout?.status === "clinical_finalized" ||
    closeout?.status === "completed";
  const amendingClinical = Boolean(closeout?.amendmentDraft);
  const clinicalLocked = signedClinical && !amendingClinical;
  const isCompleted = closeout?.status === "completed";
  const normalizedSoapPlan = soapPlan.trim();
  const planCopyState = !copiedPlanSnapshot
    ? "available"
    : normalizedSoapPlan !== copiedPlanSnapshot.plan
      ? "plan_changed"
      : dischargeInstructions !== copiedPlanSnapshot.instructions
        ? "instructions_edited"
        : "copied";

  function copySoapPlanToOwnerInstructions() {
    if (!normalizedSoapPlan || clinicalLocked || !canDraftClinical) return;
    setDischargeInstructions(normalizedSoapPlan);
    setNoInstructionsReason("");
    setCopiedPlanSnapshot({
      plan: normalizedSoapPlan,
      instructions: normalizedSoapPlan,
    });
    toast.success(tr("planCopiedToOwnerInstructionsForReview"));
  }
  const persistCloseoutDraft = useCallback(async () => {
    if (!draftInitializedRef.current || clinicalLocked || !canDraftClinical) {
      return null;
    }
    while (true) {
      if (conflictRef.current) return null;
      if (!window.navigator.onLine) {
        setDraftSaveState("unsaved");
        return null;
      }
      if (savePromiseRef.current) {
        await savePromiseRef.current.catch(() => null);
        continue;
      }
      const fields = { ...fieldsRef.current };
      const fingerprint = clinicalDraftFingerprint(fields);
      if (fingerprint === lastSavedFingerprintRef.current) {
        return { revision: revisionRef.current };
      }
      setDraftSaveState("saving");
      const request = saveDraftRef.current({
        appointmentId,
        expectedRevision: revisionRef.current,
        diagnosisSummary: fields.diagnosisSummary || null,
        dischargeInstructions: fields.dischargeInstructions || null,
        warningSigns: fields.warningSigns || null,
        noInstructionsReason: fields.noInstructionsReason || null,
        prescriptionDisposition: fields.prescriptionDisposition || null,
        followUpDisposition: fields.followUpDisposition || null,
        followUpNotes: fields.followUpNotes || null,
        followUpAppointmentId: fields.followUpAppointmentId || null,
        followUpDueDate: fields.followUpDueDate || null,
        followUpAssignedTo: fields.followUpAssignedTo || null,
        documentationExceptionReason:
          fields.documentationExceptionReason || null,
      });
      savePromiseRef.current = request;
      try {
        const result = await request;
        revisionRef.current = result.revision;
        lastSavedFingerprintRef.current = fingerprint;
        setLastDraftSavedAt(result.updatedAt ?? new Date());
        setDraftSaveState("saved");
        await utils.encounters.getCloseout.invalidate({ appointmentId });
      } catch (error) {
        const code = (error as { data?: { code?: string } })?.data?.code;
        if (code === "CONFLICT") {
          conflictRef.current = true;
          try {
            const latest = await utils.encounters.getCloseout.fetch({
              appointmentId,
            });
            setConflictRevision(latest.closeout?.revision ?? 0);
          } catch {
            setConflictRevision(null);
          }
          setDraftSaveState("conflict");
          toast.error(
            tr("closeoutChangedInAnotherSessionYourLocal"),
          );
        } else {
          setDraftSaveState("error");
          toast.error(
            error instanceof Error
              ? error.message
              : tr("clinicalCloseoutDraftCouldNotBeSaved"),
          );
        }
        return null;
      } finally {
        if (savePromiseRef.current === request) savePromiseRef.current = null;
      }
    }
  }, [
    appointmentId,
    canDraftClinical,
    clinicalLocked,
    utils.encounters.getCloseout,
  ]);

  const closeoutNeedsLeaveGuard = useCallback(() => {
    if (!draftInitializedRef.current || clinicalLocked) return false;
    return (
      conflictRef.current ||
      savePromiseRef.current !== null ||
      clinicalDraftFingerprint(fieldsRef.current) !==
        lastSavedFingerprintRef.current
    );
  }, [clinicalLocked]);

  useEffect(() => {
    if (!draftInitializedRef.current || clinicalLocked || conflictRef.current) {
      return;
    }
    const fingerprint = clinicalDraftFingerprint(fieldsRef.current);
    if (fingerprint === lastSavedFingerprintRef.current) return;
    setDraftSaveState("unsaved");
    if (!isOnline) return;
    const timer = window.setTimeout(() => void persistCloseoutDraft(), 1_200);
    autosaveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (autosaveTimerRef.current === timer) autosaveTimerRef.current = null;
    };
  }, [
    clinicalLocked,
    diagnosisSummary,
    dischargeInstructions,
    documentationExceptionReason,
    followUpAppointmentId,
    followUpAssignedTo,
    followUpDisposition,
    followUpDueDate,
    followUpNotes,
    isOnline,
    noInstructionsReason,
    persistCloseoutDraft,
    prescriptionDisposition,
    warningSigns,
  ]);

  useEffect(() => {
    if (!isOnline || conflictRef.current || !closeoutNeedsLeaveGuard()) return;
    void persistCloseoutDraft();
  }, [closeoutNeedsLeaveGuard, isOnline, persistCloseoutDraft]);

  useUnsavedChangesGuard(
    closeoutNeedsLeaveGuard(),
    tr("finish.discardLocal"),
  );

  async function finalizeClinicalHandoff() {
    if (ownerSummaryPendingRef.current) return;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    const saved = await persistCloseoutDraft();
    if (!saved || conflictRef.current || ownerSummaryPendingRef.current || !window.navigator.onLine) return;
    const fields = { ...fieldsRef.current };
    finalizeClinical.mutate({
      appointmentId,
      expectedRevision: revisionRef.current,
      diagnosisSummary: fields.diagnosisSummary || null,
      dischargeInstructions: fields.dischargeInstructions || null,
      warningSigns: fields.warningSigns || null,
      noInstructionsReason: fields.noInstructionsReason || null,
      prescriptionDisposition: fields.prescriptionDisposition || null,
      followUpDisposition: fields.followUpDisposition || null,
      followUpNotes: fields.followUpNotes || null,
      followUpAppointmentId: fields.followUpAppointmentId || null,
      followUpDueDate: fields.followUpDueDate || null,
      followUpAssignedTo: fields.followUpAssignedTo || null,
      documentationExceptionReason: fields.documentationExceptionReason || null,
    });
  }

  const fieldsFromPayload = (
    payload: NonNullable<CloseoutQueryState["data"]>,
  ): ClinicalDraftFields => {
    const source = payload.closeout?.amendmentDraft ?? payload.closeout;
    return {
      diagnosisSummary: source?.diagnosisSummary ?? "",
      dischargeInstructions: source?.dischargeInstructions ?? "",
      warningSigns: source?.warningSigns ?? "",
      noInstructionsReason: source?.noInstructionsReason ?? "",
      prescriptionDisposition: source?.prescriptionDisposition ?? "",
      followUpDisposition: source?.followUpDisposition ?? "",
      followUpNotes: source?.followUpNotes ?? "",
      followUpAppointmentId: source?.followUpAppointmentId ?? "",
      followUpDueDate: source?.followUpDueDate ?? "",
      followUpAssignedTo: source?.followUpAssignedTo ?? "",
      documentationExceptionReason: source?.documentationExceptionReason ?? "",
    };
  };

  async function restoreServerCloseoutDraft() {
    try {
      const latest = await utils.encounters.getCloseout.fetch({
        appointmentId,
      });
      const serverFields = fieldsFromPayload(latest);
      applyClinicalFields(serverFields);
      revisionRef.current = latest.closeout?.revision ?? 0;
      lastSavedFingerprintRef.current = clinicalDraftFingerprint(serverFields);
      setLastDraftSavedAt(latest.closeout?.updatedAt ?? null);
      conflictRef.current = false;
      setConflictRevision(null);
      setDraftSaveState(latest.closeout ? "saved" : "idle");
      await utils.encounters.getCloseout.invalidate({ appointmentId });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tr("theServerCloseoutCouldNotBeLoaded"),
      );
    }
  }

  async function overwriteServerCloseoutDraft() {
    if (!window.navigator.onLine) {
      toast.error(tr("reconnectBeforeReplacingTheServerCloseoutDraft"));
      return;
    }
    try {
      const latest = await utils.encounters.getCloseout.fetch({
        appointmentId,
      });
      const serverFields = fieldsFromPayload(latest);
      revisionRef.current = latest.closeout?.revision ?? conflictRevision ?? 0;
      lastSavedFingerprintRef.current = clinicalDraftFingerprint(serverFields);
      conflictRef.current = false;
      setConflictRevision(null);
      setDraftSaveState("unsaved");
      await persistCloseoutDraft();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tr("theLocalCloseoutCouldNotReplaceThe"),
      );
    }
  }
  const clientName = [appointment.clientFirstName, appointment.clientLastName]
    .filter(Boolean)
    .join(" ");

  async function downloadDischarge() {
    if (!data || !signedClinical || amendingClinical || ownerSummaryPendingRef.current) return;
    try {
      const current = await utils.encounters.getCloseout.fetch({ appointmentId }, { staleTime: 0 });
      if (!current.closeout || current.closeout.revision !== closeout?.revision ||
          current.closeout.amendmentDraft || current.closeout.status !== closeout.status) {
        toast.error(tr("dischargeInstructionsCouldNotBeGenerated")); return;
      }
      const { ownerInstructionsPdf, loadRegularPdfFont } = await import("@/lib/pdf");
      const followUpDate = closeout?.followUpScheduledAt
        ? new Date(closeout.followUpScheduledAt).toLocaleDateString(visitLocale, {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: data.practice.timezone ?? undefined,
          })
        : closeout?.followUpDisposition === "needed" && closeout.followUpDueDate
          ? tr("finish.dueBy", { date: formatClinicDate(visitLocale, closeout.followUpDueDate) })
          : undefined;
      const instructions = closeout?.dischargeInstructions
        ? splitOwnerInstructions(closeout.dischargeInstructions)
        : [];
      const pdf = ownerInstructionsPdf({
        practiceName: data.practice.name,
        practicePhone: data.practice.phone ?? undefined,
        patientName: appointment.patientName ?? "Patient",
        species: appointment.patientSpecies ?? "",
        clientName: clientName || "Owner",
        visitDate: formatAppointmentTime(visitLocale,
          appointment.startTime,
          data.practice.timezone,
        ),
        doctorName: closeout?.clinicalFinalizerName ?? undefined,
        diagnosis: closeout?.diagnosisSummary ?? undefined,
        medications: (closeout?.medicationSnapshot ?? []).map((medication) => ({
          name: medication.medicationName,
          dosage: medication.dosage,
          frequency: medication.frequency,
          instructions: medication.instructions ?? undefined,
        })),
        instructions,
        followUpDate,
        emergencyNotes: closeout?.warningSigns ?? undefined,
      }, visitLocale, await loadRegularPdfFont());
      setPdfUrl(URL.createObjectURL(pdf.output("blob")));
    } catch {
      toast.error(tr("dischargeInstructionsCouldNotBeGenerated"));
    }
  }

  type HistoricalCloseout = NonNullable<
    typeof closeout
  >["amendmentHistory"][number];

  async function downloadHistoricalDischarge(amendment: HistoricalCloseout) {
    if (!data) return;
    try {
      const { generateDischargeInstructions } = await import("@/lib/pdf");
      const followUpDate = amendment.followUpScheduledAt
        ? new Date(amendment.followUpScheduledAt).toLocaleDateString(visitLocale, {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: data.practice.timezone ?? undefined,
          })
        : amendment.followUpDisposition === "needed" &&
            amendment.followUpDueDate
          ? tr("finish.dueBy", { date: formatClinicDate(visitLocale, amendment.followUpDueDate) })
          : undefined;
      const instructions = amendment.dischargeInstructions
        ? splitOwnerInstructions(amendment.dischargeInstructions)
        : amendment.noInstructionsReason
          ? [
              tr("noAdditionalInstructions2", { noInstructionsReason: amendment.noInstructionsReason }),
            ]
          : [];
      generateDischargeInstructions({
        practiceName: data.practice.name,
        practicePhone: data.practice.phone ?? undefined,
        patientName: appointment.patientName ?? "Patient",
        species: appointment.patientSpecies ?? "",
        clientName: clientName || "Owner",
        visitDate: formatAppointmentTime(visitLocale,
          appointment.startTime,
          data.practice.timezone,
        ),
        doctorName: amendment.clinicalFinalizerName,
        diagnosis: amendment.diagnosisSummary ?? undefined,
        medications: amendment.medicationSnapshot.map((medication) => ({
          name: medication.medicationName,
          dosage: medication.dosage,
          frequency: medication.frequency,
          instructions: medication.instructions ?? undefined,
        })),
        instructions,
        followUpDate,
        followUpNotes: amendment.followUpNotes ?? undefined,
        emergencyNotes: amendment.warningSigns ?? undefined,
      }).save(
        `discharge_${(appointment.patientName ?? "patient").replace(/\s+/g, "_")}_revision_${amendment.priorRevision}.pdf`,
      );
      toast.success(tr("dischargeRevisionDownloaded", { priorRevision: String(amendment.priorRevision) }));
    } catch {
      toast.error(tr("priorDischargeInstructionsCouldNotBeGenerated"));
    }
  }

  if (closeoutQuery.isLoading) {
    return (
      <Card id="visit-closeout">
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {tr("loadingCloseoutReadiness")}
        </CardContent>
      </Card>
    );
  }
  if (closeoutQuery.error || !data) {
    return (
      <Card id="visit-closeout" className="border-destructive">
        <CardHeader>
          <CardTitle>{tr("visitCloseoutUnavailable")}</CardTitle>
          <CardDescription className="text-destructive">
            {closeoutQuery.error?.message ??
              tr("readinessCouldNotBeVerifiedTheVisit")}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const compactPendingActions = isCompleted
    ? []
    : !signedClinical
      ? [
          appointment.status !== "in_exam" && !amendingClinical
            ? tr("finish.start")
            : null,
          data.soapDraft
            ? tr("finish.soapDraft")
            : data.linkedSoapCount === 0 && !documentationExceptionReason.trim()
              ? tr("finish.linkSoap")
              : null,
          !dischargeInstructions.trim() && !noInstructionsReason.trim()
            ? tr("finish.home")
            : null,
          !prescriptionDisposition
            ? tr("finish.rx")
            : data.activeMedications.length > 0 &&
                prescriptionDisposition !== "prescribed"
              ? tr("finish.rxInclude")
              : data.activeMedications.length === 0 &&
                  prescriptionDisposition !== "not_needed"
                ? tr("noPrescriptionNeeded")
                : null,
          !followUpDisposition
            ? tr("finish.follow")
            : followUpDisposition === "scheduled" && !followUpAppointmentId
              ? tr("finish.followPick")
              : followUpDisposition === "needed" &&
                  (!followUpDueDate || !followUpAssignedTo)
                ? [tr("finish.followDate"), tr("finish.followWho")].join(" ")
                : null,
        ].filter((action): action is string => Boolean(action))
      : [
          !chargeDisposition ? tr("billingDisposition") : null,
          !handoffMethod ? tr("ownerHandoff") : null,
        ].filter((action): action is string => Boolean(action));

  if (compact && !compactExpanded) {
    return (
      <Card id="visit-closeout" className="scroll-mt-4" tabIndex={-1}>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>{tr("finishFieldVisit")}</CardTitle>
              <CardDescription>
                {tr("reviewOnlyTheClinicalBillingOrOwner")}
              </CardDescription>
            </div>
            <Badge variant={isCompleted ? "success" : "outline"}>
              {isCompleted
                ? tr("completed")
                : signedClinical
                  ? tr("clinicalInstructionsSigned")
                  : closeout
                    ? tr("draftSaved")
                    : tr("readyForReview")}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {compactPendingActions.length > 0 ? (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-sm font-medium">
                {tr("pendingDecisions", { count: compactPendingActions.length })}
              </p>
              <ul className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
                {compactPendingActions.map((action) => (
                  <li key={action} className="flex items-start gap-2">
                    <span aria-hidden="true">•</span>
                    <span>{action}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
              {isCompleted
                ? tr("theFieldVisitHasADurableClinical")
                : tr("visibleFieldDecisionsAreCompleteReviewThe")}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-sm text-muted-foreground">
              {tr("sOAPPerformedWorkReconciliationAndPaymentControls")}
            </p>
            <Button type="button" onClick={() => setCompactExpanded(true)}>
              <ClipboardCheck className="mr-2 h-4 w-4" />
              {isCompleted ? tr("viewCloseout") : tr("reviewAndFinish")}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card id="visit-closeout" className="scroll-mt-4" tabIndex={-1}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>
              {compact ? tr("finishFieldVisit") : tr("visitCloseout")}
            </CardTitle>
            {!isCompleted && (
              <CardDescription>
                {compact
                  ? tr("resolveTheRemainingOwnerClinicalAndBilling")
                  : tr("finalizeClinicalInstructionsThenVerifyBillingAnd")}
              </CardDescription>
            )}
          </div>
          <Badge variant={isCompleted ? "success" : "outline"}>
            {amendingClinical
              ? isCompleted
                ? tr("completedAmendmentDraft")
                : tr("signedAmendmentDraft")
              : isCompleted
                ? tr("completed")
                : clinicalLocked
                  ? tr("clinicalHandoffFinalized")
                  : closeout
                    ? tr("draftSaved")
                    : tr("notStarted")}
          </Badge>
          {compact ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCompactExpanded(false)}
            >
              {tr("collapse")}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-3">
          <ReadinessTile
            label={tr("clinicalNote")}
            value={
              data.soapDraft
                ? tr("draftRevision", { revision: String(data.soapDraft.revision) })
                : data.linkedSoapCount > 0
                  ? tr("linkedNotes", { count: data.linkedSoapCount })
                  : closeout?.documentationExceptionReason
                    ? tr("noteException")
                    : data.missingSoapReplacement
                      ? tr("replacementRequired")
                      : tr("missingNote")
            }
          />
          <ReadinessTile
            label={tr("visitMedications")}
            value={
              data.activeMedications.length > 0
                ? tr("linkedPrescriptions", { count: data.activeMedications.length })
                : tr("noLinkedPrescriptions")
            }
          />
          <ReadinessTile
            label={tr("billing")}
            value={
              activeInvoice
                ? tr("invoiceLines", { status: tr("invoiceStatus", { status: activeInvoice.status }), count: activeInvoice.itemCount })
                : tr("noActiveInvoiceLabel")
            }
          />
        </div>

        {assistantDocumentPending && <p role="status" className="rounded border border-amber-500 p-3 text-sm">{assistantTr("docPendingNotice")}</p>}
        {!clinicalLocked ? (
          appointment.status !== "in_exam" && !amendingClinical ? (
            <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              {tr("checkThePatientInAndStartThe")}
            </div>
          ) : canDraftClinical ? (
            <>
            {(role === "admin" || role === "veterinarian") && appointment.patientId && data.linkedSoapCount === 1 && <OwnerSummaryDraft appointmentId={appointmentId} patientId={appointment.patientId} instructions={dischargeInstructions} onPendingChange={onOwnerSummaryPendingChange} onApply={value => { setDischargeInstructions(value); setNoInstructionsReason(""); }} />}
            <ClinicalCloseoutForm
              patientName={appointment.patientName}
              onRefreshAppointments={() => {
                void utils.encounters.getCloseout.invalidate({ appointmentId });
              }}
              diagnosisSummary={diagnosisSummary}
              setDiagnosisSummary={setDiagnosisSummary}
              dischargeInstructions={dischargeInstructions}
              setDischargeInstructions={setDischargeInstructions}
              warningSigns={warningSigns}
              setWarningSigns={setWarningSigns}
              noInstructionsReason={noInstructionsReason}
              setNoInstructionsReason={setNoInstructionsReason}
              prescriptionDisposition={prescriptionDisposition}
              setPrescriptionDisposition={setPrescriptionDisposition}
              followUpDisposition={followUpDisposition}
              setFollowUpDisposition={setFollowUpDisposition}
              followUpNotes={followUpNotes}
              setFollowUpNotes={setFollowUpNotes}
              followUpAppointmentId={followUpAppointmentId}
              setFollowUpAppointmentId={setFollowUpAppointmentId}
              followUpDueDate={followUpDueDate}
              setFollowUpDueDate={setFollowUpDueDate}
              followUpAssignedTo={followUpAssignedTo}
              setFollowUpAssignedTo={setFollowUpAssignedTo}
              documentationExceptionReason={documentationExceptionReason}
              setDocumentationExceptionReason={setDocumentationExceptionReason}
              compact={compact}
              soapPlan={soapPlan}
              planCopyState={planCopyState}
              onCopySoapPlan={copySoapPlanToOwnerInstructions}
              linkedSoapCount={data.linkedSoapCount}
              missingSoapReplacement={data.missingSoapReplacement}
              soapReplacementHref={
                data.missingSoapReplacement
                  ? `/records/replace-soap/${appointment.patientId}?sourceNoteId=${data.missingSoapReplacement.sourceNoteId}&return=patient`
                  : null
              }
              soapDraft={data.soapDraft}
              soapDraftHref={`/records/new-soap/${appointment.patientId}?appointmentId=${appointmentId}`}
              linkedMedicationCount={data.activeMedications.length}
              followUpAppointments={data.followUpAppointments}
              followUpAssignees={data.followUpAssignees}
              timeZone={data.practice.timezone}
              isAmendment={amendingClinical}
              saveState={draftSaveState}
              lastSavedAt={lastDraftSavedAt}
              isOnline={isOnline}
              isSaving={saveDraft.isPending || finalizeClinical.isPending}
              isFinalizing={finalizeClinical.isPending}
              canFinalize={canFinalizeClinical}
              pendingOwnerSummary={ownerSummaryPending}
              onSave={() => void persistCloseoutDraft()}
              onUseServer={() => void restoreServerCloseoutDraft()}
              onOverwrite={() => void overwriteServerCloseoutDraft()}
              onFinalize={() => void finalizeClinicalHandoff()}
            />
            </>
          ) : (
            <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              {tr("yourRoleCannotPrepareClinicalCloseoutInstructions")}
            </div>
          )
        ) : null}

        {signedClinical ? (
          <div className="space-y-3 rounded-md border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-medium">{tr("text1ClinicalHandoffFinalized")}</h3>
                <p className="text-sm text-muted-foreground">
                  {tr("visitMedicationCount", { count: closeout?.medicationSnapshot.length ?? 0 })} ·{" "}
                  {closeout?.followUpDisposition && tr(({none:"noFollowUpNeeded", needed:"neededNotScheduledYet", scheduled:"alreadyScheduled"} as const)[closeout.followUpDisposition])}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={downloadDischarge}>
                <Download className="mr-2 h-4 w-4" />
                {tr("downloadDischarge")}
              </Button>
            </div>
            {pdfUrl && clinicalLocked && <div className="space-y-2">
              <iframe className="h-[65vh] w-full" src={pdfUrl} title={tr("downloadDischarge")} />
              <a className="underline" href={pdfUrl} download="discharge.pdf">PDF ↓</a>
              <button type="button" className="ml-4" onClick={() => setPdfUrl(null)}>×</button>
            </div>}
            <dl className="grid gap-3 rounded-md border border-border bg-background p-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {tr("finalizedBy")}
                </dt>
                <dd className="mt-1">
                  {closeout?.clinicalFinalizerName ?? tr("unknownClinician")}
                  {closeout?.clinicalFinalizedAt
                    ? ` · ${formatAppointmentTime(visitLocale,
                        closeout.clinicalFinalizedAt,
                        data.practice.timezone,
                      )}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {tr("followUp")}
                </dt>
                <dd className="mt-1">
                  {closeout?.followUpDisposition === "scheduled" &&
                  closeout.followUpScheduledAt
                    ? `${tr("finish.st_scheduled")} · ${formatAppointmentTime(visitLocale,
                        closeout.followUpScheduledAt,
                        data.practice.timezone,
                      )}`
                    : closeout?.followUpDisposition === "needed" &&
                        closeout.followUpDueDate
                      ? tr("neededByAssignedTo", { value: String(formatClinicDate(visitLocale, closeout.followUpDueDate)), value2: String(closeout.followUpAssigneeName ?? tr("clinicTeam")) })
                      : tr("noFollowUpNeeded")}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {tr("diagnosisOrVisitSummary")}
                </dt>
                <dd className="mt-1 whitespace-pre-wrap">
                  {closeout?.diagnosisSummary || tr("notRecorded")}
                </dd>
              </div>
            </dl>
            <div className="space-y-2">
              <h4 className="text-sm font-medium">{tr("medications")}</h4>
              {closeout?.medicationSnapshot.length ? (
                <ul className="space-y-2">
                  {closeout.medicationSnapshot.map((medication) => (
                    <li
                      key={medication.prescriptionId}
                      className="rounded-md border border-border bg-background p-3 text-sm"
                    >
                      <p className="font-medium">{medication.medicationName}</p>
                      <p className="text-muted-foreground">
                        {medication.dosage} · {medication.frequency}
                        {medication.quantity
                          ? tr("quantity", { quantity: String(medication.quantity) })
                          : ""}
                      </p>
                      {medication.instructions ? (
                        <p className="mt-1 whitespace-pre-wrap">
                          {medication.instructions}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {tr("noVisitMedications")}
                </p>
              )}
            </div>
            <div className="space-y-3 rounded-md border border-border bg-background p-3 text-sm">
              <div>
                <h4 className="font-medium">{tr("homeCare")}</h4>
                {closeout?.dischargeInstructions ? (
                  <p className="mt-1 whitespace-pre-wrap">
                    {closeout.dischargeInstructions}
                  </p>
                ) : (
                  <p className="mt-1 text-muted-foreground">
                    {tr("noAdditionalInstructions")} {closeout?.noInstructionsReason}
                  </p>
                )}
              </div>
              {closeout?.warningSigns ? (
                <div>
                  <h4 className="font-medium">
                    {tr("warningSignsAndWhenToCall")}
                  </h4>
                  <p className="mt-1 whitespace-pre-wrap">
                    {closeout.warningSigns}
                  </p>
                </div>
              ) : null}
              {closeout?.followUpNotes ? (
                <div>
                  <h4 className="font-medium">{tr("followUpNotes")}</h4>
                  <p className="mt-1 whitespace-pre-wrap">
                    {closeout.followUpNotes}
                  </p>
                </div>
              ) : null}
            </div>
            {closeout?.amendmentHistory.length ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">
                  {tr("priorFinalizedVersions")}{closeout.amendmentHistory.length})
                </p>
                {closeout.amendmentHistory.map((amendment) => (
                  <details
                    key={`${amendment.priorRevision}:${amendment.reopenedAt}`}
                    className="rounded-md border border-border bg-background p-3 text-sm"
                  >
                    <summary className="cursor-pointer font-medium">
                      {tr("revision")} {amendment.priorRevision} · {amendment.reason}
                    </summary>
                    <div className="mt-3 space-y-2 text-muted-foreground">
                      <p>
                        {tr("amendmentHistory", {
                          finalizer: amendment.clinicalFinalizerName,
                          finalized: formatAppointmentTime(visitLocale, amendment.clinicalFinalizedAt, data.practice.timezone),
                          editor: amendment.reopenedByName,
                          reopened: formatAppointmentTime(visitLocale, amendment.reopenedAt, data.practice.timezone),
                        })}
                      </p>
                      <p className="whitespace-pre-wrap">
                        {amendment.dischargeInstructions ||
                          tr("noAdditionalInstructions2", { noInstructionsReason: String(amendment.noInstructionsReason) })}
                      </p>
                      {amendment.diagnosisSummary ? (
                        <p className="whitespace-pre-wrap">
                          <span className="font-medium text-foreground">
                            {tr("visitSummary")}
                          </span>
                          {amendment.diagnosisSummary}
                        </p>
                      ) : null}
                      {amendment.warningSigns ? (
                        <p className="whitespace-pre-wrap">
                          <span className="font-medium text-foreground">
                            {tr("warningSigns")}
                          </span>
                          {amendment.warningSigns}
                        </p>
                      ) : null}
                      <p>
                        <span className="font-medium text-foreground">
                          {tr("followUp2")}
                        </span>
                        {amendment.followUpDisposition === "scheduled" &&
                        amendment.followUpScheduledAt
                          ? formatAppointmentTime(visitLocale,
                              amendment.followUpScheduledAt,
                              data.practice.timezone,
                            )
                          : amendment.followUpDisposition === "needed" &&
                              amendment.followUpDueDate
                            ? tr("neededByAssignedTo", { value: String(formatClinicDate(visitLocale, amendment.followUpDueDate)), value2: String(amendment.followUpAssigneeName ?? tr("clinicTeam")) })
                            : tr("noneNeeded")}
                        {amendment.followUpNotes
                          ? ` · ${amendment.followUpNotes}`
                          : ""}
                      </p>
                      {amendment.medicationSnapshot.length ? (
                        <ul className="list-disc pl-5">
                          {amendment.medicationSnapshot.map((medication) => (
                            <li key={medication.prescriptionId}>
                              {medication.medicationName} · {medication.dosage}{" "}
                              · {medication.frequency}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => downloadHistoricalDischarge(amendment)}
                      >
                        <Download className="mr-2 h-4 w-4" />
                        {tr("downloadRevision")} {amendment.priorRevision}
                      </Button>
                    </div>
                  </details>
                ))}
              </div>
            ) : null}
            {(role === "admin" || role === "veterinarian") &&
            !amendingClinical ? (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
                <label
                  className="text-sm font-medium"
                  htmlFor="closeout-amendment-reason"
                >
                  {tr("createAnAttributedCorrection")}
                </label>
                <Input
                  id="closeout-amendment-reason"
                  value={amendmentReason}
                  onChange={(event) => setAmendmentReason(event.target.value)}
                  placeholder={tr("reasonThisSignedHandoffNeedsCorrection")}
                />
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      amendmentReason.trim().length < 5 ||
                      reopenClinical.isPending
                    }
                    onClick={() =>
                      reopenClinical.mutate({
                        appointmentId,
                        expectedRevision: closeout!.revision,
                        reason: amendmentReason,
                      })
                    }
                  >
                    {reopenClinical.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 h-4 w-4" />
                    )}
                    {tr("startAmendment")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {signedClinical && closeout?.followUpDisposition === "needed" ? (
          <FollowUpResolutionPanel
            dueDate={closeout.followUpDueDate}
            assigneeName={closeout.followUpAssigneeName}
            resolution={closeout.followUpResolution}
            resolutionNotes={closeout.followUpResolutionNotes}
            resolutionScheduledAt={closeout.followUpResolutionScheduledAt}
            resolvedAt={closeout.followUpResolvedAt}
            resolverName={closeout.followUpResolverName}
            selectedResolution={followUpResolution}
            setSelectedResolution={setFollowUpResolution}
            resolutionAppointmentId={resolutionAppointmentId}
            setResolutionAppointmentId={setResolutionAppointmentId}
            notes={resolutionNotes}
            setNotes={setResolutionNotes}
            followUpAppointments={data.followUpAppointments}
            timeZone={data.practice.timezone}
            canResolve={canManageVisit(role)}
            isPending={resolveNeededFollowUp.isPending}
            onResolve={() => {
              if (!followUpResolution || !closeout) return;
              resolveNeededFollowUp.mutate({
                appointmentId,
                expectedRevision: closeout.revision,
                resolution: followUpResolution,
                resolutionAppointmentId:
                  followUpResolution === "scheduled"
                    ? resolutionAppointmentId || null
                    : null,
                notes: resolutionNotes || null,
              });
            }}
          />
        ) : null}

        {clinicalLocked && !isCompleted && canManageVisit(role) ? (
          <OperationalCloseoutForm
            activeInvoice={activeInvoice}
            canWaiveCharges={canManageBilling(role)}
            chargeDisposition={chargeDisposition}
            setChargeDisposition={setChargeDisposition}
            invoiceDueDate={invoiceDueDate}
            setInvoiceDueDate={setInvoiceDueDate}
            minimumDueDate={formatDateInputForTimeZone(
              new Date(),
              data.practice.timezone,
            )}
            noChargeReason={noChargeReason}
            setNoChargeReason={setNoChargeReason}
            handoffMethod={handoffMethod}
            setHandoffMethod={setHandoffMethod}
            isPending={completeVisit.isPending || invoicesQuery.isLoading}
            onDownload={downloadDischarge}
            onComplete={() => {
              if (!chargeDisposition || !handoffMethod || !closeout) return;
              completeVisit.mutate({
                appointmentId,
                expectedRevision: closeout.revision,
                chargeDisposition,
                noChargeReason:
                  chargeDisposition === "no_charge"
                    ? noChargeReason || null
                    : null,
                invoiceDueDate:
                  chargeDisposition === "accounts_receivable"
                    ? invoiceDueDate
                    : null,
                handoffMethod,
              });
            }}
          />
        ) : null}

        {isCompleted ? (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
            <p className="font-medium">
              {tr("visitCompletedWithADurableCloseout")}
            </p>
            <p className="mt-1 text-muted-foreground">
              {closeout?.chargeDisposition && <span className="block">{tr("billing2")} · {tr(({paid: "finish.paid", accounts_receivable: "finish.later", no_charge: "finish.free"} as const)[closeout.chargeDisposition])}</span>}
              {closeout?.handoffMethod && <span className="block">{tr("ownerHandoff2")} · {tr(({print: "finish.print", verbal: "finish.verbal", declined: "finish.declined"} as const)[closeout.handoffMethod])}</span>}
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReadinessTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-sm font-medium">{value}</p>
    </div>
  );
}

type ClinicalCloseoutFormProps = {
  onRefreshAppointments: () => void;
  patientName: string | null;
  diagnosisSummary: string;
  setDiagnosisSummary: (value: string) => void;
  dischargeInstructions: string;
  setDischargeInstructions: (value: string) => void;
  warningSigns: string;
  setWarningSigns: (value: string) => void;
  noInstructionsReason: string;
  setNoInstructionsReason: (value: string) => void;
  prescriptionDisposition: "" | "prescribed" | "not_needed";
  setPrescriptionDisposition: (value: "" | "prescribed" | "not_needed") => void;
  followUpDisposition: "" | "none" | "needed" | "scheduled";
  setFollowUpDisposition: (value: "" | "none" | "needed" | "scheduled") => void;
  followUpNotes: string;
  setFollowUpNotes: (value: string) => void;
  followUpAppointmentId: string;
  setFollowUpAppointmentId: (value: string) => void;
  followUpDueDate: string;
  setFollowUpDueDate: (value: string) => void;
  followUpAssignedTo: string;
  setFollowUpAssignedTo: (value: string) => void;
  documentationExceptionReason: string;
  setDocumentationExceptionReason: (value: string) => void;
  compact: boolean;
  soapPlan: string;
  planCopyState:
    | "available"
    | "copied"
    | "instructions_edited"
    | "plan_changed";
  onCopySoapPlan: () => void;
  linkedSoapCount: number;
  missingSoapReplacement: { sourceNoteId: string } | null;
  soapReplacementHref: string | null;
  soapDraft: {
    revision: number;
    authorName: string;
    updatedAt: Date | string;
  } | null;
  soapDraftHref: string;
  linkedMedicationCount: number;
  followUpAppointments: Array<{ id: string; startTime: Date | string }>;
  followUpAssignees: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
  }>;
  timeZone?: string | null;
  isAmendment: boolean;
  saveState: "idle" | "unsaved" | "saving" | "saved" | "error" | "conflict";
  lastSavedAt: Date | null;
  isOnline: boolean;
  isSaving: boolean;
  isFinalizing: boolean;
  canFinalize: boolean;
  pendingOwnerSummary: boolean;
  onSave: () => void;
  onUseServer: () => void;
  onOverwrite: () => void;
  onFinalize: () => void;
};

function ClinicalCloseoutForm(props: ClinicalCloseoutFormProps) {
  const roles = useTranslations("sidebar.roles");
  const tr = useTranslations("encountersAppointmentId");
  const visitLocale = useLocale();
  const finalizationIssues = [
    props.soapDraft
      ? tr("finish.soapDraft")
      : null,
    !props.dischargeInstructions.trim() && !props.noInstructionsReason.trim()
      ? tr("finish.home")
      : null,
    !props.prescriptionDisposition
      ? tr("finish.rx")
      : props.linkedMedicationCount > 0 &&
          props.prescriptionDisposition !== "prescribed"
        ? tr("finish.rxInclude")
        : props.linkedMedicationCount === 0 &&
            props.prescriptionDisposition !== "not_needed"
          ? tr("finish.rxMissing")
          : null,
    !props.followUpDisposition
      ? tr("finish.follow")
      : props.followUpDisposition === "scheduled" &&
          !props.followUpAppointmentId
        ? tr("finish.followPick")
        : props.followUpDisposition === "needed" && !props.followUpDueDate
          ? tr("finish.followDate")
          : props.followUpDisposition === "needed" && !props.followUpAssignedTo
            ? tr("finish.followWho")
            : null,
    props.linkedSoapCount === 0 && !props.documentationExceptionReason.trim()
      ? tr("finish.linkSoap")
      : null,
  ].filter((issue): issue is string => Boolean(issue));
  const canFinalizeNow =
    props.canFinalize &&
    !props.pendingOwnerSummary &&
    props.isOnline &&
    props.saveState !== "conflict" &&
    finalizationIssues.length === 0 &&
    !props.isSaving;
  const saveStatus = !props.isOnline
    ? tr("offlineDraft")
    : props.saveState === "saving"
      ? tr("finish.savingDraft")
      : props.saveState === "saved"
        ? [tr("finish.savedDraft"), props.lastSavedAt?.toLocaleTimeString(visitLocale, { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" · ")
        : props.saveState === "error"
          ? tr("finish.saveFailed")
          : props.saveState === "conflict"
            ? tr("finish.conflictDraft")
            : props.saveState === "unsaved"
              ? tr("finish.pendingDraft")
              : tr("finish.restoreDraft");
  const diagnosisField = (
    <div>
      <label className="text-sm font-medium" htmlFor="closeout-diagnosis">
        {tr("diagnosisOrVisitSummary")}{" "}
        <span className="text-muted-foreground">{tr("optional")}</span>
      </label>
      <Textarea
        id="closeout-diagnosis"
        value={props.diagnosisSummary}
        onChange={(event) => props.setDiagnosisSummary(event.target.value)}
        rows={3}
        className="mt-1"
      />
    </div>
  );

  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <div>
        <h3 className="font-medium">
          1. {props.compact ? tr("fieldOwnerHandoff") : tr("clinicalOwnerHandoff")}
          {props.isAmendment ? tr("amendment") : ""}
        </h3>
        <p className="text-sm text-muted-foreground">
          {props.isAmendment
            ? tr("theCurrentSignedDischargeRemainsActiveUntil")
            : props.compact
              ? tr("completeOnlyTheOutstandingOwnerFacingDecisions")
              : tr("finalizedContentBecomesTheDurableDischargeRecord")}
        </p>
      </div>
      <div
        className={`rounded-md border px-3 py-2 text-xs ${
          !props.isOnline || props.saveState === "error"
            ? "border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100"
            : props.saveState === "conflict"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-border bg-muted/20 text-muted-foreground"
        }`}
        role="status"
        aria-live="polite"
      >
        {saveStatus}
      </div>
      {props.saveState === "conflict" ? (
        <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-sm font-medium">{tr("chooseWhichCloseoutToKeep")}</p>
          <p className="text-xs text-muted-foreground">
            {tr("useTheNewestServerVersionOrDeliberately")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={props.onUseServer}
            >
              {tr("useServerVersion")}
            </Button>
            <Button type="button" size="sm" onClick={props.onOverwrite}>
              {tr("overwriteWithLocalVersion")}
            </Button>
          </div>
        </div>
      ) : null}
      {!props.compact ? diagnosisField : null}
      <div>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <label
              className="text-sm font-medium"
              htmlFor="closeout-instructions"
            >
              {tr("homeCareInstructions")} <span aria-hidden="true">*</span>
            </label>
            <p className="text-xs text-muted-foreground">
              {tr("internalSOAPContentIsNeverAddedAutomatically")}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!props.soapPlan.trim() || props.isSaving}
            onClick={props.onCopySoapPlan}
          >
            <Copy className="mr-2 h-4 w-4" />
            {tr("copyFromPlan")}
          </Button>
        </div>
        <div
          className={`mt-2 rounded-md border px-3 py-2 text-xs ${
            props.planCopyState === "copied" ||
            props.planCopyState === "plan_changed"
              ? "border-amber-500/40 bg-amber-500/10"
              : props.planCopyState === "instructions_edited"
                ? "border-emerald-500/40 bg-emerald-500/10"
                : "border-border bg-muted/20 text-muted-foreground"
          }`}
          role="status"
          aria-live="polite"
        >
          {props.planCopyState === "copied"
            ? tr("copiedFromTheCurrentPlanReviewAnd")
            : props.planCopyState === "instructions_edited"
              ? tr("ownerInstructionsWereEditedAfterThePlan")
              : props.planCopyState === "plan_changed"
                ? tr("theSOAPPlanChangedAfterTheLast")
                : props.soapPlan.trim()
                  ? tr("theCurrentPlanIsAvailableExistingOwner")
                  : tr("addOrLoadASOAPPlanBefore")}
        </div>
        <Textarea
          id="closeout-instructions"
          value={props.dischargeInstructions}
          onChange={(event) => {
            props.setDischargeInstructions(event.target.value);
            if (event.target.value) props.setNoInstructionsReason("");
          }}
          rows={5}
          className="mt-1"
          placeholder={tr("medicationAdministrationDietActivityWoundCareOr")}
        />
      </div>
      <div>
        <label
          className="text-sm font-medium"
          htmlFor="closeout-no-instructions"
        >
          {tr("ifNoneClinicalReason")} <span aria-hidden="true">*</span>
        </label>
        <Input
          id="closeout-no-instructions"
          value={props.noInstructionsReason}
          onChange={(event) => {
            props.setNoInstructionsReason(event.target.value);
            if (event.target.value) props.setDischargeInstructions("");
          }}
          className="mt-1"
          placeholder={tr("exampleNoAdditionalHomeCareNeededFor")}
        />
      </div>
      <div>
        <label className="text-sm font-medium" htmlFor="closeout-warning-signs">
          {tr("warningSignsAndWhenToCall")}{" "}
          <span className="text-muted-foreground">{tr("optional")}</span>
        </label>
        <Textarea
          id="closeout-warning-signs"
          value={props.warningSigns}
          onChange={(event) => props.setWarningSigns(event.target.value)}
          rows={3}
          className="mt-1"
        />
      </div>
      {props.compact ? diagnosisField : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            className="text-sm font-medium"
            htmlFor="closeout-prescriptions"
          >
            {tr("prescriptions")} <span aria-hidden="true">*</span>
          </label>
          <select
            id="closeout-prescriptions"
            value={props.prescriptionDisposition}
            onChange={(event) =>
              props.setPrescriptionDisposition(
                event.target.value as typeof props.prescriptionDisposition,
              )
            }
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{tr("choose")}</option>
            <option
              value="prescribed"
              disabled={props.linkedMedicationCount === 0}
            >
              {tr("prescriptionCreatedForThisVisit")}
            </option>
            <option
              value="not_needed"
              disabled={props.linkedMedicationCount > 0}
            >
              {tr("noPrescriptionNeeded")}
            </option>
          </select>
        </div>
        <div>
          <label className="text-sm font-medium" htmlFor="closeout-follow-up">
            {tr("followUp")} <span aria-hidden="true">*</span>
          </label>
          <select
            id="closeout-follow-up"
            value={props.followUpDisposition}
            onChange={(event) => {
              const next = event.target
                .value as typeof props.followUpDisposition;
              props.setFollowUpDisposition(next);
              if (next !== "scheduled") props.setFollowUpAppointmentId("");
              if (next !== "needed") {
                props.setFollowUpDueDate("");
                props.setFollowUpAssignedTo("");
              }
            }}
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{tr("choose")}</option>
            <option value="none">{tr("noFollowUpNeeded")}</option>
            <option value="needed">{tr("neededNotScheduledYet")}</option>
            <option value="scheduled">{tr("alreadyScheduled")}</option>
          </select>
        </div>
      </div>
      {props.followUpDisposition === "scheduled" ? (
        <div>
          <label
            className="text-sm font-medium"
            htmlFor="closeout-follow-up-appointment"
          >
            {tr("scheduledAppointment")}
          </label>
          <select
            id="closeout-follow-up-appointment"
            value={props.followUpAppointmentId}
            onChange={(event) =>
              props.setFollowUpAppointmentId(event.target.value)
            }
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{tr("choose")}</option>
            {props.followUpAppointments.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {formatAppointmentTime(visitLocale, candidate.startTime, props.timeZone)}
              </option>
            ))}
          </select>
          <Button variant="outline" size="sm" className="mt-2" asChild>
            <Link
              href={`/schedule?patient=${encodeURIComponent(props.patientName ?? "")}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {tr("scheduleFollowUpOpensNewTab")}
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2 ml-2"
            onClick={props.onRefreshAppointments}
          >
            {tr("refreshAppointments")}
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("createTheAppointmentThenRefreshAppointmentsHere")}
          </p>
          {props.followUpAppointments.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {tr("noFutureAppointmentIsScheduledSaveThis")}
            </p>
          ) : null}
        </div>
      ) : null}
      {props.followUpDisposition === "needed" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              className="text-sm font-medium"
              htmlFor="closeout-follow-up-due-date"
            >
              {tr("followUpDueDate")} <span aria-hidden="true">*</span>
            </label>
            <Input
              id="closeout-follow-up-due-date"
              type="date"
              value={props.followUpDueDate}
              onChange={(event) => props.setFollowUpDueDate(event.target.value)}
              className="mt-1"
            />
          </div>
          <div>
            <label
              className="text-sm font-medium"
              htmlFor="closeout-follow-up-assignee"
            >
              {tr("accountableStaffOwner")} <span aria-hidden="true">*</span>
            </label>
            <select
              id="closeout-follow-up-assignee"
              value={props.followUpAssignedTo}
              onChange={(event) =>
                props.setFollowUpAssignedTo(event.target.value)
              }
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">{tr("choose")}</option>
              {props.followUpAssignees.map((assignee) => (
                <option key={assignee.id} value={assignee.id}>
                  {assignee.name || assignee.email} ·{" "}
                  {isUserRole(assignee.role) ? roles(assignee.role) : assignee.role}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}
      {props.followUpDisposition && props.followUpDisposition !== "none" ? (
        <div>
          <label
            className="text-sm font-medium"
            htmlFor="closeout-follow-up-notes"
          >
            {tr("followUpNotes")}{" "}
            <span className="text-muted-foreground">{tr("optional")}</span>
          </label>
          <Textarea
            id="closeout-follow-up-notes"
            value={props.followUpNotes}
            onChange={(event) => props.setFollowUpNotes(event.target.value)}
            rows={2}
            className="mt-1"
          />
        </div>
      ) : null}
      {props.soapDraft ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">{tr("sOAPDraftInProgress")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("unsignedRevision", { revision: String(props.soapDraft.revision) })}
          </p>
          <Button className="mt-3" size="sm" variant="outline" asChild>
            <a href={props.soapDraftHref}>
              <FileText className="mr-2 h-4 w-4" />
              {tr("resumeSOAPDraft")}
            </a>
          </Button>
        </div>
      ) : props.missingSoapReplacement ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">{tr("theSignedSOAPWasVoided")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("createAnAttributedReplacementToKeepCurrent")}
          </p>
          <Button className="mt-3" size="sm" asChild>
            <Link href={props.soapReplacementHref ?? props.soapDraftHref}>
              <FileText className="mr-2 h-4 w-4" />
              {tr("createSignedReplacement")}
            </Link>
          </Button>
          <Input
            aria-label={tr("sOAPDocumentationException")}
            value={props.documentationExceptionReason}
            onChange={(event) =>
              props.setDocumentationExceptionReason(event.target.value)
            }
            className="mt-3"
            placeholder={tr("whyAReplacementSOAPIsNotRequired")}
          />
        </div>
      ) : props.linkedSoapCount === 0 ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">{tr("noSOAPNoteIsLinked")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("linkASOAPNoteOrDocumentThe")}
          </p>
          <Input
            aria-label={tr("sOAPDocumentationException")}
            value={props.documentationExceptionReason}
            onChange={(event) =>
              props.setDocumentationExceptionReason(event.target.value)
            }
            className="mt-2"
            placeholder={tr("whyASOAPNoteIsNotRequired")}
          />
        </div>
      ) : null}
      {finalizationIssues.length > 0 ? (
        <div
          className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3"
          role="status"
        >
          <p className="text-sm font-medium">{tr("beforeFinalizing")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {finalizationIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          disabled={
            props.isSaving || !props.isOnline || props.saveState === "conflict"
          }
          onClick={props.onSave}
        >
          <Save className="mr-2 h-4 w-4" />
          {tr("saveDraft")}
        </Button>
        <Button disabled={!canFinalizeNow} onClick={props.onFinalize}>
          {props.isFinalizing ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <ClipboardCheck className="mr-2 h-4 w-4" />
          )}
          {tr("finalizeClinicalHandoff")}
        </Button>
      </div>
      {!props.canFinalize ? (
        <p className="text-right text-xs text-muted-foreground">
          {tr("aVeterinarianMustFinalizeDoctorRequiredVisit")}
        </p>
      ) : null}
    </div>
  );
}

function FollowUpResolutionPanel({
  dueDate,
  assigneeName,
  resolution,
  resolutionNotes,
  resolutionScheduledAt,
  resolvedAt,
  resolverName,
  selectedResolution,
  setSelectedResolution,
  resolutionAppointmentId,
  setResolutionAppointmentId,
  notes,
  setNotes,
  followUpAppointments,
  timeZone,
  canResolve,
  isPending,
  onResolve,
}: {
  dueDate: string | null;
  assigneeName: string | null;
  resolution: "scheduled" | "completed" | "not_needed" | null;
  resolutionNotes: string | null;
  resolutionScheduledAt: Date | string | null;
  resolvedAt: Date | string | null;
  resolverName: string | null;
  selectedResolution: "" | "scheduled" | "completed" | "not_needed";
  setSelectedResolution: (
    value: "" | "scheduled" | "completed" | "not_needed",
  ) => void;
  resolutionAppointmentId: string;
  setResolutionAppointmentId: (value: string) => void;
  notes: string;
  setNotes: (value: string) => void;
  followUpAppointments: Array<{ id: string; startTime: Date | string }>;
  timeZone?: string | null;
  canResolve: boolean;
  isPending: boolean;
  onResolve: () => void;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const visitLocale = useLocale();
  const ready = Boolean(
    selectedResolution &&
    (selectedResolution === "scheduled"
      ? resolutionAppointmentId
      : notes.trim()),
  );

  return (
    <div className="space-y-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-4">
      <div>
        <h3 className="font-medium">{tr("followUpObligation")}</h3>
        <p className="text-sm text-muted-foreground">
          {tr("followUpAssignment", {
            date: dueDate ? formatClinicDate(visitLocale, dueDate) : tr("dateUnavailable"),
            assignee: assigneeName ?? tr("clinicTeam"),
          })}
        </p>
      </div>
      {resolvedAt && resolution ? (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
          <p className="font-medium">
            {tr("resolvedAs")} {tr(({scheduled:"followUpScheduled",completed:"followUpCompletedAnotherWay",not_needed:"clinicallyNoLongerNeeded"} as const)[resolution])}
          </p>
          <p className="mt-1 text-muted-foreground">
            {resolverName ?? tr("clinicStaff")} ·{" "}
            {formatAppointmentTime(visitLocale, resolvedAt, timeZone)}
            {resolutionScheduledAt
              ? ` · ${tr("finish.st_scheduled")} · ${formatAppointmentTime(visitLocale,
                  resolutionScheduledAt,
                  timeZone,
                )}`
              : ""}
          </p>
          {resolutionNotes ? (
            <p className="mt-2 whitespace-pre-wrap">{resolutionNotes}</p>
          ) : null}
        </div>
      ) : canResolve ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                className="text-sm font-medium"
                htmlFor="closeout-follow-up-resolution"
              >
                {tr("resolution")}
              </label>
              <select
                id="closeout-follow-up-resolution"
                value={selectedResolution}
                onChange={(event) => {
                  const next = event.target.value as typeof selectedResolution;
                  setSelectedResolution(next);
                  if (next !== "scheduled") setResolutionAppointmentId("");
                }}
                className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">{tr("choose")}</option>
                <option value="scheduled">{tr("followUpScheduled")}</option>
                <option value="completed">
                  {tr("followUpCompletedAnotherWay")}
                </option>
                <option value="not_needed">{tr("clinicallyNoLongerNeeded")}</option>
              </select>
            </div>
            {selectedResolution === "scheduled" ? (
              <div>
                <label
                  className="text-sm font-medium"
                  htmlFor="closeout-resolution-appointment"
                >
                  {tr("scheduledAppointment")}
                </label>
                <select
                  id="closeout-resolution-appointment"
                  value={resolutionAppointmentId}
                  onChange={(event) =>
                    setResolutionAppointmentId(event.target.value)
                  }
                  className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">{tr("choose")}</option>
                  {followUpAppointments.map((appointment) => (
                    <option key={appointment.id} value={appointment.id}>
                      {formatAppointmentTime(visitLocale, appointment.startTime, timeZone)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
          {selectedResolution && selectedResolution !== "scheduled" ? (
            <div>
              <label
                className="text-sm font-medium"
                htmlFor="closeout-resolution-notes"
              >
                {tr("resolutionNotes")}
              </label>
              <Textarea
                id="closeout-resolution-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={2}
                className="mt-1"
                placeholder={tr("documentTheOwnerContactOrClinicalReason")}
              />
            </div>
          ) : null}
          <div className="flex justify-end">
            <Button disabled={!ready || isPending} onClick={onResolve}>
              {isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Check className="mr-2 h-4 w-4" />
              )}
              {tr("resolveFollowUp")}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {tr("aClinicStaffMemberMustResolveThis")}
        </p>
      )}
    </div>
  );
}

function OperationalCloseoutForm({
  activeInvoice,
  canWaiveCharges,
  chargeDisposition,
  setChargeDisposition,
  invoiceDueDate,
  setInvoiceDueDate,
  minimumDueDate,
  noChargeReason,
  setNoChargeReason,
  handoffMethod,
  setHandoffMethod,
  isPending,
  onDownload,
  onComplete,
}: {
  activeInvoice: {
    id: string;
    status: string;
    itemCount: number;
    total: string;
    paidAmount: string;
    adjustedAmount: string;
    balanceDueCents: number;
    dueDate: Date | string | null;
  } | null;
  canWaiveCharges: boolean;
  chargeDisposition: "" | "paid" | "accounts_receivable" | "no_charge";
  setChargeDisposition: (
    value: "" | "paid" | "accounts_receivable" | "no_charge",
  ) => void;
  invoiceDueDate: string;
  setInvoiceDueDate: (value: string) => void;
  minimumDueDate: string;
  noChargeReason: string;
  setNoChargeReason: (value: string) => void;
  handoffMethod: "" | "print" | "verbal" | "declined";
  setHandoffMethod: (value: "" | "print" | "verbal" | "declined") => void;
  isPending: boolean;
  onDownload: () => void;
  onComplete: () => void;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const paidReady = Boolean(
    activeInvoice &&
    activeInvoice.itemCount > 0 &&
    activeInvoice.status === "paid" &&
    activeInvoice.balanceDueCents === 0,
  );
  const accountsReceivableReady = Boolean(
    activeInvoice &&
    activeInvoice.itemCount > 0 &&
    ["draft", "sent", "overdue"].includes(activeInvoice.status) &&
    invoiceDueDate &&
    invoiceDueDate >= minimumDueDate &&
    activeInvoice.balanceDueCents > 0,
  );
  const zeroDollarInvoiceReady = Boolean(
    activeInvoice &&
    activeInvoice.itemCount > 0 &&
    activeInvoice.status === "draft" &&
    moneyToCents(activeInvoice.total) === 0 &&
    moneyToCents(activeInvoice.paidAmount) === 0 &&
    moneyToCents(activeInvoice.adjustedAmount) === 0 &&
    activeInvoice.balanceDueCents === 0,
  );
  const noChargeReady =
    canWaiveCharges && (!activeInvoice || zeroDollarInvoiceReady);
  const selectedDispositionReady =
    (chargeDisposition === "paid" && paidReady) ||
    (chargeDisposition === "accounts_receivable" && accountsReceivableReady) ||
    (chargeDisposition === "no_charge" &&
      noChargeReady &&
      noChargeReason.trim().length > 0);
  const canComplete =
    selectedDispositionReady && Boolean(handoffMethod) && !isPending;

  return (
    <div className="space-y-4 rounded-md border border-border p-4">
      <div>
        <h3 className="font-medium">{tr("text2BillingAndOwnerHandoff")}</h3>
        <p className="text-sm text-muted-foreground">
          {tr("confirmThePaidPayLaterOrDocumented")}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            className="text-sm font-medium"
            htmlFor="closeout-charge-state"
          >
            {tr("billingDisposition")}
          </label>
          <select
            id="closeout-charge-state"
            value={chargeDisposition}
            onChange={(event) =>
              setChargeDisposition(
                event.target.value as typeof chargeDisposition,
              )
            }
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{tr("choose")}</option>
            <option value="paid" disabled={!paidReady}>
              {tr("invoiceFullyPaid")}{paidReady ? "" : tr("notReady")}
            </option>
            <option
              value="accounts_receivable"
              disabled={!accountsReceivableReady}
            >
              {tr("payLaterPresentWithDueDate")}
            </option>
            <option value="no_charge" disabled={!noChargeReady}>
              {!canWaiveCharges
                ? tr("noChargeAdminOrFrontDeskOnly")
                : zeroDollarInvoiceReady
                  ? tr("noCharge0Invoice")
                  : tr("noChargeForThisVisit", { value: String(noChargeReady ? "" : " — invoice has a balance") })}
            </option>
          </select>
        </div>
        <div>
          <label className="text-sm font-medium" htmlFor="closeout-handoff">
            {tr("ownerHandoff")}
          </label>
          <select
            id="closeout-handoff"
            value={handoffMethod}
            onChange={(event) =>
              setHandoffMethod(event.target.value as typeof handoffMethod)
            }
            className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">{tr("choose")}</option>
            <option value="print">{tr("printedOrDownloadedForOwner")}</option>
            <option value="verbal">{tr("reviewedVerballyWithOwner")}</option>
            <option value="declined">{tr("ownerDeclinedInstructions")}</option>
          </select>
        </div>
      </div>
      {chargeDisposition === "no_charge" ? (
        <div>
          <label className="text-sm font-medium" htmlFor="closeout-no-charge">
            {tr("noChargeReason")}
          </label>
          <Input
            id="closeout-no-charge"
            value={noChargeReason}
            onChange={(event) => setNoChargeReason(event.target.value)}
            className="mt-1"
          />
        </div>
      ) : null}
      {chargeDisposition === "accounts_receivable" ? (
        <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-3">
          <label
            className="text-sm font-medium"
            htmlFor="closeout-invoice-due-date"
          >
            {tr("paymentDueDate")}
          </label>
          <Input
            id="closeout-invoice-due-date"
            type="date"
            min={minimumDueDate}
            value={invoiceDueDate}
            onChange={(event) => setInvoiceDueDate(event.target.value)}
            className="mt-1 max-w-xs"
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("completingTheVisitWillPresentThisInvoice")}
          </p>
        </div>
      ) : null}
      {activeInvoice ? (
        <div className="rounded-md border border-border bg-muted/20 p-3 text-sm">
          {tr.rich("invoiceSummary", {
            strong: (chunks) => <strong>{chunks}</strong>,
            status: tr("invoiceStatus", { status: activeInvoice.status }),
            count: activeInvoice.itemCount,
            balance: formatCurrency(activeInvoice.balanceDueCents / 100),
          })}{" "}
          {paidReady
            ? tr("readyForPaidCheckout")
            : zeroDollarInvoiceReady
              ? tr("readyForNoChargeCheckoutThe0")
              : accountsReceivableReady
                ? tr("readyForAccountsReceivableCheckout")
                : tr("saveChargesAndChooseAValidDue")}
          <Button variant="link" size="sm" asChild className="h-auto p-0">
            <Link href={`/billing?expand=${activeInvoice.id}`}>
              {tr("openBilling")}
            </Link>
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p>
            {tr("noActiveInvoiceExistsChooseNoCharge")}
          </p>
          <Button variant="outline" size="sm" asChild>
            <a href="#charge-capture">{tr("captureVisitCharges")}</a>
          </Button>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onDownload}>
          <Download className="mr-2 h-4 w-4" />
          {tr("downloadDischarge")}
        </Button>
        <Button disabled={!canComplete} onClick={onComplete}>
          {isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Check className="mr-2 h-4 w-4" />
          )}
          {tr("completeVisit")}
        </Button>
      </div>
    </div>
  );
}

function EncounterInvoices({
  closed,
  appointmentId,
  invoicesQuery,
  visitInvoices,
  canManage,
}: {
  appointmentId: string;
  invoicesQuery: InvoiceQueryState;
  closed: boolean;
  visitInvoices: Array<{
    id: string;
    status: string;
    total: string;
    paidAmount: string;
    adjustedAmount: string;
    isEstimate: boolean;
  }>;
  canManage: boolean;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const fmt = useCurrencyFormatterWithConfig();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tr("invoiceState")}</CardTitle>
        <CardDescription>
          {tr("chargesAndPaymentStatusLinkedDirectlyTo")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {invoicesQuery.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("loadingVisitInvoices")}
          </div>
        ) : invoicesQuery.error || !invoicesQuery.data ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("unableToLoadInvoiceStateDoNot")}
          </div>
        ) : visitInvoices.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={tr("noActiveInvoiceForThisVisit")}
            description={
              closed ? tr("finish.visitFree") : canManage
                ? tr("addAllKnownServicesAndProductsIn")
                : tr("anAdminOrFrontDeskTeammateCan")
            }
            className="p-8"
          />
        ) : (
          <div className="flex flex-col gap-3">
            {visitInvoices.map((invoice) => {
              const paid = Number(invoice.paidAmount ?? 0);
              const adjusted = Number(invoice.adjustedAmount ?? 0);
              const balance = Math.max(
                0,
                Number(invoice.total ?? 0) - paid - adjusted,
              );
              return (
                <div
                  key={invoice.id}
                  className="flex flex-col gap-3 rounded-md border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-medium">
                        {invoice.isEstimate ? tr("estimate") : tr("invoice")}
                      </p>
                      <Badge
                        variant={
                          invoice.status === "paid" ? "success" : "outline"
                        }
                      >
                        {tr("invoiceStatus", { status: invoice.status })}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {tr("total")} {fmt(invoice.total)} {tr("balance")} {fmt(balance)}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/billing?expand=${invoice.id}`}>
                      {tr("openInvoice")}
                    </Link>
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <span className="sr-only">{tr("appointment")} {appointmentId}</span>
      </CardContent>
    </Card>
  );
}

function useCurrencyFormatterWithConfig() {
  const config = trpc.billing.getTaxConfig.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  return (value: number | string | null | undefined) =>
    formatCurrency(
      value,
      config.data?.currency ?? "usd",
      config.data?.country ?? "US",
    );
}

function VisitWorkReconciliation({
  appointmentId,
  canManage,
  canCorrect,
  canNoCharge,
  canVoid,
}: {
  appointmentId: string;
  canManage: boolean;
  canCorrect: boolean;
  canNoCharge: boolean;
  canVoid: boolean;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const utils = trpc.useUtils();
  const fmt = useCurrencyFormatterWithConfig();
  const reconciliation = trpc.encounters.getVisitReconciliation.useQuery({
    appointmentId,
  });
  const [selectedCharges, setSelectedCharges] = useState<
    Record<string, string>
  >({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const resolve = trpc.encounters.resolveVisitWork.useMutation({
    onSuccess: () => {
      toast.success(tr("performedItemReconciled"));
      utils.encounters.getVisitReconciliation.invalidate({ appointmentId });
    },
    onError: (error) => toast.error(error.message),
  });
  const reopen = trpc.encounters.reopenVisitWork.useMutation({
    onSuccess: () => {
      toast.success(tr("reconciliationReopenedForCorrection"));
      utils.encounters.getVisitReconciliation.invalidate({ appointmentId });
      utils.billing.listInvoices.invalidate({
        appointmentId,
        limit: 25,
        offset: 0,
      });
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Card id="visit-work-reconciliation" className="scroll-mt-4">
      <CardHeader>
        <CardTitle>{tr("performedWorkReconciliation")}</CardTitle>
        {canManage && (
          <CardDescription>
            {tr("everyVaccinationLabProcedureAndVisitPrescription")}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent>
        {reconciliation.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("checkingPerformedWork")}
          </div>
        ) : reconciliation.error || !reconciliation.data ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("reconciliationStateIsUnavailableCheckoutRemainsBlocked")}
          </div>
        ) : reconciliation.data.items.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
            {tr("noVisitOwnedVaccinationsLabsProceduresOr")}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between rounded-md bg-muted/30 px-3 py-2 text-sm">
              <span>{tr("itemsRequiringAttention")}</span>
              <Badge
                variant={
                  reconciliation.data.unresolvedCount > 0
                    ? "destructive"
                    : "success"
                }
              >
                {reconciliation.data.unresolvedCount}
              </Badge>
            </div>
            {reconciliation.data.items.map((item) => {
              const unresolved = item.status === "unresolved";
              const staleCharge =
                item.status === "charged" && !item.chargeLinkActive;
              const suggestedCatalog = item.suggestedProductId
                ? `${item.suggestedProductName} (${fmt(item.suggestedProductPrice)})`
                : item.suggestedService
                  ? `${item.suggestedService.name} (${fmt(item.suggestedService.defaultPrice)})`
                  : null;
              const reason = reasons[item.id] ?? "";
              const selectedCharge = selectedCharges[item.id] ?? "";
              return (
                <div
                  key={item.id}
                  role="group"
                  aria-label={tr("performedWork", { sourceLabel: String(item.sourceLabel) })}
                  className="rounded-md border border-border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{item.sourceLabel}</p>
                      <p className="text-xs capitalize text-muted-foreground">
                        {tr("serviceKind", { value: item.sourceType })}
                      </p>
                    </div>
                    <Badge
                      variant={
                        unresolved || staleCharge ? "destructive" : "outline"
                      }
                    >
                      {staleCharge
                        ? tr("chargeRemoved")
                        : tr("serviceStatus", { value: item.status })}
                    </Badge>
                  </div>

                  {unresolved || staleCharge ? (
                    <div className="mt-4 flex flex-col gap-3">
                      <p className="text-xs text-muted-foreground">
                        {suggestedCatalog
                          ? tr("suggestedCatalogMatchAddAndSaveIt", { suggestedCatalog: String(suggestedCatalog) })
                          : tr("addAndSaveTheAppropriateServiceOr")}
                      </p>
                      {unresolved && canManage ? (
                        <>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <select
                              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                              aria-label={tr("invoiceChargeFor", { sourceLabel: String(item.sourceLabel) })}
                              value={selectedCharge}
                              disabled={resolve.isPending || reopen.isPending}
                              onChange={(event) =>
                                setSelectedCharges((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                            >
                              <option value="">
                                {tr("chooseSavedInvoiceLine")}
                              </option>
                              {reconciliation.data.invoiceItemOptions.map(
                                (charge) => (
                                  <option key={charge.id} value={charge.id}>
                                    {charge.description} {tr("qty")} {charge.quantity}{" "}
                                    · {fmt(charge.total)}
                                  </option>
                                ),
                              )}
                            </select>
                            <Button
                              variant="outline"
                              disabled={
                                !selectedCharge ||
                                resolve.isPending ||
                                reopen.isPending
                              }
                              onClick={() =>
                                resolve.mutate({
                                  appointmentId,
                                  workItemId: item.id,
                                  resolution: {
                                    status: "charged",
                                    invoiceItemId: selectedCharge,
                                  },
                                })
                              }
                            >
                              {tr("linkConfirmedCharge")}
                            </Button>
                          </div>
                          <ReconciliationReasonActions
                            label={item.sourceLabel}
                            canNoCharge={canNoCharge}
                            canVoid={canVoid}
                            disabled={resolve.isPending || reopen.isPending}
                            onResolve={(resolution) =>
                              resolve.mutate({
                                appointmentId,
                                workItemId: item.id,
                                resolution,
                              })
                            }
                          />
                        </>
                      ) : staleCharge ? (
                        <p className="text-sm text-destructive">
                          {tr("theLinkedInvoiceLineIsNoLonger")}
                        </p>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          {tr("aClinicTeammateWithVisitAccessMust")}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {item.status === "charged"
                        ? tr("linkedCharge", { invoiceItemDescription: String(item.invoiceItemDescription) })
                        : item.status === "no_charge"
                          ? tr("noChargeReason2", { noChargeReason: String(item.noChargeReason) })
                          : tr("voidCorrectionReason", { voidReason: String(item.voidReason) })}
                      {item.resolvedByName ? ` · ${item.resolvedByName}` : ""}
                    </p>
                  )}

                  {!unresolved && canCorrect ? (
                    <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3 sm:flex-row">
                      <Input
                        value={reason}
                        maxLength={500}
                        placeholder={tr("whyDoesThisReconciliationNeedCorrection")}
                        aria-label={tr("correctionReasonFor", { sourceLabel: String(item.sourceLabel) })}
                        disabled={resolve.isPending || reopen.isPending}
                        onChange={(event) =>
                          setReasons((current) => ({
                            ...current,
                            [item.id]: event.target.value,
                          }))
                        }
                      />
                      <Button
                        variant="outline"
                        disabled={
                          reason.trim().length < 5 ||
                          resolve.isPending ||
                          reopen.isPending
                        }
                        onClick={() =>
                          reopen.mutate({
                            appointmentId,
                            workItemId: item.id,
                            reason: reason.trim(),
                          })
                        }
                      >
                        {tr("reopenForCorrection")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ChargeCapture({
  allowIssue,
  appointmentId,
  clientId,
  patientId,
  lock,
  activeInvoice,
  invoiceStateReady,
  invoiceStateLoading,
  linkedPrescriptions,
}: {
  appointmentId: string;
  clientId: string | null;
  patientId: string | null;
  allowIssue: boolean;
  lock: ChargeCaptureLock | null;
  activeInvoice: { id: string; status: string } | null;
  invoiceStateReady: boolean;
  invoiceStateLoading: boolean;
  linkedPrescriptions: Array<{
    id: string;
    medicationName: string;
    dosage: string;
    quantity: number | null;
    productId: string | null;
    productName: string | null;
    productUnitPrice: string | null;
    productTaxable: boolean | null;
    dispenseChargeId: string | null;
    dispenseChargeStatus: "pending" | "invoiced" | "waived" | null;
    dispenseChargeDescription: string | null;
  }>;
}) {
  const tr = useTranslations("encountersAppointmentId");
  const billing = useTranslations("billing");
  const canManage = lock === null;
  const utils = trpc.useUtils();
  const isOnline = useOnlineStatus();
  const [selectedCatalogId, setSelectedCatalogId] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<RouterOutputs["billing"]["searchProducts"]["items"][number] | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [items, setItems] = useState<ChargeItem[]>([]);
  const [loadedInvoiceId, setLoadedInvoiceId] = useState<string | null>(null);
  const lastSavedItemsFingerprintRef = useRef(chargeItemsFingerprint([]));
  const configQuery = trpc.billing.getTaxConfig.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const configReady = Boolean(configQuery.data) && !configQuery.error;
  const activeInvoiceIsDraft = activeInvoice?.status === "draft";
  const invoiceDetailQuery = trpc.billing.getInvoice.useQuery(
    {
      id: activeInvoice?.id ?? "00000000-0000-0000-0000-000000000000",
    },
    { enabled: Boolean(canManage && activeInvoiceIsDraft) },
  );
  const invoiceDetailReady =
    !activeInvoice ||
    (activeInvoiceIsDraft && Boolean(invoiceDetailQuery.data));
  const servicesQuery = trpc.billing.listServices.useQuery(undefined, {
    enabled:
      canManage &&
      configReady &&
      invoiceStateReady &&
      (!activeInvoice || (activeInvoiceIsDraft && invoiceDetailReady)),
  });
  const productsQuery = trpc.billing.searchProducts.useInfiniteQuery(
    { limit: 50, search: productSearch.trim() || undefined },
    {
      getNextPageParam: (page) => page.nextCursor,
      retry: false,
      enabled:
        canManage &&
        configReady &&
        invoiceStateReady &&
        (!activeInvoice || (activeInvoiceIsDraft && invoiceDetailReady)),
    },
  );

  useEffect(() => {
    if (!activeInvoice) {
      if (loadedInvoiceId) {
        setItems([]);
        lastSavedItemsFingerprintRef.current = chargeItemsFingerprint([]);
        setLoadedInvoiceId(null);
      }
      return;
    }
    if (
      activeInvoiceIsDraft &&
      invoiceDetailQuery.data?.id === activeInvoice.id &&
      loadedInvoiceId !== activeInvoice.id
    ) {
      const loadedItems = invoiceDetailQuery.data.items.map((item) => ({
        key: item.id,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        itemType: item.itemType,
        itemId: item.itemId ?? undefined,
        taxable: item.taxable,
        sourcePrescriptionId: item.sourcePrescriptionId ?? undefined,
        sourceDispenseChargeId: item.sourceDispenseChargeId ?? undefined,
      }));
      setItems(loadedItems);
      lastSavedItemsFingerprintRef.current =
        chargeItemsFingerprint(loadedItems);
      setLoadedInvoiceId(activeInvoice.id);
    }
  }, [
    activeInvoice,
    activeInvoiceIsDraft,
    invoiceDetailQuery.data,
    loadedInvoiceId,
  ]);

  const catalog = useMemo(() => {
    const services = (servicesQuery.data ?? []).map((service) => ({
      id: `service:${service.id}`,
      itemId: service.id,
      itemType: "service" as const,
      name: service.name,
      code: service.code,
      category: ["Service", service.category].filter(Boolean).join(" · "),
      defaultPrice: service.defaultPrice,
      taxable: service.taxable,
      inventoryTracked: null as boolean | null,
      stockQuantity: null as number | null,
      quantity: null as number | null,
      sourcePrescriptionId: undefined as string | undefined,
      sourceDispenseChargeId: undefined as string | undefined,
    }));
    const linkedProductIds = new Set(
      linkedPrescriptions
        .filter(
          (prescription) =>
            prescription.dispenseChargeStatus === "pending" &&
            Boolean(prescription.dispenseChargeDescription) &&
            !requiresPrescriptionInventoryUnitReview({
              description: prescription.dispenseChargeDescription!,
            }),
        )
        .map((prescription) => prescription.productId)
        .filter((id): id is string => Boolean(id)),
    );
    const prescriptionCharges = linkedPrescriptions
      .filter(
        (prescription) =>
          prescription.productId &&
          prescription.productUnitPrice &&
          prescription.quantity &&
          prescription.dispenseChargeId &&
          prescription.dispenseChargeStatus === "pending" &&
          prescription.dispenseChargeDescription &&
          !requiresPrescriptionInventoryUnitReview({
            description: prescription.dispenseChargeDescription,
          }),
      )
      .map((prescription) => ({
        // One prescription can have several visit dispenses (the original
        // fill plus refills), so key each charge by its dispense record.
        id: `dispense:${prescription.dispenseChargeId}`,
        itemId: prescription.productId!,
        itemType: "product" as const,
        name: prescription.dispenseChargeDescription!,
        category: tr("dispensedProduct"),
        defaultPrice: prescription.productUnitPrice!,
        taxable: prescription.productTaxable ?? true,
        inventoryTracked: true as boolean | null,
        stockQuantity: null as number | null,
        quantity: prescription.quantity!,
        sourcePrescriptionId: undefined as string | undefined,
        sourceDispenseChargeId: prescription.dispenseChargeId!,
      }));
    const fetchedProducts = productsQuery.data?.pages.flatMap((page) => page.items) ?? [];
    const availableProducts = selectedProduct && !fetchedProducts.some((product) => product.id === selectedProduct.id)
      ? [...fetchedProducts, selectedProduct] : fetchedProducts;
    const products = availableProducts
      .filter((product) => !linkedProductIds.has(product.id))
      .map((product) => ({
        id: `product:${product.id}`,
        itemId: product.id,
        itemType: "product" as const,
        name: product.name,
        category: product.inventoryTracked
          ? tr("productStock", { qty: String(product.stockQuantity) })
          : tr("stockUntracked"),
        defaultPrice: product.unitPrice,
        taxable: product.taxable,
        inventoryTracked: product.inventoryTracked,
        stockQuantity: product.inventoryTracked ? product.stockQuantity : null,
        quantity: null as number | null,
        sourcePrescriptionId: undefined as string | undefined,
        sourceDispenseChargeId: undefined as string | undefined,
      }));
    return [...prescriptionCharges, ...services, ...products];
  }, [linkedPrescriptions, productsQuery.data, servicesQuery.data, selectedProduct]);

  const selected = catalog.find((entry) => entry.id === selectedCatalogId);
  const readyVisitPrescriptionCharges = catalog.filter(
    (entry) =>
      entry.sourceDispenseChargeId &&
      !items.some(
        (item) => item.sourceDispenseChargeId === entry.sourceDispenseChargeId,
      ),
  );
  const prescriptionChargesNeedingUnitReview = linkedPrescriptions.filter(
    (prescription) =>
      prescription.dispenseChargeStatus === "pending" &&
      Boolean(prescription.dispenseChargeDescription) &&
      requiresPrescriptionInventoryUnitReview({
        description: prescription.dispenseChargeDescription!,
      }),
  );
  useEffect(() => {
    setQuantity(selected?.quantity ?? 1);
  }, [selected?.id, selected?.quantity]);
  const previewTotals = tryCalculateInvoiceTaxTotals(
    items.map((item) => ({
      lineTotalCents: quantityLineTotalCents(
        moneyToCents(item.unitPrice || "0"),
        item.quantity,
      ),
      taxable: item.taxable,
    })),
    configQuery.data?.taxRatePercent ?? "0.00",
  );
  const subtotal = centsToMoney(previewTotals?.subtotalCents ?? 0);
  const tax = centsToMoney(previewTotals?.taxCents ?? 0);
  const total = centsToMoney(previewTotals?.totalCents ?? 0);
  const fmt = (value: number | string | null | undefined) =>
    formatCurrency(
      value,
      configQuery.data?.currency ?? "usd",
      configQuery.data?.country ?? "US",
    );
  const selectedHasStock =
    selected?.itemType !== "product" ||
    Boolean(selected.sourcePrescriptionId) ||
    Boolean(selected.sourceDispenseChargeId) ||
    selected.inventoryTracked === false ||
    (selected.stockQuantity !== null && quantity <= selected.stockQuantity);
  const canAdd =
    Boolean(selected) &&
    isSupportedQuantity(quantity) &&
    quantity > 0 &&
    selectedHasStock &&
    items.length < BILLING_INVOICE_MAX_ITEMS;
  const canSubmit =
    Boolean(clientId && patientId) &&
    isOnline &&
    items.length > 0 &&
    items.every((item) =>
      isBillingInvoiceLineTotalValid(item.unitPrice, item.quantity),
    ) &&
    isBillingInvoiceSubtotalValid(items) &&
    Boolean(previewTotals) &&
    configReady &&
    invoiceStateReady &&
    invoiceDetailReady &&
    (!activeInvoice || activeInvoiceIsDraft);

  const createInvoice = trpc.billing.createInvoice.useMutation({
    onSuccess: () => {
      toast.success(tr("visitChargesSavedAsADraftInvoice"));
      setItems([]);
      lastSavedItemsFingerprintRef.current = chargeItemsFingerprint([]);
      setSelectedCatalogId("");
      setQuantity(1);
      utils.billing.listInvoices.invalidate({
        appointmentId,
        limit: 25,
        offset: 0,
      });
      utils.encounters.getCloseout.invalidate({ appointmentId });
    },
    onError: (error) => toast.error(error.message),
  });
  const updateInvoiceItems = trpc.billing.updateInvoiceItems.useMutation({
    onSuccess: () => {
      toast.success(tr("visitInvoiceChargesUpdated"));
      lastSavedItemsFingerprintRef.current = chargeItemsFingerprint(items);
      utils.billing.listInvoices.invalidate({
        appointmentId,
        limit: 25,
        offset: 0,
      });
      utils.encounters.getCloseout.invalidate({ appointmentId });
      if (activeInvoice) {
        utils.billing.getInvoice.invalidate({ id: activeInvoice.id });
      }
    },
    onError: (error) => toast.error(error.message),
  });
  const issue = trpc.billing.updateInvoiceStatus.useMutation({
    retry: false,
    onSettled: async (_, __, { id }) => {
      await Promise.all([
        utils.billing.listInvoices.invalidate(),
        utils.billing.getInvoice.invalidate({ id }),
        utils.encounters.getCloseout.invalidate({ appointmentId }),
        utils.billing.arSummary.invalidate(),
      ]);
    },
  });
  const isSaving = createInvoice.isPending || updateInvoiceItems.isPending || issue.isPending;
  const hasUnsavedCharges =
    chargeItemsFingerprint(items) !== lastSavedItemsFingerprintRef.current;
  useUnsavedChangesGuard(
    hasUnsavedCharges,
    tr("discardCharges"),
  );

  function addCatalogItem(
    entry: (typeof catalog)[number],
    itemQuantity: number,
  ) {
    if (
      items.length >= BILLING_INVOICE_MAX_ITEMS ||
      (entry.sourceDispenseChargeId &&
        items.some(
          (item) =>
            item.sourceDispenseChargeId === entry.sourceDispenseChargeId,
        ))
    ) {
      return;
    }
    setItems((current) => [
      ...current,
      {
        key: browserUuid(),
        description: entry.name,
        quantity: itemQuantity,
        unitPrice: entry.defaultPrice,
        itemType: entry.itemType,
        itemId: entry.itemId,
        taxable: entry.taxable,
        sourcePrescriptionId: entry.sourcePrescriptionId,
        sourceDispenseChargeId: entry.sourceDispenseChargeId,
      },
    ]);
  }

  function addSelectedItem() {
    if (!selected || !canAdd) return;
    addCatalogItem(selected, quantity);
    setSelectedCatalogId("");
    setSelectedProduct(null);
    setQuantity(1);
  }

  function saveCharges() {
    if (!clientId || !patientId || !canSubmit) return;
    const lineItems = items.map(
      ({
        description,
        quantity,
        unitPrice,
        itemType,
        itemId,
        sourcePrescriptionId,
        sourceDispenseChargeId,
      }) => ({
        description,
        quantity,
        unitPrice,
        itemType,
        itemId,
        sourcePrescriptionId,
        sourceDispenseChargeId,
      }),
    );
    if (activeInvoice) {
      if (!invoiceDetailQuery.data) return;
      updateInvoiceItems.mutate({
        id: activeInvoice.id,
        expectedUpdatedAt: invoiceDetailQuery.data.updatedAt,
        items: lineItems,
      });
      return;
    }
    createInvoice.mutate({
      appointmentId,
      clientId,
      patientId,
      items: lineItems,
      isEstimate: false,
    });
  }

  return (
    <Card className="h-fit lg:sticky lg:top-4">
      <CardHeader>
        <CardTitle>{tr("chargeCapture")}</CardTitle>
        {!lock && (
          <CardDescription>
            {activeInvoiceIsDraft
              ? tr("correctOrAddServicesAndProductsBefore")
              : tr("addTheServicesAndProductsPerformedOr")}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent>
        {lock ? (
          <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
            {tr(lock.reason === "role" ? "finish.readOnly" : lock.reason === "closed_out" ? "finish.closed" : "finish.during")}
          </div>
        ) : invoiceStateLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("confirmingVisitInvoiceState")}
          </div>
        ) : !invoiceStateReady ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("chargeCaptureIsLockedBecauseInvoiceState")}
          </div>
        ) : activeInvoice && !activeInvoiceIsDraft ? (
          <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
            {tr("invoiceEditNotice", { status: tr("invoiceStatus", { status: activeInvoice.status }) })}
          </div>
        ) : activeInvoiceIsDraft && invoiceDetailQuery.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("loadingExistingVisitCharges")}
          </div>
        ) : activeInvoiceIsDraft &&
          (invoiceDetailQuery.error || !invoiceDetailQuery.data) ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("existingChargesCouldNotBeLoadedRefresh")}
          </div>
        ) : configQuery.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("loadingPracticeTaxAndCurrencySettings")}
          </div>
        ) : !configReady ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("chargeCaptureIsLockedBecauseTaxAnd")}
          </div>
        ) : !clientId || !patientId ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("addBothAClientAndPatientTo")}
          </div>
        ) : servicesQuery.error ? (
          <div className="rounded-md border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
            {tr("unableToLoadTheChargeCatalogRefresh")}
          </div>
        ) : servicesQuery.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {tr("loadingServicesAndProducts")}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {!isOnline ? (
              <div
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-950 dark:text-amber-100"
                role="status"
              >
                {tr("offlineChargesStayOnlyInThisForm")}
              </div>
            ) : null}
            {!previewTotals && (
              <p
                role="alert"
                className="rounded-md border border-destructive p-3 text-sm text-destructive"
              >
                {isValidSettingsTaxRate(configQuery.data?.taxRatePercent ?? "")
                  ? tr("checkChargeQuantitiesAndPricesUsePositive")
                  : tr("setThePracticeTaxRateBetween0")}
              </p>
            )}
            {readyVisitPrescriptionCharges.length > 0 ? (
              <div className="rounded-md border border-primary/30 bg-primary/[0.04] p-3">
                <p className="text-sm font-medium">{tr("readyFromThisVisit")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tr("thesePrescriptionChargesAreLinkedToMedication")}
                </p>
                <div
                  className="mt-3 flex flex-col gap-2"
                  aria-label={tr("readyToAddVisitPrescriptionCharges")}
                >
                  {readyVisitPrescriptionCharges.map((entry) => (
                    <Button
                      key={entry.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-auto justify-between gap-3 whitespace-normal py-2 text-left"
                      aria-label={tr("addVisitCharge", { name: String(entry.name) })}
                      disabled={
                        isSaving || items.length >= BILLING_INVOICE_MAX_ITEMS
                      }
                      onClick={() => addCatalogItem(entry, entry.quantity ?? 1)}
                    >
                      <span>{entry.name}</span>
                      <span className="shrink-0 text-right text-muted-foreground">
                        {entry.quantity ?? 1} × {fmt(entry.defaultPrice)}
                        <span className="block font-medium text-foreground">
                          {fmt(
                            centsToMoney(
                              moneyToCents(entry.defaultPrice) *
                                (entry.quantity ?? 1),
                            ),
                          )}
                        </span>
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            {prescriptionChargesNeedingUnitReview.length > 0 ? (
              <div
                className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                role="alert"
              >
                <p className="font-medium">
                  {tr("reviewMedicationUnitBeforeCharging")}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tr("openVPMBlockedALegacyPackagePricedDispense")}
                </p>
                <ul className="mt-2 space-y-1 text-xs">
                  {prescriptionChargesNeedingUnitReview.map((prescription) => (
                    <li key={prescription.id}>
                      {prescription.dispenseChargeDescription} {tr("quantity2")}{" "}
                      {prescription.quantity ?? tr("notRecorded2")}
                    </li>
                  ))}
                </ul>
                <Button
                  asChild
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-3"
                >
                  <Link href="/inventory">{tr("reviewInventoryUnits")}</Link>
                </Button>
              </div>
            ) : null}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              {catalog.length === 0 && !productSearch && !productsQuery.isFetching && !productsQuery.error ? <p className="col-span-2 text-sm text-muted-foreground">{tr("chargeCatalogIsEmptyAddServicesOr")}</p> : null}
              <div className="col-span-2 min-w-0">
                <ServicePicker
                  services={catalog}
                  value={selectedCatalogId}
                  onSelect={(id) => {
                    setSelectedCatalogId(id);
                    setSelectedProduct(productsQuery.data?.pages.flatMap((page) => page.items).find((product) => `product:${product.id}` === id) ?? null);
                  }}
                  onSearchChange={setProductSearch}
                  loading={productsQuery.isFetching}
                  searchError={productsQuery.error?.message}
                  onRetry={() => void productsQuery.refetch()}
                  hasMore={productsQuery.hasNextPage}
                  onLoadMore={() => void productsQuery.fetchNextPage()}
                  disabled={isSaving}
                  formatPrice={fmt}
                />
              </div>
              <Input
                type="number"
                min={0.001}
                step="0.001"
                max={selected?.stockQuantity ?? undefined}
                value={quantity}
                aria-label={tr("chargeQuantity")}
                aria-invalid={!selectedHasStock}
                onChange={(event) => setQuantity(Number(event.target.value))}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!canAdd || isSaving}
                onClick={addSelectedItem}
              >
                <Plus className="mr-2 h-4 w-4" />
                {tr("add")}
              </Button>
            </div>

            {!selectedHasStock ? (
              <p className="text-xs font-medium text-destructive">
                {tr("quantityExceedsAvailableInventory")}
              </p>
            ) : null}

            {items.length === 0 ? (
              <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                {tr("noChargesAddedYet")}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {items.map((item) => (
                  <div
                    key={item.key}
                    className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium">
                        {item.description}
                      </p>
                      <p className="text-xs capitalize text-muted-foreground">
                        {item.itemType} ·{" "}
                        {item.taxable ? tr("taxable") : tr("notTaxable")}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                        {tr("qty2")}
                        <Input
                          type="number"
                          min={0.001}
                          step="0.001"
                          max={10000}
                          value={item.quantity}
                          aria-label={tr("quantity3", { description: String(item.description) })}
                          className="w-20 text-foreground"
                          disabled={isSaving}
                          onChange={(event) =>
                            setItems((current) =>
                              current.map((candidate) =>
                                candidate.key === item.key
                                  ? {
                                      ...candidate,
                                      quantity: Number(event.target.value),
                                    }
                                  : candidate,
                              ),
                            )
                          }
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                        {tr("unitPrice")}
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={item.unitPrice}
                          aria-label={tr("unitPrice2", { description: String(item.description) })}
                          className="w-28 text-foreground"
                          disabled={isSaving}
                          onChange={(event) =>
                            setItems((current) =>
                              current.map((candidate) =>
                                candidate.key === item.key
                                  ? {
                                      ...candidate,
                                      unitPrice: event.target.value,
                                    }
                                  : candidate,
                              ),
                            )
                          }
                        />
                      </label>
                      <span className="flex w-24 flex-col gap-1 text-right text-xs text-muted-foreground">
                        {tr("lineTotal")}
                        <span className="text-sm font-medium text-foreground tabular-nums">
                          {fmt(item.quantity * Number(item.unitPrice || 0))}
                        </span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="self-end"
                        aria-label={tr("remove", { description: String(item.description) })}
                        disabled={isSaving}
                        onClick={() =>
                          setItems((current) =>
                            current.filter(
                              (candidate) => candidate.key !== item.key,
                            ),
                          )
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {items.length > 0 ? (
              <div className="flex flex-col gap-1 rounded-md bg-muted/30 p-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{tr("subtotal")}</span>
                  <span>{fmt(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    {tr("tax")}{configQuery.data?.taxRatePercent ?? "0.00"}%)
                  </span>
                  <span>{fmt(tax)}</span>
                </div>
                <div className="mt-1 flex justify-between border-t border-border pt-2 font-semibold">
                  <span>{tr("draftTotal")}</span>
                  <span>{fmt(total)}</span>
                </div>
              </div>
            ) : null}

            <Button disabled={!canSubmit || isSaving} onClick={saveCharges}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Receipt className="mr-2 h-4 w-4" />
              )}
              {activeInvoiceIsDraft
                ? tr("updateVisitInvoice")
                : tr("createVisitInvoice")}
            </Button>
            {allowIssue && activeInvoice && activeInvoiceIsDraft && (
              <>
                <Button
                  variant="outline"
                  disabled={!canManage || !isOnline || isSaving || hasUnsavedCharges ||
                    loadedInvoiceId !== activeInvoice.id || invoiceDetailQuery.isFetching ||
                    invoiceDetailQuery.isError || invoiceDetailQuery.data?.status !== "draft"}
                  onClick={() => issue.mutate({ id: activeInvoice.id, status: "sent" })}
                >
                  {billing("markAsSent")}
                </Button>
                {issue.error && <p role="alert">{issue.error.message}</p>}
              </>
            )}
            <p className="text-xs text-muted-foreground">
              {activeInvoiceIsDraft
                ? tr("unsourcedProductStockIsRestoredAndRe")
                : tr("thisCreatesADraftLinkedToThe")}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
