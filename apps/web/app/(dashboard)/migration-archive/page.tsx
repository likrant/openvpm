"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useEffect, useMemo, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  FlaskConical,
  Loader2,
  Pill,
  Receipt,
  Search,
  Users,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useCurrencyFormatter } from "@/lib/locale/useCurrency";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/common/empty-state";
import type { AppRouter } from "@/server/routers/_app";
import { MigrationReviewChecklist } from "@/components/migration/migration-review-checklist";

const PAGE_SIZE = 50;

function getSectionsLabels(tr: ReturnType<typeof useTranslations<"migrationArchive">>) {
  const sections = [
    { id: "contacts", label: tr("coOwners"), icon: Users },
    { id: "appointments", label: tr("appointments"), icon: CalendarClock },
    { id: "medications", label: tr("labelMedications"), icon: Pill },
    { id: "labs", label: tr("labelLabs"), icon: FlaskConical },
    { id: "financial", label: tr("labelFinancial"), icon: Receipt },
    { id: "documents", label: tr("documents"), icon: FileText },
  ] as const;
  return sections;
}

type ArchiveSection = (ReturnType<typeof getSectionsLabels>)[number]["id"];
type ArchiveDetailData =
  inferRouterOutputs<AppRouter>["migrationArchive"]["detail"];

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function metric(value: number | undefined): string {
  return new Intl.NumberFormat("en-US").format(value ?? 0);
}

