"use client";

import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  ExternalLink,
  FlaskConical,
  History,
  Loader2,
  UserRoundCheck,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  dateTimeLocalInputUtcInstant,
  formatDateTimeLocalInputForTimeZone,
} from "@/lib/date-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LabNavigation } from "@/components/labs/lab-navigation";

type InboxFilter =
  | "action_required"
  | "awaiting_results"
  | "awaiting_review"
  | "critical"
  | "follow_up"
  | "all";

type ActionPanel =
  | { kind: "complete"; id: string; operationId: string }
  | { kind: "follow_up"; id: string; operationId: string }
  | { kind: "complete_follow_up"; id: string; operationId: string }
  | null;

type CompletionForm = {
  resultValue: string;
  unit: string;
  referenceRangeLow: string;
  referenceRangeHigh: string;
  resultFlag: "unknown" | "normal" | "abnormal" | "critical";
};

const FILTERS: Array<{ value: InboxFilter }> = [
  { value: "action_required" },
  { value: "awaiting_results" },
  { value: "awaiting_review" },
  { value: "critical" },
  { value: "follow_up" },
  { value: "all" },
];
const INBOX_FILTER_VALUES = new Set<InboxFilter>(
  FILTERS.map((item) => item.value),
);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EMPTY_COMPLETION: CompletionForm = {
  resultValue: "",
  unit: "",
  referenceRangeLow: "",
  referenceRangeHigh: "",
  resultFlag: "unknown",
};

function useEvidenceTime() {
  const locale = useLocale();
  const tr = useTranslations("labResults");
  return function formatEvidenceTime(
    value: Date | string | null | undefined,
    timeZone?: string | null,
  ): string {
    if (!value) return tr("missingTime");
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return tr("missingTime");
    try {
      return date.toLocaleString(locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: timeZone ?? undefined,
      });
    } catch {
      return date.toLocaleString(locale);
    }
  };
}

function canManage(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian" || role === "technician";
}

function canReview(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian";
}

function LabResultsLoading() {
  const tr = useTranslations("labResults");
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {tr("loadingClinicLabInbox")}
    </div>
  );
}

