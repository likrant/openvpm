"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { AlertTriangle, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatClinicalDate } from "@/lib/records/clinical-dates";
import {
  PATIENT_HISTORY_DEFAULT_PAGE_SIZE,
  PATIENT_HISTORY_RECORD_TYPES,
  type PatientHistoryRecordType,
  type PatientHistoryStateFilter,
} from "@/lib/records/patient-history";
import { trpc } from "@/lib/trpc";

type HistoryCursor = {
  occurredAt: string;
  recordType: PatientHistoryRecordType;
  id: string;
};

type AppliedFilters = {
  query?: string;
  recordTypes: PatientHistoryRecordType[];
  state: PatientHistoryStateFilter;
  fromDate?: string;
  toDate?: string;
};

const recordTypeLabels = {
  soap_note: "typeSoap",
  chart_note: "typeChartNote",
  prescription: "typePrescription",
  vaccination: "typeVaccination",
  lab_result: "typeLab",
  procedure: "typeProcedure",
  problem: "typeProblem",
  vital_sign: "typeVital",
  allergy: "typeAllergy",
} as const satisfies Record<PatientHistoryRecordType, string>;

const stateLabels = {
  all: "stateAll",
  current: "stateCurrent",
  corrected: "stateCorrected",
} as const satisfies Record<PatientHistoryStateFilter, string>;

function statusLabel(value: string): string {
  return value.replaceAll("_", " ");
}