function titleCase(value: string): string {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function MigrationArchivePage() {
  const tr = useTranslations("migrationArchive");
  const formatCurrency = useCurrencyFormatter();
  const { data: session } = useSession();
  const allSections = getSectionsLabels(tr);
  const sections = allSections.filter(
    ({ id }) => id !== "labs" || session?.user?.role !== "front_desk",
  );
  const [section, setSection] = useState<ArchiveSection>("contacts");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const summary = trpc.migrationArchive.summary.useQuery();
  const list = trpc.migrationArchive.list.useQuery({
    section,
    query,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });
  const canExpand = ["medications", "labs", "financial"].includes(section);
  const detail = trpc.migrationArchive.detail.useQuery(
    { section, id: selectedId ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: canExpand && !!selectedId },
  );

  useEffect(() => {
    setPage(0);
    setSelectedId(null);
  }, [section, query]);

  const activeSection = allSections.find((item) => item.id === section)!;
  const totalPages = Math.max(
    1,
    Math.ceil((list.data?.total ?? 0) / PAGE_SIZE),
  );
  const summaryCards = useMemo(() => {
    const data = summary.data;
    return [
      {
        label: tr("coOwners"),
        value: data?.contacts.total,
        note: `${metric(data?.contacts.needsReview)} need matching`,
      },
      {
        label: tr("appointments"),
        value: data?.appointments.total,
        note: "Reference history",
      },
      {
        label: tr("prescriptions"),
        value: data?.medications.total,
        note: `${metric(data?.medications.fills)} fills preserved`,
      },
      {
        label: tr("labReports"),
        value: data?.labs.total,
        note: `${metric(data?.labs.needsReview)} need review`,
      },
      {
        label: tr("financialDocuments"),
        value: data?.financial.total,
        note: data
          ? `${formatCurrency(data.financial.openBalance)} historical balance`
          : "Historical reference",
      },
      {
        label: tr("documents"),
        value: data?.documents.total,
        note: `${metric(data?.documents.needsReview)} need linking`,
      },
    ];
  }, [formatCurrency, summary.data]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-primary">
          <Archive className="h-5 w-5" aria-hidden="true" />
          <span className="text-sm font-semibold uppercase tracking-wide">
            {tr("importedHistory")}
          </span>
        </div>
        <h2 className="font-heading text-2xl font-semibold tracking-tight">
          {tr("clinicArchive")}
        </h2>
        <p className="max-w-4xl text-sm leading-6 text-muted-foreground">
          {tr("sourceAttributedHistoryFromAPriorSystem")}
        </p>
      </header>

      <MigrationReviewChecklist />

      {summary.data ? (
        <section aria-labelledby="practice-data-heading" className="space-y-3">
          <div>
            <h3 id="practice-data-heading" className="font-heading text-lg font-semibold">
              {tr("practiceDataSnapshot")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("useTheseTotalsAsAReasonablenessCheck")}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ["Clients", summary.data.practiceData.clients],
              ["Patients", summary.data.practiceData.patients],
              ["Open reminders", summary.data.practiceData.openReminders],
              ["Services", summary.data.practiceData.services],
              ["Products", summary.data.practiceData.products],
            ].map(([label, value]) => (
              <Card key={String(label)}>
                <CardContent className="p-4">
                  <p className="text-xs font-medium text-muted-foreground">{label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {metric(value as number)}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      {summary.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-lg border border-border bg-muted/40"
            />
          ))}
        </div>
      ) : summary.error ? (
        <EmptyState
          icon={AlertTriangle}
          title={tr("couldNotLoadTheArchiveSummary")}
          description={summary.error.message}
          action={{ label: tr("retry"), onClick: () => summary.refetch() }}
        />
      ) : (
        <section
          aria-label={tr("importedHistoryTotals")}
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        >
          {summaryCards.map((card) => (
            <Card key={card.label}>
              <CardContent className="p-4">
                <p className="text-sm font-medium text-muted-foreground">
                  {card.label}
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {metric(card.value)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {card.note}
                </p>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      <Card>
        <CardHeader className="space-y-4">
          <div>
            <CardTitle>{tr("browseImportedRecords")}</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("searchByTheClinicFacingNamesAnd")}
            </p>
          </div>
          <div
            role="tablist"
            aria-label={tr("importedHistorySections")}
            className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1"
          >
            {sections.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={section === item.id}
                aria-controls="archive-records"
                className={cn(
                  "inline-flex min-h-9 shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                  section === item.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setSection(item.id)}
              >
                <item.icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative max-w-xl">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label={tr("search", { value: String(activeSection.label.toLowerCase()) })}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tr("search", { value: String(activeSection.label.toLowerCase()) })}
              className="pl-9"
            />
          </div>
        </CardHeader>
        <CardContent>
          <div
            id="archive-records"
            role="tabpanel"
            className={cn(
              "grid gap-5",
              selectedId && canExpand
                ? "xl:grid-cols-[minmax(0,1fr)_24rem]"
                : "",
            )}
          >
            <div className="min-w-0 space-y-3">
              {list.isLoading ? (
                <div className="flex items-center gap-2 rounded-lg border border-border p-5 text-sm text-muted-foreground">
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  {tr("loading")} {activeSection.label.toLowerCase()}…
                </div>
              ) : list.error ? (
                <EmptyState
                  icon={AlertTriangle}
                  title={tr("couldNotLoad", { value: String(activeSection.label.toLowerCase()) })}
                  description={list.error.message}
                  action={{ label: tr("retry"), onClick: () => list.refetch() }}
                />
              ) : list.data?.items.length === 0 ? (
                <EmptyState
                  icon={activeSection.icon}
                  title={query ? tr("noMatchingRecords") : tr("nothingImportedYet")}
                  description={
                    query
                      ? tr("tryABroaderSearchTerm")
                      : tr("noHaveBeenAddedToThisArchive", { value: String(activeSection.label.toLowerCase()) })
                  }
                />
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {list.data?.items.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "p-4 transition-colors",
                        selectedId === item.id ? "bg-primary/5" : "bg-card",
                      )}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium">{item.title}</p>
                            <Badge
                              variant={
                                item.needsReview ? "destructive" : "secondary"
                              }
                            >
                              {item.needsReview
                                ? tr("needsReview")
                                : titleCase(item.status)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {item.subtitle}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <span>{formatDate(item.date)}</span>
                            {item.meta.map((part, index) => (
                              <span
                                key={`${item.id}:meta:${index}`}
                                className="truncate"
                              >
                                {part}
                              </span>
                            ))}
                          </div>
                          {item.patientId || item.clientId ? (
                            <div className="mt-3 flex flex-wrap gap-3 text-sm">
                              {item.patientId ? (
                                <Link
                                  href={`/patients/${item.patientId}`}
                                  className="font-medium text-primary underline-offset-4 hover:underline"
                                >
                                  {tr("openPatient")}
                                </Link>
                              ) : null}
                              {item.clientId ? (
                                <Link
                                  href={`/clients/${item.clientId}`}
                                  className="font-medium text-primary underline-offset-4 hover:underline"
                                >
                                  {tr("openClient")}
                                </Link>
                              ) : null}
                            </div>
                          ) : null}
                          {item.fileUrl ? (
                            <div className="mt-3">
                              <Link
                                href={item.fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                              >
                                {tr("openDocument")}
                              </Link>
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
                          {item.amount != null ? (
                            <div className="text-right text-sm tabular-nums">
                              <p className="font-semibold">
                                {formatCurrency(item.amount)}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {formatCurrency(item.balance)} {tr("balance")}
                              </p>
                            </div>
                          ) : null}
                          {canExpand ? (
                            <Button
                              size="sm"
                              variant={
                                selectedId === item.id ? "secondary" : "outline"
                              }
                              aria-expanded={selectedId === item.id}
                              onClick={() =>
                                setSelectedId((current) =>
                                  current === item.id ? null : item.id,
                                )
                              }
                            >
                              {selectedId === item.id
                                ? tr("closeDetails")
                                : tr("viewDetails")}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {list.data && list.data.total > 0 ? (
                <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-muted-foreground">
                    {tr("pageRange", {
                      start: page * PAGE_SIZE + 1,
                      end: Math.min((page + 1) * PAGE_SIZE, list.data.total),
                      total: metric(list.data.total),
                    })}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page === 0}
                      onClick={() =>
                        setPage((current) => Math.max(0, current - 1))
                      }
                    >
                      <ChevronLeft
                        className="mr-1 h-4 w-4"
                        aria-hidden="true"
                      />
                      {tr("previous")}
                    </Button>
                    <span className="text-sm tabular-nums text-muted-foreground">
                      {page + 1} / {totalPages}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page + 1 >= totalPages}
                      onClick={() => setPage((current) => current + 1)}
                    >
                      {tr("next")}
                      <ChevronRight
                        className="ml-1 h-4 w-4"
                        aria-hidden="true"
                      />
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            {selectedId && canExpand ? (
              <aside aria-label={tr("importedRecordDetails")} className="min-w-0">
                <Card className="sticky top-4">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ClipboardList className="h-4 w-4" aria-hidden="true" />
                      {tr("sourceDetail")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ArchiveDetail
                      data={detail.data}
                      isLoading={detail.isLoading}
                      errorMessage={detail.error?.message}
                      formatCurrency={formatCurrency}
                    />
                  </CardContent>
                </Card>
              </aside>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="archive-boundaries-heading">
        <Card>
          <CardHeader>
            <CardTitle id="archive-boundaries-heading">
              {tr("howImportedRecordsBehave")}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5 text-sm md:grid-cols-3">
            <div>
              <p className="font-medium">{tr("readyAsHistory")}</p>
              <p className="mt-1 leading-6 text-muted-foreground">
                {tr("priorAppointmentsPrescriptionsFillsLabReportsAnd")}
              </p>
            </div>
            <div>
              <p className="font-medium">{tr("reviewBeforeRelyingOnIt")}</p>
              <p className="mt-1 leading-6 text-muted-foreground">
                {tr("itemsMarkedNeedsReviewLackAnExact")}
              </p>
            </div>
            <div>
              <p className="font-medium">{tr("neverRestoredAutomatically")}</p>
              <p className="mt-1 leading-6 text-muted-foreground">
                {tr("staffAccessPasswordsMessagingConsentSendQueues")}
              </p>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function ArchiveDetail({
  data,
  isLoading,
  errorMessage,
  formatCurrency,
}: {
  data: ArchiveDetailData | undefined;
  isLoading: boolean;
  errorMessage?: string;
  formatCurrency: (value: string | number | null | undefined) => string;
}) {
  const tr = useTranslations("migrationArchive");
  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {tr("loadingDetail")}
      </div>
    );
  }
  if (errorMessage || !data) {
    return (
      <p className="text-sm text-destructive">
        {errorMessage ?? tr("detailIsUnavailable")}
      </p>
    );
  }
  if (data.kind === "medications") {
    return (
      <div className="space-y-4 text-sm">
        <div>
          <p className="font-medium">{data.record.medicationName}</p>
          <p className="text-muted-foreground">{data.record.patientName}</p>
        </div>
        {data.record.directions ? (
          <p className="rounded-md bg-muted p-3 leading-6">
            {data.record.directions}
          </p>
        ) : null}
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground">{tr("quantity")}</dt>
            <dd>{data.record.quantity ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{tr("refillsWritten")}</dt>
            <dd>{data.record.refillCount ?? "—"}</dd>
          </div>
        </dl>
        <div>
          <p className="font-medium">{tr("fillHistory")}</p>
          {data.entries.length ? (
            <ul className="mt-2 divide-y divide-border rounded-md border border-border">
              {data.entries.map((entry) => (
                <li key={entry.id} className="p-3">
                  <p>
                    {entry.occurredAt
                      ? formatDate(entry.occurredAt.toISOString())
                      : tr("dateUnavailable")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {entry.quantity
                      ? tr("quantity2", { quantity: String(entry.quantity) })
                      : tr("quantityUnavailable")}
                    {entry.status ? ` · ${entry.status}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-muted-foreground">
              {tr("noFillsInTheSourceExport")}
            </p>
          )}
        </div>
      </div>
    );
  }
  if (data.kind === "labs") {
    return (
      <div className="space-y-4 text-sm">
        <div>
          <p className="font-medium">
            {data.record.title ?? tr("importedLabReport")}
          </p>
          <p className="text-muted-foreground">
            {data.record.patientName ?? tr("patientMatchNeedsReview")}
          </p>
        </div>
        {data.record.summary ? (
          <p className="leading-6">{data.record.summary}</p>
        ) : null}
        {data.entries.length ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {data.entries.map((entry) => (
              <li key={entry.id} className="flex justify-between gap-3 p-3">
                <span>{entry.name}</span>
                <span className="text-right font-medium">
                  {[entry.value, entry.unit].filter(Boolean).join(" ") || "—"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-md border border-dashed border-border p-3 text-muted-foreground">
            {tr("theSourceSuppliedThisAsAnUnstructured")}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="font-medium">
          {data.record.documentNumber ?? titleCase(data.record.documentType)}
        </p>
        <p className="text-muted-foreground">{data.record.clientName}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-xs text-muted-foreground">{tr("total")}</dt>
          <dd className="font-medium">{formatCurrency(data.record.total)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{tr("historicalBalance")}</dt>
          <dd className="font-medium">{formatCurrency(data.record.balance)}</dd>
        </div>
      </dl>
      <div>
        <p className="font-medium">{tr("lineItems")}</p>
        <ul className="mt-2 divide-y divide-border rounded-md border border-border">
          {data.entries.map((entry) => (
            <li key={entry.id} className="flex justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="break-words">{entry.description}</p>
                <p className="text-xs text-muted-foreground">
                  {entry.quantity} × {formatCurrency(entry.unitPrice)}
                </p>
              </div>
              <span className="shrink-0 font-medium">
                {formatCurrency(entry.total)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {data.allocations.length ? (
        <div>
          <p className="font-medium">{tr("paymentAllocations")}</p>
          <ul className="mt-2 space-y-2 text-muted-foreground">
            {data.allocations.map((allocation) => (
              <li key={allocation.id}>
                {formatCurrency(allocation.amount)} ·{" "}
                {formatDate(
                  (
                    allocation.allocatedAt ?? allocation.paymentReceivedAt
                  ).toISOString(),
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
