"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Gauge } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

const WINDOWS = [7, 30, 90] as const;

function usd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-md border border-border bg-background p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-heading text-xl font-bold">{value}</p>
      {detail ? <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

/**
 * Hosted usage billing for operators: usage and overage by unit, overage that
 * has not reached Stripe yet, provider cost against revenue, and the monthly
 * versus annual split.
 */
export function UsageBillingPanel() {
  const tr = useTranslations("adminUsageBillingPanel");
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const { data, error, isLoading } = trpc.usageBillingAdmin.report.useQuery(
    { days },
    { retry: false },
  );

  return (
    <section className="mt-6 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Gauge className="h-4 w-4" />
          <h3 className="text-sm">{tr("usageBilling")}</h3>
        </div>
        <div className="flex gap-1" role="group" aria-label={tr("window")}>
          {WINDOWS.map((window) => (
            <button
              key={window}
              type="button"
              onClick={() => setDays(window)}
              aria-pressed={days === window}
              className={cn(
                "rounded-md border px-2 py-1 text-xs",
                days === window
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {window} {tr("days")}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {tr("usageThatHappenedInTheLast")} {days} {tr("daysCostIsTheProviderCostEstimate")}
      </p>

      {error ? (
        <p className="mt-3 text-sm text-red-700">{tr("couldNotLoadUsageBilling")} {error.message}</p>
      ) : isLoading || !data ? (
        <p className="mt-3 text-sm text-muted-foreground">{tr("loading")}</p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <Stat
              label={tr("baseRevenueWindow")}
              value={usd(data.totals.baseRevenueInWindowUsd)}
            />
            <Stat label={tr("overageWindow")} value={usd(data.totals.overageUsd)} />
            <Stat
              label={tr("estimatedProviderCost")}
              value={usd(data.totals.estimatedCostUsd)}
              detail={
                data.totals.costShare === null
                  ? "No revenue in window"
                  : `${Math.round(data.totals.costShare * 1000) / 10}% of revenue`
              }
            />
            <Stat
              label={tr("overageNotYetSent")}
              value={data.meterQueue.pendingUnits.toLocaleString()}
              detail={`${data.meterQueue.pendingRows} events queued · ${data.meterQueue.sentInWindow} sent in window`}
            />
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">{tr("unit")}</th>
                  <th className="py-1 pr-3 font-medium">{tr("used")}</th>
                  <th className="py-1 pr-3 font-medium">{tr("overageUnits")}</th>
                  <th className="py-1 pr-3 font-medium">{tr("overage")}</th>
                  <th className="py-1 pr-3 font-medium">{tr("estCost")}</th>
                  <th className="py-1 font-medium">{tr("eventsWithoutCost")}</th>
                </tr>
              </thead>
              <tbody>
                {data.units.map((unit) => (
                  <tr key={unit.unit} className="border-t border-border">
                    <td className="py-1.5 pr-3">{unit.label}</td>
                    <td className="py-1.5 pr-3">{unit.billableUnits.toLocaleString()}</td>
                    <td className="py-1.5 pr-3">{unit.overageUnits.toLocaleString()}</td>
                    <td className="py-1.5 pr-3">{usd(unit.overageUsd)}</td>
                    <td className="py-1.5 pr-3">{usd(unit.estimatedCostUsd)}</td>
                    <td className="py-1.5">{unit.eventsWithoutCost.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <h4 className="text-xs font-medium text-muted-foreground">{tr("monthlyAndAnnual")}</h4>
              <table className="mt-1 w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">{tr("plan")}</th>
                    <th className="py-1 pr-3 font-medium">{tr("paying")}</th>
                    <th className="py-1 pr-3 font-medium">{tr("locations")}</th>
                    <th className="py-1 pr-3 font-medium">{tr("trialing")}</th>
                    <th className="py-1 pr-3 font-medium">{tr("baseMonth")}</th>
                    <th className="py-1 font-medium">{tr("overage")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.cadences.map((row) => (
                    <tr key={row.cadence} className="border-t border-border">
                      <td className="py-1.5 pr-3">
                        {row.cadence === "month" ? tr("monthly") : row.cadence === "year" ? tr("annual") : tr("notYetKnown")}
                      </td>
                      <td className="py-1.5 pr-3">{row.payingPractices}</td>
                      <td className="py-1.5 pr-3">{row.payingLocations}</td>
                      <td className="py-1.5 pr-3">{row.trialingPractices}</td>
                      <td className="py-1.5 pr-3">{usd(row.baseMonthlyRevenueUsd)}</td>
                      <td className="py-1.5">{usd(row.overageUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="text-xs font-medium text-muted-foreground">{tr("unsentOverage")}</h4>
              <ul className="mt-1 space-y-1 text-sm">
                <li>{tr("queuedForStripe")} {data.meterQueue.pendingRows}</li>
                <li>
                  {tr("beforeTheSubscriptionHadOveragePricesNot")}{" "}
                  {data.meterQueue.beforeAttachedRows}
                </li>
                <li>{tr("olderThanStripeAccepts35Days")} {data.meterQueue.tooOldRows}</li>
                <li>{tr("heldForRecoveryReview")} {data.meterQueue.heldRows}</li>
                <li>{tr("noStripeCustomer")} {data.meterQueue.noCustomerRows}</li>
              </ul>
            </div>
          </div>

          {data.topPractices.length > 0 ? (
            <div className="mt-4">
              <h4 className="text-xs font-medium text-muted-foreground">
                {tr("topPracticesByOverage")}
              </h4>
              <table className="mt-1 w-full text-left text-sm">
                <tbody>
                  {data.topPractices.map((practice) => (
                    <tr key={practice.practiceId} className="border-t border-border">
                      <td className="py-1.5 pr-3">{practice.name}</td>
                      <td className="py-1.5 pr-3 text-muted-foreground">
                        {practice.cadence === "year" ? tr("annual") : practice.cadence === "month" ? tr("monthly") : "—"}
                      </td>
                      <td className="py-1.5 pr-3">{usd(practice.overageUsd)} {tr("overage2")}</td>
                      <td className="py-1.5">{usd(practice.estimatedCostUsd)} {tr("cost")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