export function PatientHistorySearch({
  patientId,
  timeZone,
  onSearchModeChange,
}: {
  patientId: string;
  timeZone?: string | null;
  onSearchModeChange: (active: boolean) => void;
}) {
  const tr = useTranslations("patientsPatientHistorySearch");
  const locale = useLocale();
  const [panelOpen, setPanelOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recordTypes, setRecordTypes] = useState<PatientHistoryRecordType[]>([
    ...PATIENT_HISTORY_RECORD_TYPES,
  ]);
  const [state, setState] = useState<PatientHistoryStateFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [dateError, setDateError] = useState<string | null>(null);
  const [applied, setApplied] = useState<AppliedFilters | null>(null);
  const [cursorStack, setCursorStack] = useState<Array<HistoryCursor | null>>([
    null,
  ]);

  function inputFor(filters: AppliedFilters, cursor: HistoryCursor | null) {
    return {
      patientId,
      ...filters,
      cursor: cursor ?? undefined,
      limit: PATIENT_HISTORY_DEFAULT_PAGE_SIZE,
    };
  }

  const currentCursor = cursorStack.at(-1) ?? null;
  const search = trpc.records.searchPatientHistory.useQuery(
    inputFor(
      applied ?? {
        recordTypes: [...PATIENT_HISTORY_RECORD_TYPES],
        state: "all",
      },
      currentCursor,
    ),
    { enabled: applied !== null, retry: false },
  );

  function applyFilters(event: React.FormEvent) {
    event.preventDefault();
    if (fromDate && toDate && fromDate > toDate) {
      setDateError(tr("toDateMustBeOnOrAfter"));
      return;
    }
    setDateError(null);
    const filters: AppliedFilters = {
      query: query.trim() || undefined,
      recordTypes,
      state,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
    };
    setApplied(filters);
    onSearchModeChange(true);
    setCursorStack([null]);
  }

  function clearFilters() {
    setQuery("");
    setRecordTypes([...PATIENT_HISTORY_RECORD_TYPES]);
    setState("all");
    setFromDate("");
    setToDate("");
    setDateError(null);
    setApplied(null);
    onSearchModeChange(false);
    setCursorStack([null]);
  }

  function toggleRecordType(recordType: PatientHistoryRecordType) {
    setRecordTypes((current) => {
      if (current.includes(recordType)) {
        return current.length === 1
          ? current
          : current.filter((candidate) => candidate !== recordType);
      }
      return PATIENT_HISTORY_RECORD_TYPES.filter(
        (candidate) => current.includes(candidate) || candidate === recordType,
      );
    });
  }

  function goToNextPage() {
    if (!applied || !search.data?.nextCursor) return;
    const nextCursor = search.data.nextCursor;
    setCursorStack((current) => [...current, nextCursor]);
  }

  function goToPreviousPage() {
    if (!applied || cursorStack.length <= 1) return;
    const nextStack = cursorStack.slice(0, -1);
    setCursorStack(nextStack);
  }

  function retry() {
    if (!applied) return;
    void search.refetch();
  }

  if (!panelOpen) {
    return (
      <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">{tr("findInPatientHistory")}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("reduceALongChartToMatchingChart")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setPanelOpen(true)}
          >
            <Search className="mr-2 h-4 w-4" />
            {tr("findInHistory")}
          </Button>
        </div>
      </div>
    );
  }

  const pageNumber = cursorStack.length;
  const pageStart = search.data?.items.length
    ? (pageNumber - 1) * PATIENT_HISTORY_DEFAULT_PAGE_SIZE + 1
    : 0;
  const pageEnd = search.data?.items.length
    ? pageStart + search.data.items.length - 1
    : 0;

  return (
    <section
      aria-label={tr("findInPatientHistory")}
      className="rounded-lg border border-border bg-card p-4"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">{tr("findInPatientHistory")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("exactTextOnlyPrivateStaffNotesAnd")}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={tr("closeHistoryFilters")}
          onClick={() => {
            clearFilters();
            setPanelOpen(false);
          }}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <form onSubmit={applyFilters} className="space-y-4">
        <div>
          <label
            htmlFor="patient-history-query"
            className="text-sm font-medium"
          >
            {tr("searchMedicalHistory")}
          </label>
          <div className="mt-1 flex flex-col gap-2 sm:flex-row">
            <Input
              id="patient-history-query"
              type="search"
              value={query}
              maxLength={120}
              autoComplete="off"
              placeholder={tr("tryCarprofenConditionOrProcedure")}
              className="min-h-11 flex-1"
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button
              type="submit"
              className="min-h-11 w-full sm:w-auto"
              disabled={search.isFetching}
            >
              <Search className="mr-2 h-4 w-4" />
              {search.isFetching ? tr("searching") : tr("applyFilters")}
            </Button>
          </div>
        </div>

        <fieldset>
          <legend className="text-sm font-medium">{tr("recordTypes")}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {PATIENT_HISTORY_RECORD_TYPES.map((recordType) => {
              const selected = recordTypes.includes(recordType);
              return (
                <button
                  key={recordType}
                  type="button"
                  aria-pressed={selected}
                  className={cn(
                    "min-h-11 rounded-full border px-3 text-sm font-medium transition-colors",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:bg-muted",
                  )}
                  onClick={() => toggleRecordType(recordType)}
                >
                  {tr(recordTypeLabels[recordType])}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("atLeastOneRecordTypeStaysSelected")}
          </p>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">{tr("recordState")}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(["all", "current", "corrected"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={state === value}
                className={cn(
                  "min-h-11 rounded-full border px-3 text-sm font-medium transition-colors",
                  state === value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
                onClick={() => setState(value)}
              >
                {tr(stateLabels[value])}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">{tr("clinicalDate")}</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="text-muted-foreground">{tr("from")}</span>
              <Input
                type="date"
                value={fromDate}
                className="mt-1 min-h-11"
                onChange={(event) => {
                  setFromDate(event.target.value);
                  setDateError(null);
                }}
              />
            </label>
            <label className="text-sm">
              <span className="text-muted-foreground">{tr("to")}</span>
              <Input
                type="date"
                value={toDate}
                className="mt-1 min-h-11"
                onChange={(event) => {
                  setToDate(event.target.value);
                  setDateError(null);
                }}
              />
            </label>
          </div>
          {dateError ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {dateError}
            </p>
          ) : null}
        </fieldset>

        <div className="flex justify-end">
          <Button type="button" variant="ghost" onClick={clearFilters}>
            {tr("clearFilters")}
          </Button>
        </div>
      </form>

      {applied ? (
        <div
          className="mt-5 border-t border-border pt-4"
          aria-busy={search.isFetching}
        >
          {search.error ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4">
              <div className="flex items-start gap-2 text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">
                    {tr("unableToSearchPatientHistory")}
                  </p>
                  <p className="mt-1 text-sm">{search.error.message}</p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                className="mt-3"
                onClick={retry}
              >
                {tr("retry")}
              </Button>
            </div>
          ) : search.isFetching && !search.data ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {tr("searchingAuthorizedHistory")}
            </p>
          ) : search.data ? (
            <>
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {search.data.total === 0
                  ? tr("noMatchingRecords")
                  : tr("showingOfMatchingRecords", { pageStart: String(pageStart), pageEnd: String(pageEnd), total: String(search.data.total) })}
              </p>

              {search.data.items.length === 0 ? (
                <div className="mt-3 rounded-md border border-dashed border-border p-6 text-center">
                  <p className="font-medium">
                    {tr("noHistoryMatchesTheseFilters")}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {tr("tryADifferentExactTermRecordType")}
                  </p>
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {search.data.items.map((item) => (
                    <article
                      key={`${item.recordType}:${item.id}`}
                      className="rounded-md border border-border p-4"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="font-medium">{item.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {tr(recordTypeLabels[item.recordType])} ·{" "}
                            {formatClinicalDate(item.occurredAt, timeZone, "--", locale)}
                            {item.authorLabel && item.authorName
                              ? ` · ${item.authorLabel} ${item.authorName}`
                              : ""}
                            {item.finalizerName
                              ? tr("finalizedBy", { finalizerName: String(item.finalizerName) })
                              : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs capitalize">
                            {statusLabel(item.status)}
                          </span>
                          {item.imported ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                              {tr("imported")}
                            </span>
                          ) : null}
                          {item.corrected ? (
                            <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">
                              {tr("correctedRetained")}
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
                              {tr("current")}
                            </span>
                          )}
                          {item.replacesRecordId ? (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                              {tr("currentReplacement")}
                            </span>
                          ) : null}
                          {item.replacementRecordId ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                              {tr("originalReplaced")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {item.summary ? (
                        <p className="mt-3 whitespace-pre-wrap break-words text-sm">
                          {item.summary}
                        </p>
                      ) : (
                        <p className="mt-3 text-sm text-muted-foreground">
                          {tr("noAdditionalTextIsStoredForThis")}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}

              {search.data.total > 0 ? (
                <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground">
                    {tr("page")} {pageNumber}
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:flex">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={cursorStack.length <= 1 || search.isFetching}
                      onClick={goToPreviousPage}
                    >
                      {tr("previous")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      disabled={!search.data.nextCursor || search.isFetching}
                      onClick={goToNextPage}
                    >
                      {tr("next")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">
          {tr("applyFiltersToEnterTheReadOnly")}
        </p>
      )}
    </section>
  );
}