function LabResultHistory({
  resultId,
  timeZone,
}: {
  resultId: string;
  timeZone?: string | null;
}) {
  const formatEvidenceTime = useEvidenceTime();
  const tr = useTranslations("labResults");
  const [expanded, setExpanded] = useState(false);
  const history = trpc.records.listLabResultHistory.useQuery(
    { id: resultId },
    { enabled: expanded, staleTime: 60_000 },
  );

  return (
    <div className="border-t border-border pt-3">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <History className="mr-1.5 h-4 w-4" aria-hidden="true" />
        {expanded ? tr("hideEvidenceHistory") : tr("showEvidenceHistory")}
      </Button>
      {expanded ? (
        <div className="mt-3 space-y-2" aria-live="polite">
          {history.isLoading ? (
            <p className="text-sm text-muted-foreground">{tr("loadingEvidence")}</p>
          ) : history.error ? (
            <p role="alert" className="text-sm text-destructive">
              {tr("evidenceHistoryCouldNotBeLoaded")} {history.error.message}
            </p>
          ) : history.data?.length ? (
            <ol className="space-y-2">
              {history.data.map((event) => (
                <li key={event.id} className="rounded-md bg-muted/50 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium capitalize">
                      {tr("historyEvent", { type: event.eventType })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatEvidenceTime(event.createdAt, timeZone)} · {event.actorName}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {event.resultValue
                      ? tr(event.referenceRangeLow != null && event.referenceRangeHigh != null ? "snapshotRange" : "snapshot", {
                          value: [event.resultValue, event.unit].filter(Boolean).join(" "),
                          low: event.referenceRangeLow ?? "",
                          high: event.referenceRangeHigh ?? "",
                          flag: tr(event.resultFlag === "unknown" ? "notAssessed" : event.resultFlag),
                        })
                      : tr("valuesPendingAtThisEvent")}
                  </p>
                  {event.note ? <p className="mt-1">{event.note}</p> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tr("noImmutableEventHistoryIsAvailableFor")}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function LabResultsInboxContent() {
  const formatEvidenceTime = useEvidenceTime();
  const roleLabel = useTranslations("sidebar.roles");
  const tr = useTranslations("labResults");
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const utils = trpc.useUtils();
  const [filter, setFilter] = useState<InboxFilter>("action_required");
  const [actionPanel, setActionPanel] = useState<ActionPanel>(null);
  const [completion, setCompletion] = useState<CompletionForm>(EMPTY_COMPLETION);
  const [followUpAssignee, setFollowUpAssignee] = useState("");
  const [followUpDueAt, setFollowUpDueAt] = useState("");
  const [followUpNote, setFollowUpNote] = useState("");
  const [followUpOutcome, setFollowUpOutcome] = useState("");
  const reviewOperationIds = useRef(new Map<string, string>());

  const reviewOperationId = (resultId: string) => {
    const existing = reviewOperationIds.current.get(resultId);
    if (existing) return existing;
    const created = crypto.randomUUID();
    reviewOperationIds.current.set(resultId, created);
    return created;
  };

  const role = session?.user?.role;
  const isManager = canManage(role);
  const isReviewer = canReview(role);
  const isFrontDesk = role === "front_desk";
  const settings = trpc.records.settings.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const requestedResultId = searchParams.get("resultId");
  const selectedResultId = requestedResultId && UUID_PATTERN.test(requestedResultId)
    ? requestedResultId
    : undefined;
  const inbox = trpc.records.listLabReviewInbox.useQuery({
    filter,
    limit: 100,
    resultId: selectedResultId,
  });
  const assignees = trpc.records.listLabAssignees.useQuery(undefined, {
    enabled: isManager,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    const requestedFilter = searchParams.get("filter") as InboxFilter | null;
    if (requestedFilter && INBOX_FILTER_VALUES.has(requestedFilter)) {
      setFilter(requestedFilter);
    }
  }, [searchParams]);

  const refresh = async (patientId?: string) => {
    await Promise.all([
      utils.records.listLabReviewInbox.invalidate(),
      utils.records.listLabResultHistory.invalidate(),
      patientId
        ? utils.records.listLabResults.invalidate({ patientId })
        : Promise.resolve(),
    ]);
  };

  const completeResult = trpc.records.completeLabResult.useMutation({
    onSuccess: async (result) => {
      toast.success(tr("resultCompletedAndAddedToTheReview"));
      setActionPanel(null);
      setCompletion(EMPTY_COMPLETION);
      await refresh(result.patientId);
    },
    onError: (error) => toast.error(error.message),
  });
  const reviewResult = trpc.records.updateLabResultStatus.useMutation({
    onSuccess: async (result) => {
      toast.success(tr("reviewEvidenceRecorded"));
      reviewOperationIds.current.delete(result.id);
      await refresh(result.patientId);
    },
    onError: (error) => toast.error(error.message),
  });
  const assignFollowUp = trpc.records.assignLabFollowUp.useMutation({
    onSuccess: async (result) => {
      toast.success(tr("followUpOwnerRecorded"));
      setActionPanel(null);
      setFollowUpAssignee("");
      setFollowUpDueAt("");
      setFollowUpNote("");
      await refresh(result.patientId);
    },
    onError: (error) => toast.error(error.message),
  });
  const completeFollowUp = trpc.records.completeLabFollowUp.useMutation({
    onSuccess: async (result) => {
      toast.success(tr("followUpCompletionRecorded"));
      setActionPanel(null);
      setFollowUpOutcome("");
      await refresh(result.patientId);
    },
    onError: (error) => toast.error(error.message),
  });

  const rows = inbox.data?.items ?? [];
  const actionCount = useMemo(
    () => isFrontDesk
      ? rows.length
      : rows.filter(
          (row) => row.status !== "reviewed" || row.followUpStatus === "open",
        ).length,
    [isFrontDesk, rows],
  );
  const timeZone = settings.data?.timezone;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-semibold">{tr("labInbox")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isFrontDesk
              ? tr("yourAssignedLabFollowUpWithInstructions")
              : tr("oneClinicWideQueueForPendingValues")}
          </p>
        </div>
        <Badge variant={actionCount > 0 ? "destructive" : "secondary"} className="w-fit">
          {actionCount} {tr("action")} {actionCount === 1 ? tr("item") : tr("items")} {tr("shown")}
        </Badge>
      </div>

      {!isFrontDesk && process.env.NEXT_PUBLIC_LAB_REPORT_INTAKE_ENABLED === "true" ? (
        <LabNavigation active="results" />
      ) : null}
      {selectedResultId ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">
          <span className="font-medium">{tr("showingSelectedResult")}</span>
          <Button asChild variant="outline" size="sm">
            <Link href="/lab-results">{tr("returnToQueue")}</Link>
          </Button>
        </div>
      ) : null}

      {!isFrontDesk && !selectedResultId ? (
        <div
          className="flex gap-2 overflow-x-auto pb-1"
          role="group"
          aria-label={tr("filterLabResults")}
        >
          {FILTERS.map((item) => (
            <Button
              key={item.value}
              type="button"
              size="sm"
              variant={filter === item.value ? "default" : "outline"}
              aria-pressed={filter === item.value}
              onClick={() => setFilter(item.value)}
              className="shrink-0"
            >
              {tr(`filters.${item.value}`)}
            </Button>
          ))}
        </div>
      ) : null}

      {inbox.error ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-5 text-sm text-destructive">
          {tr("unableToLoadTheLabInbox")} {inbox.error.message}
        </div>
      ) : inbox.isLoading ? (
        <LabResultsLoading />
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-10 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" aria-hidden="true" />
          <h2 className="mt-3 font-medium">
            {isFrontDesk ? tr("noAssignedLabFollowUp") : tr("noLabResultsInThisView")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isFrontDesk ? tr("yourAssignedQueueIsClear") : tr("theSelectedQueueIsClear")}
          </p>
        </div>
      ) : (
        <div className="space-y-4" aria-live="polite">
          {inbox.data?.truncated ? (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              {isFrontDesk
                ? tr("your100HighestPriorityAssignedItemsAre")
                : tr("moreThan100ResultsMatchThisView")}
            </div>
          ) : null}
          {rows.map((row) => {
            const isCritical = row.resultFlag === "critical";
            const isAbnormal = row.resultFlag === "abnormal";
            const panelOpen = actionPanel?.id === row.id;
            const canCompleteAssignedFollowUp =
              row.status !== "pending" &&
              row.followUpStatus === "open" &&
              (isManager ||
                (role === "front_desk" &&
                  row.followUpAssignedTo === session?.user?.id));
            const selectedAssigneeRole = assignees.data?.find(
              (person) => person.id === followUpAssignee,
            )?.role;
            const followUpDueRequired = row.resultFlag === "critical";
            const followUpNoteRequired = selectedAssigneeRole === "front_desk";
            const followUpDueInstant = followUpDueAt
              ? dateTimeLocalInputUtcInstant(followUpDueAt, timeZone)
              : null;
            const followUpDueInvalid = Boolean(followUpDueAt) && !followUpDueInstant;
            return (
              <Card
                key={row.id}
                className={cn(
                  isCritical && "border-red-500/70 bg-red-50/40 dark:bg-red-950/10",
                  !isCritical && isAbnormal && "border-amber-400/70",
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {isCritical ? <AlertTriangle className="h-4 w-4 text-red-600" aria-label={tr("criticalResult")} /> : null}
                        <CardTitle className="text-base">{row.patientName} · {row.testName}</CardTitle>
                        <Badge variant={isCritical ? "destructive" : isAbnormal ? "outline" : "secondary"} className="capitalize">
                          {isFrontDesk
                            ? tr("assignedFollowUp")
                            : row.resultFlag === "unknown"
                              ? tr("resultStatus", { status: row.status })
                              : tr(row.resultFlag)}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {isFrontDesk ? (
                          tr("clinicalValuesAreRestrictedFollowTheInstructions")
                        ) : (
                          <>
                            {row.resultValue ?? tr("valuesPending")}{row.unit ? ` ${row.unit}` : ""}
                            {row.referenceRangeLow != null && row.referenceRangeHigh != null
                              ? tr("reference", { referenceRangeLow: String(row.referenceRangeLow), referenceRangeHigh: String(row.referenceRangeHigh) })
                              : ""}
                          </>
                        )}
                      </p>
                    </div>
                    {!isFrontDesk ? (
                      <Button asChild variant="ghost" size="sm" className="w-fit">
                        <Link href={`/records?patientId=${row.patientId}&tab=labResults`}>
                          {tr("patientRecord")} <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    {!isFrontDesk ? <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tr("visit")}</dt>
                      <dd className="mt-1">
                        {row.appointmentStart
                          ? formatEvidenceTime(row.appointmentStart, timeZone)
                          : tr("noLinkedAppointment")}
                        {row.clinicianName ? ` · ${row.clinicianName}` : ""}
                      </dd>
                    </div> : null}
                    {!isFrontDesk ? <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tr("completion")}</dt>
                      <dd className="mt-1 flex items-start gap-1.5">
                        <Clock3 className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        {row.completedAt
                          ? row.completionActorName
                            ? [formatEvidenceTime(row.completedAt, timeZone), row.completionActorName].join(" · ")
                            : tr("missingActor", { date: formatEvidenceTime(row.completedAt, timeZone) })
                          : tr("pendingSince", { value: String(formatEvidenceTime(row.createdAt, timeZone)) })}
                      </dd>
                    </div> : null}
                    {!isFrontDesk ? <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tr("clinicalReview")}</dt>
                      <dd className="mt-1 flex items-start gap-1.5">
                        <ClipboardCheck className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        {row.reviewedAt
                          ? `${formatEvidenceTime(row.reviewedAt, timeZone)}${row.reviewedByName ? ` · ${row.reviewedByName}` : ""}`
                          : row.status === "completed" ? tr("awaitingReview") : tr("waitingForValues")}
                      </dd>
                    </div> : null}
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tr("followUpOwner")}</dt>
                      <dd className="mt-1 flex items-start gap-1.5">
                        <UserRoundCheck className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                        {row.followUpStatus === "open"
                          ? row.followUpDueAt
                            ? tr("assigneeDue", {
                                name: row.followUpAssigneeName ?? tr("assigned"),
                                date: formatEvidenceTime(row.followUpDueAt, timeZone),
                              })
                            : row.followUpAssigneeName ?? tr("assigned")
                          : row.followUpStatus === "completed"
                            ? tr("completed", { value: String(formatEvidenceTime(row.followUpCompletedAt, timeZone)), value2: String(row.followUpOutcome ? ` · ${row.followUpOutcome}` : "") })
                            : tr("notRequired")}
                      </dd>
                    </div>
                  </dl>

                  {row.followUpNote ? (
                    <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">
                      <span className="font-medium">{tr("followUpNote")}</span> {row.followUpNote}
                    </p>
                  ) : null}

                  {isManager || canCompleteAssignedFollowUp ? (
                    <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                      {isManager && row.status === "pending" ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setCompletion({
                              resultValue: row.resultValue ?? "",
                              unit: row.unit ?? "",
                              referenceRangeLow: row.referenceRangeLow ?? "",
                              referenceRangeHigh: row.referenceRangeHigh ?? "",
                              resultFlag: row.resultFlag,
                            });
                            setActionPanel({
                              kind: "complete",
                              id: row.id,
                              operationId: crypto.randomUUID(),
                            });
                          }}
                        >
                          {tr("enterValuesAndComplete")}
                        </Button>
                      ) : null}
                      {row.status === "completed" &&
                      isReviewer &&
                      (row.resultFlag !== "critical" ||
                        row.followUpStatus !== "not_required") ? (
                        <Button
                          size="sm"
                          disabled={reviewResult.isPending}
                          onClick={() =>
                            reviewResult.mutate({
                              id: row.id,
                              status: "reviewed",
                              operationId: reviewOperationId(row.id),
                            })
                          }
                        >
                          {tr("markReviewed")}
                        </Button>
                      ) : null}
                      {isManager && row.status !== "pending" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!timeZone || settings.isLoading}
                          onClick={() => {
                            setFollowUpAssignee(row.followUpAssignedTo ?? session?.user?.id ?? "");
                            setFollowUpDueAt(
                              formatDateTimeLocalInputForTimeZone(
                                row.followUpDueAt,
                                timeZone,
                              ),
                            );
                            setFollowUpNote(row.followUpNote ?? "");
                            setActionPanel({
                              kind: "follow_up",
                              id: row.id,
                              operationId: crypto.randomUUID(),
                            });
                          }}
                        >
                          {row.followUpStatus === "open" ? tr("reassignFollowUp") : tr("assignFollowUp")}
                        </Button>
                      ) : null}
                      {canCompleteAssignedFollowUp ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setFollowUpOutcome("");
                            setActionPanel({
                              kind: "complete_follow_up",
                              id: row.id,
                              operationId: crypto.randomUUID(),
                            });
                          }}
                        >
                          {tr("completeFollowUp")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}

                  {panelOpen && actionPanel?.kind === "complete" ? (
                    <form
                      className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (!completion.resultValue.trim()) return;
                        completeResult.mutate({
                          id: row.id,
                          resultValue: completion.resultValue.trim(),
                          unit: completion.unit.trim() || undefined,
                          referenceRangeLow: completion.referenceRangeLow.trim() || undefined,
                          referenceRangeHigh: completion.referenceRangeHigh.trim() || undefined,
                          resultFlag: completion.resultFlag,
                          operationId: actionPanel.operationId,
                        });
                      }}
                    >
                      <h3 className="font-medium">{tr("complete")} {row.testName}</h3>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <label className="text-sm font-medium">
                          {tr("resultValue")} <span aria-hidden="true">*</span>
                          <Input className="mt-1" required maxLength={128} value={completion.resultValue} onChange={(event) => setCompletion((form) => ({ ...form, resultValue: event.target.value }))} />
                        </label>
                        <label className="text-sm font-medium">
                          {tr("unit")}
                          <Input className="mt-1" maxLength={32} value={completion.unit} onChange={(event) => setCompletion((form) => ({ ...form, unit: event.target.value }))} />
                        </label>
                        <label className="text-sm font-medium">
                          {tr("referenceLow")}
                          <Input className="mt-1" type="number" step="0.001" value={completion.referenceRangeLow} onChange={(event) => setCompletion((form) => ({ ...form, referenceRangeLow: event.target.value }))} />
                        </label>
                        <label className="text-sm font-medium">
                          {tr("referenceHigh")}
                          <Input className="mt-1" type="number" step="0.001" value={completion.referenceRangeHigh} onChange={(event) => setCompletion((form) => ({ ...form, referenceRangeHigh: event.target.value }))} />
                        </label>
                        <label className="text-sm font-medium">
                          {tr("clinicalFlag")}
                          <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={completion.resultFlag} onChange={(event) => setCompletion((form) => ({ ...form, resultFlag: event.target.value as CompletionForm["resultFlag"] }))}>
                            <option value="unknown">{tr("notAssessed")}</option>
                            <option value="normal">{tr("normal")}</option>
                            <option value="abnormal">{tr("abnormal")}</option>
                            <option value="critical">{tr("critical")}</option>
                          </select>
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={!completion.resultValue.trim() || completeResult.isPending}>
                          {completeResult.isPending ? tr("recording") : tr("recordCompletion")}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setActionPanel(null)}>{tr("cancel")}</Button>
                      </div>
                    </form>
                  ) : null}

                  {panelOpen && actionPanel?.kind === "follow_up" ? (
                    <form
                      className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (
                          !followUpAssignee ||
                          (followUpDueRequired && !followUpDueAt) ||
                          followUpDueInvalid ||
                          (followUpNoteRequired && !followUpNote.trim())
                        ) return;
                        assignFollowUp.mutate({
                          id: row.id,
                          assigneeId: followUpAssignee,
                          dueAt: followUpDueInstant?.toISOString(),
                          note: followUpNote.trim() || undefined,
                          operationId: actionPanel.operationId,
                        });
                      }}
                    >
                      <h3 className="font-medium">{tr("ownTheFollowUp")}</h3>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-medium">
                          {tr("assignedTeammate")} <span aria-hidden="true">*</span>
                          <select required className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={followUpAssignee} onChange={(event) => setFollowUpAssignee(event.target.value)}>
                            <option value="">{tr("chooseATeammate")}</option>
                            {assignees.data?.map((person) => (
                              <option key={person.id} value={person.id}>{person.name} · {roleLabel.has(person.role) ? roleLabel(person.role) : person.role}</option>
                            ))}
                          </select>
                        </label>
                        <label className="text-sm font-medium">
                          {tr("dueDateAndTime")} {followUpDueRequired ? <span aria-hidden="true">*</span> : null}
                          <Input className="mt-1" type="datetime-local" required={followUpDueRequired} value={followUpDueAt} onChange={(event) => setFollowUpDueAt(event.target.value)} />
                        </label>
                      </div>
                      <label className="block text-sm font-medium">
                        {tr("followUpInstructions")} {followUpNoteRequired ? <span aria-hidden="true">*</span> : null}
                        <Textarea className="mt-1" required={followUpNoteRequired} maxLength={1000} value={followUpNote} onChange={(event) => setFollowUpNote(event.target.value)} placeholder={tr("callOwnerRepeatTestMedicationGuidance")} />
                      </label>
                      <p className="text-xs text-muted-foreground">
                        {tr("thisAssignmentStaysWithTheLabResult")}
                      </p>
                      {followUpDueInvalid ? (
                        <p role="alert" className="text-xs text-destructive">
                          {tr("chooseAValidClinicLocalTimeTimes")}
                        </p>
                      ) : null}
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={!followUpAssignee || (followUpDueRequired && !followUpDueAt) || followUpDueInvalid || (followUpNoteRequired && !followUpNote.trim()) || assignFollowUp.isPending}>
                          {assignFollowUp.isPending ? tr("assigning") : tr("saveOwnership")}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setActionPanel(null)}>{tr("cancel")}</Button>
                      </div>
                    </form>
                  ) : null}

                  {panelOpen && actionPanel?.kind === "complete_follow_up" ? (
                    <form
                      className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (followUpOutcome.trim().length < 3) return;
                        completeFollowUp.mutate({
                          id: row.id,
                          outcome: followUpOutcome.trim(),
                          operationId: actionPanel.operationId,
                        });
                      }}
                    >
                      <h3 className="font-medium">{tr("recordFollowUpOutcome")}</h3>
                      <label className="block text-sm font-medium">
                        {tr("whatWasCompleted")} <span aria-hidden="true">*</span>
                        <Textarea
                          className="mt-1"
                          required
                          minLength={3}
                          maxLength={1000}
                          value={followUpOutcome}
                          onChange={(event) => setFollowUpOutcome(event.target.value)}
                          placeholder={tr("ownerReachedRepeatTestBookedFor")}
                        />
                      </label>
                      <div className="flex gap-2">
                        <Button type="submit" size="sm" disabled={followUpOutcome.trim().length < 3 || completeFollowUp.isPending}>
                          {completeFollowUp.isPending ? tr("recording") : tr("recordCompletion")}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setActionPanel(null)}>{tr("cancel")}</Button>
                      </div>
                    </form>
                  ) : null}

                  {!isFrontDesk ? (
                    <LabResultHistory resultId={row.id} timeZone={timeZone} />
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

    </div>
  );
}

export default function LabResultsInboxPage() {
  return (
    <Suspense fallback={<LabResultsLoading />}>
      <LabResultsInboxContent />
    </Suspense>
  );
}
