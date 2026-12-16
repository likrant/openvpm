"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/server/routers/_app";
import { LAB_REPORT_MAX_BYTES } from "@/lib/upload-limits";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { LabNavigation } from "@/components/labs/lab-navigation";
import { ArrowLeft, FileText, Upload } from "lucide-react";
import {
  selectManagedUploadFile,
  type ManagedUploadAttempt,
} from "@/lib/managed-upload-attempt";

type Report =
  inferRouterOutputs<AppRouter>["labReports"]["list"]["items"][number];

const REPORT_STATES = {
  unmatched: "Needs patient match",
  matched: "Needs review",
  reviewed: "Reviewed",
  dismissed: "Dismissed",
};

function UploadReport({
  previous,
  onDone,
  onCancel,
}: {
  previous: Report | null;
  onDone: (reportId: string) => void;
  onCancel: () => void;
}) {
  const tr = useTranslations("labReports");
  const [attempt, setAttempt] = useState<ManagedUploadAttempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  async function upload() {
    if (!attempt || inFlight.current) return;
    if (attempt.file.size > LAB_REPORT_MAX_BYTES) {
      setError(
        tr("labReportsMustBe4MBOr"),
      );
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", attempt.file);
      body.set("category", "lab-results");
      if (previous) body.set("supersedesId", previous.id);
      const response = await fetch("/api/upload", {
        method: "POST",
        body,
        headers: { "Idempotency-Key": attempt.idempotencyKey },
      });
      const data = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          data?.error ||
            (response.status === 413
              ? "Lab reports must be 4 MB or smaller."
              : "Import failed. Try again."),
        );
      if (!data?.reportId)
        throw new Error(
          "Import outcome is unclear. Retry this upload to verify it.",
        );
      toast.success(
        data.duplicate
          ? tr("thisPDFIsAlreadyInTheInbox")
          : tr("pDFUploadedConfirmThePatientNext"),
      );
      setAttempt(null);
      if (fileInput.current) fileInput.current.value = "";
      onDone(data.reportId);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : tr("connectionInterruptedRetryThisUpload"),
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Card id="import-report">
      <CardHeader>
        <CardTitle className="text-lg">
          {previous ? tr("uploadRevisedPDF") : tr("uploadALabPDF")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {tr("chooseTheOriginalReportFromYourLab")}
        </p>
        {previous ? (
          <p className="break-words text-sm">
            {tr.rich("revisionNotice", {
              strong: (chunks) => <strong>{chunks}</strong>,
              fileName: previous.fileName,
            })}
          </p>
        ) : null}
        <label className="block text-sm font-medium">
          {tr("reportPDFUpTo4MB")}
          <Input
            ref={fileInput}
            autoFocus
            className="mt-2"
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              setAttempt(file ? selectManagedUploadFile(null, file) : null);
              setError("");
            }}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button onClick={upload} disabled={!attempt || busy}>
            {busy ? tr("uploading") : error ? tr("retryUpload") : tr("uploadPDF")}
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {tr("cancel")}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReportCard({
  report,
  canManage,
  canReview,
  revise,
  detailHref,
  expanded,
}: {
  report: Report;
  canManage: boolean;
  canReview: boolean;
  revise: (report: Report) => void;
  detailHref: (id: string) => string;
  expanded: boolean;
}) {
  const tr = useTranslations("labReports");
  const utils = trpc.useUtils();
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(
    null,
  );
  const [checked, setChecked] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [correction, setCorrection] = useState<
    "unmatched" | "dismissed" | null
  >(null);
  const [reason, setReason] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const people = trpc.patients.search.useQuery(
    { query: search },
    {
      enabled:
        expanded &&
        canManage &&
        report.state === "unmatched" &&
        search.trim().length >= 2,
    },
  );
  const history = trpc.labReports.history.useQuery(
    { id: report.id },
    { enabled: historyOpen },
  );
  const decide = trpc.labReports.decide.useMutation({
    retry: false,
    networkMode: "always",
    onSuccess: async () => {
      setCorrection(null);
      setReviewOpen(false);
      setChecked(false);
      setChosen(null);
      attempt.current = null;
      await Promise.all([
        utils.labReports.list.invalidate(),
        utils.labReports.history.invalidate(),
      ]);
      toast.success(tr("reportUpdated"));
    },
  });
  function save(
    state: "matched" | "reviewed" | "unmatched" | "dismissed",
    patientId: string | null,
    note = "",
  ) {
    const input = {
      id: report.id,
      expectedVersion: report.version,
      state,
      patientId,
      reason: note,
    };
    const payload = JSON.stringify(input);
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, id: crypto.randomUUID() };
    decide.mutate({ ...input, operationId: attempt.current.id });
  }
  const unavailable = report.storageStatus !== "available";
  return (
    <Card id={`report-${report.id}`}>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <CardTitle className="min-w-0 break-all text-base">
            {report.fileName}
          </CardTitle>
          <Badge
            variant={report.state === "reviewed" ? "secondary" : "outline"}
          >
            {REPORT_STATES[report.state]}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {tr("imported")} {new Date(report.receivedAt).toLocaleString()}
          {report.patientName
            ? ` · ${report.patientName} · ${report.ownerFirstName ?? ""} ${report.ownerLastName ?? ""}`
            : ""}
        </p>
        {report.supersedesId ? (
          <p className="text-sm">
            {tr("revisedReport")}{" "}
            <Link className="underline" href={detailHref(report.supersedesId)}>
              {tr("previousVersion")}
            </Link>
          </p>
        ) : null}
        {report.revisionIds.length ? (
          <p className="text-sm font-medium">
            {tr("aNewerReportWasImported")}{" "}
            {report.revisionIds.map((id) => (
              <Link key={id} className="mr-2 underline" href={detailHref(id)}>
                {tr("openRevision")}
              </Link>
            ))}
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {!expanded ? (
            <Button asChild size="sm">
              <Link href={detailHref(report.id)}>
                {canManage && report.state === "unmatched"
                  ? tr("matchPatient")
                  : canReview && report.state === "matched"
                    ? tr("reviewReport")
                    : tr("viewReport")}
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline" size="sm">
            <a href={report.fileUrl} target="_blank" rel="noopener noreferrer">
              {tr("openOriginalPDF")}
            </a>
          </Button>
          {expanded && report.patientId ? (
            <Button asChild variant="ghost" size="sm">
              <Link href={`/patients/${report.patientId}?tab=records`}>
                {tr("patientChart")}
              </Link>
            </Button>
          ) : null}
        </div>
        {unavailable ? (
          <p role="alert" className="text-sm text-destructive">
            {tr("fileStorageNeedsAttentionMatchingAndReview")}
          </p>
        ) : null}
        {expanded && canManage && report.state === "unmatched" ? (
          <div className="space-y-3 rounded-md border p-3">
            <p className="text-sm">
              {tr("openThePDFThenCheckThePatient")}
            </p>
            <FormField
              label={tr("findPatientOrOwner")}
              htmlFor={`patient-search-${report.id}`}
            >
              <Input
                id={`patient-search-${report.id}`}
                className="mt-1"
                value={search}
                maxLength={100}
                placeholder={tr("typeAtLeast2Characters")}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setChosen(null);
                  setChecked(false);
                }}
              />
            </FormField>
            {people.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {tr("patientSearchFailedChangeTheSearchTo")}
              </p>
            ) : null}
            {people.isFetching ? <p className="text-sm">{tr("searching")}</p> : null}
            {!people.isFetching &&
            search.trim().length >= 2 &&
            people.data?.length === 0 ? (
              <p className="text-sm">{tr("noMatchingPatients")}</p>
            ) : null}
            {people.data && search.trim().length >= 2 ? (
              <div className="flex flex-col gap-1">
                {people.data.map((patient) => {
                  const label = `${patient.name} · ${patient.species} · ${patient.clientFirstName ?? ""} ${patient.clientLastName ?? ""}`;
                  return (
                    <Button
                      key={patient.id}
                      variant={
                        chosen?.id === patient.id ? "secondary" : "ghost"
                      }
                      className="h-auto justify-start whitespace-normal text-left"
                      aria-pressed={chosen?.id === patient.id}
                      onClick={() => {
                        setChosen({ id: patient.id, label });
                        setChecked(false);
                      }}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {chosen ? (
              <>
                <p className="text-sm font-medium">{tr("selected")} {chosen.label}</p>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    className="mt-0.5 shrink-0"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                  />
                  {tr("iCheckedThePatientAndOwnerAgainst")}
                </label>
              </>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={
                  !chosen || !checked || decide.isPending || unavailable
                }
                onClick={() => save("matched", chosen!.id)}
              >
                {tr("confirmPatientMatch")}
              </Button>
            </div>
          </div>
        ) : null}
        {expanded && report.state === "matched" ? (
          <p className="text-sm text-muted-foreground">
            {canReview
              ? tr("readyForClinicalReview")
              : tr("aVeterinarianOrAdministratorNeedsToReview")}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {expanded &&
          canReview &&
          report.state === "matched" &&
          !reviewOpen ? (
            <Button
              size="sm"
              disabled={unavailable || decide.isPending}
              onClick={() => setReviewOpen(true)}
            >
              {tr("reviewReport")}
            </Button>
          ) : null}
        </div>
        {reviewOpen ? (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm">
              {tr("confirmThatYouReviewedTheOriginalPDF")}
            </p>
            <Button
              size="sm"
              disabled={decide.isPending || unavailable}
              onClick={() => save("reviewed", report.patientId)}
            >
              {tr("confirmClinicalReview")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setReviewOpen(false)}
            >
              {tr("cancel")}
            </Button>
          </div>
        ) : null}
        {expanded ? (
          <details className="border-t pt-3">
            <summary className="cursor-pointer text-sm font-medium">
              {tr("moreActionsHistory")}
            </summary>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen(!historyOpen)}
              >
                {historyOpen ? tr("hideHistory") : tr("decisionHistory")}
              </Button>
              {canManage ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => revise(report)}
                  >
                    {tr("importRevision")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={decide.isPending}
                    onClick={() => {
                      setReason("");
                      setReviewOpen(false);
                      setCorrection(
                        report.state === "unmatched"
                          ? "dismissed"
                          : "unmatched",
                      );
                    }}
                  >
                    {report.state === "unmatched"
                      ? tr("dismissReport")
                      : report.state === "dismissed"
                        ? tr("reopenReport")
                        : tr("correctPatientMatch")}
                  </Button>
                </>
              ) : null}
            </div>
          </details>
        ) : null}
        {correction ? (
          <div className="space-y-2 rounded-md border p-3">
            <label className="block text-sm font-medium">
              {correction === "dismissed"
                ? tr("reasonForDismissal")
                : report.state === "dismissed"
                  ? tr("reasonForReopening")
                  : tr("reasonForCorrection")}
              <Input
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              {tr("theOriginalDocumentAndAllPreviousDecisions")}
              {correction === "unmatched" && report.state !== "dismissed"
                ? tr("thisRemovesTheCurrentMatchAndClears")
                : ""}
            </p>
            <Button
              size="sm"
              disabled={!reason.trim() || decide.isPending}
              onClick={() => save(correction, null, reason.trim())}
            >
              {correction === "dismissed"
                ? tr("dismissReport")
                : report.state === "dismissed"
                  ? tr("reopenReport")
                  : tr("clearPatientMatch")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCorrection(null)}
            >
              {tr("cancel")}
            </Button>
          </div>
        ) : null}
        {decide.error ? (
          <p role="alert" className="text-sm text-destructive">
            {decide.error.message}{" "}
            <button
              className="underline"
              onClick={() => utils.labReports.list.invalidate()}
            >
              {tr("refreshReports")}
            </button>
          </p>
        ) : null}
        {historyOpen ? (
          <div className="space-y-2 border-t pt-3">
            <h3 className="text-sm font-medium">{tr("decisionHistory")}</h3>
            {history.isLoading ? (
              <p className="text-sm">{tr("loading")}</p>
            ) : history.error ? (
              <p role="alert">{tr("historyCouldNotBeLoaded")}</p>
            ) : history.data?.length ? (
              history.data.map((event) => (
                <p key={event.id} className="break-words text-sm">
                  {REPORT_STATES[event.state]} · {event.actorName}
                  {event.patientName ? ` · ${event.patientName}` : ""} ·{" "}
                  {new Date(event.createdAt).toLocaleString()}
                  {event.reason ? ` — ${event.reason}` : ""}
                </p>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                {tr("noDecisionsYetTheOriginalUploadIs")}
              </p>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReportInbox() {
  const tr = useTranslations("labReports");
  const params = useSearchParams();
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const patientId = params.get("patientId") ?? undefined;
  const reportId = params.get("reportId") ?? undefined;
  const filterParam = params.get("filter");
  const filter =
    filterParam === "all" || filterParam === "unreviewed"
      ? filterParam
      : patientId
        ? "all"
        : "unmatched";
  const parsedOffset = Number(params.get("offset") ?? 0);
  const offset =
    Number.isInteger(parsedOffset) &&
    parsedOffset >= 0 &&
    parsedOffset <= 100000
      ? parsedOffset
      : 0;
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previous, setPrevious] = useState<Report | null>(null);
  const role = session?.user.role;
  const enabled = process.env.NEXT_PUBLIC_LAB_REPORT_INTAKE_ENABLED === "true";
  const canRead =
    !!role && ["admin", "veterinarian", "technician", "viewer"].includes(role);
  const canManage = canRead && role !== "viewer";
  const canReview = role === "admin" || role === "veterinarian";
  const reports = trpc.labReports.list.useQuery(
    {
      filter: reportId ? "all" : filter,
      offset: reportId ? 0 : offset,
      // Keep a selected report visible after correcting its patient match.
      patientId: reportId ? undefined : patientId,
      reportId,
    },
    { enabled: enabled && canRead },
  );
  const patient = trpc.patients.getById.useQuery(
    { id: patientId! },
    { enabled: enabled && canRead && !!patientId },
  );
  const utils = trpc.useUtils();
  function inboxHref(
    options: { reportId?: string; filter?: string; offset?: number } = {},
  ) {
    const query = new URLSearchParams();
    if (patientId) query.set("patientId", patientId);
    query.set("filter", options.filter ?? filter);
    if (options.reportId) query.set("reportId", options.reportId);
    if (options.offset) query.set("offset", String(options.offset));
    return `/lab-reports?${query}`;
  }
  function closeUpload() {
    setUploadOpen(false);
    setPrevious(null);
  }
  if (!enabled)
    return <p>{tr("labReportImportIsNotEnabledFor")}</p>;
  if (sessionStatus === "loading")
    return <p role="status">{tr("loadingLabReports")}</p>;
  if (!canRead)
    return <p>{tr("clinicalReportAccessIsUnavailableForThis")}</p>;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold">{tr("labInbox")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("uploadAPDFConfirmThePatientAnd")}
          </p>
        </div>
        {canManage && !uploadOpen ? (
          <Button
            onClick={() => {
              setPrevious(null);
              setUploadOpen(true);
            }}
          >
            <Upload
              data-icon="inline-start"
              className="mr-2 size-4"
              aria-hidden="true"
            />
            {tr("uploadPDF")}
          </Button>
        ) : null}
      </div>
      <LabNavigation active="reports" />
      {patientId ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Link
            className="inline-flex items-center gap-2 underline"
            href={`/patients/${patientId}?tab=documents`}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {patient.data
              ? tr("sDocuments", { name: String(patient.data.name) })
              : tr("patientDocuments")}
          </Link>
          <Link className="underline" href="/lab-reports">
            {tr("allClinicReports")}
          </Link>
        </div>
      ) : null}
      {reportId ? (
        <Link
          className="inline-flex items-center gap-2 text-sm underline"
          href={inboxHref({ offset })}
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> {tr("backToReports")}
        </Link>
      ) : null}
      {uploadOpen && canManage ? (
        <UploadReport
          key={previous?.id ?? "new"}
          previous={previous}
          onCancel={closeUpload}
          onDone={(id) => {
            closeUpload();
            void utils.labReports.list.invalidate();
            router.push(inboxHref({ reportId: id }));
          }}
        />
      ) : null}
      {!reportId ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav className="flex flex-wrap gap-2" aria-label={tr("reportFilters")}>
            {(
              (patientId
                ? [
                    ["all", "All reports"],
                    ["unreviewed", "Needs review"],
                  ]
                : [
                    ["unmatched", "Needs match"],
                    ["unreviewed", "Needs review"],
                    ["all", "All reports"],
                  ]) as Array<[string, string]>
            ).map(([value, label]) => (
              <Button
                key={value}
                asChild
                variant={filter === value ? "secondary" : "ghost"}
                size="sm"
              >
                <Link
                  href={inboxHref({ filter: value })}
                  aria-current={filter === value ? "page" : undefined}
                >
                  {label}
                </Link>
              </Button>
            ))}
          </nav>
          <Button
            variant="ghost"
            size="sm"
            disabled={reports.isFetching}
            onClick={() => reports.refetch()}
          >
            {reports.isFetching ? tr("refreshing") : tr("refresh")}
          </Button>
        </div>
      ) : null}
      {reports.isLoading ? (
        <p role="status">{tr("loadingReports")}</p>
      ) : reports.error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <p>{tr("reportsCouldNotBeLoaded")}</p>
          <Button variant="outline" size="sm" onClick={() => reports.refetch()}>
            {tr("tryAgain")}
          </Button>
        </div>
      ) : !reports.data?.items.length ? (
        <Card>
          <CardHeader>
            <FileText
              className="mb-2 size-6 text-muted-foreground"
              aria-hidden="true"
            />
            <CardTitle>
              {reportId
                ? tr("reportUnavailable")
                : patientId
                  ? tr("noReportsInThisView")
                  : filter === "unmatched"
                    ? tr("noPDFsWaitingForAMatch")
                    : filter === "unreviewed"
                      ? tr("noReportsWaitingForReview")
                      : tr("noLabPDFsYet")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {reportId
                ? tr("returnToTheReportsListOrRefresh")
                : patientId
                  ? tr("reportsAppearHereAfterThePatientMatch")
                  : filter === "unreviewed"
                    ? tr("matchedReportsAppearHereForAVeterinarian")
                    : tr("uploadAReportFromYourLabPortal")}
            </p>
          </CardContent>
        </Card>
      ) : (
        reports.data.items.map((report) => (
          <ReportCard
            key={`${report.id}:${report.version}:${!!reportId}`}
            report={report}
            expanded={!!reportId}
            canManage={canManage}
            canReview={canReview}
            detailHref={(id) => inboxHref({ reportId: id, offset })}
            revise={(report) => {
              setPrevious(report);
              setUploadOpen(true);
            }}
          />
        ))
      )}
      {!reportId && (offset > 0 || reports.data?.hasMore) ? (
        <nav className="flex gap-2" aria-label={tr("reportPages")}>
          <Button
            variant="outline"
            size="sm"
            disabled={offset === 0}
            onClick={() =>
              router.push(inboxHref({ offset: Math.max(0, offset - 25) }))
            }
          >
            {tr("previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!reports.data?.hasMore}
            onClick={() => router.push(inboxHref({ offset: offset + 25 }))}
          >
            {tr("next")}
          </Button>
        </nav>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {tr("originalPDFsStayIntactRecordLabValues")}
      </p>
    </div>
  );
}
function LabReportsRoute() {
  const params = useSearchParams();
  return <ReportInbox key={params.toString()} />;
}

export default function LabReportsPage() {
  const tr = useTranslations("labReports");
  return (
    <Suspense fallback={<p>{tr("loadingLabReports")}</p>}>
      <LabReportsRoute />
    </Suspense>
  );
}
