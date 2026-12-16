"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export interface UsageCardUnit {
  unit: string;
  label: string;
  used: number;
  limit: number | null;
  trial: boolean;
  perLocation: number;
  locations: number;
  overagePriceUsd: number;
  overageUnits: number;
  overageUsd: number;
  projectedOverageUnits: number;
  projectedOverageUsd: number;
  warning: number;
}

export interface UsageCardData {
  periodStart: string;
  periodEnd: string;
  trial: boolean;
  /** False until usage above the allowance is charged; overage is then left out. */
  overageBilled: boolean;
  units: UsageCardUnit[];
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function UnitMeter({
  unit,
  overageBilled,
}: {
  unit: UsageCardUnit;
  overageBilled: boolean;
}) {
  const tr = useTranslations("billingUsageCard");
  const limit = unit.limit ?? 0;
  const percent = limit > 0 ? Math.min(100, Math.round((unit.used / limit) * 100)) : 0;
  const unavailable = unit.trial && limit === 0;
  return (
    <div className="rounded-md border border-border bg-background p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">{unit.label}</h4>
        <p className="text-xs text-muted-foreground">
          {unavailable
            ? tr("afterFirstPaidInvoice")
            : unit.trial
              ? tr("trialLimit")
              : tr("location", { value: String(unit.perLocation.toLocaleString()), locations: String(unit.locations), value3: String(unit.locations === 1 ? "" : "s") })}
        </p>
      </div>
      {unavailable ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {tr("textingStartsAfterYourFirstPaidInvoice")}
        </p>
      ) : (
        <>
          <p className="mt-2 font-heading text-xl font-semibold">
            {unit.used.toLocaleString()}
            <span className="text-sm font-normal text-muted-foreground">
              {" "}
              {tr("of")} {limit.toLocaleString()} {unit.trial ? tr("inYourTrial") : tr("included")}
            </span>
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={tr("used", { label: String(unit.label) })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className={cn(
                "h-full rounded-full",
                unit.warning >= 100
                  ? "bg-amber-500"
                  : unit.warning >= 80
                    ? "bg-sky-500"
                    : "bg-primary",
              )}
              style={{ width: `${percent}%` }}
            />
          </div>
          {unit.trial ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {unit.used >= limit
                ? tr("usedUpMoreAreAvailableWhenYour")
                : tr("trialsHaveNoOverageChargesThisStops")}
            </p>
          ) : !overageBilled ? null : (
            <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
              <div className="flex justify-between gap-2">
                <dt>{tr("overageSoFar")}</dt>
                <dd>
                  {unit.overageUnits.toLocaleString()} · {formatUsd(unit.overageUsd)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>{tr("projectedByPeriodEnd")}</dt>
                <dd>{formatUsd(unit.projectedOverageUsd)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>{tr("aboveTheAllowance")}</dt>
                <dd>{formatUsd(unit.overagePriceUsd)} {tr("each")}</dd>
              </div>
            </dl>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Settings → Plan & Billing: each usage meter for the current usage period,
 * with the allowance (or trial limit), what has been used, and, once overage
 * is charged, the overage accrued and projected at the current pace.
 */
export function UsageCard({ usage }: { usage: UsageCardData }) {
  const tr = useTranslations("billingUsageCard");
  const metered = usage.units.filter((unit) => unit.limit !== null);
  if (metered.length === 0) return null;
  const projected = metered.reduce((sum, unit) => sum + unit.projectedOverageUsd, 0);
  return (
    <section className="mt-5 border-t border-border pt-4" aria-labelledby="usage-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="usage-heading" className="text-sm font-semibold">
          {usage.trial ? tr("trialUsage") : tr("usageThisPeriod")}
        </h3>
        <p className="text-xs text-muted-foreground">
          {formatDate(usage.periodStart)} – {formatDate(usage.periodEnd)}
        </p>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {metered.map((unit) => (
          <UnitMeter key={unit.unit} unit={unit} overageBilled={usage.overageBilled} />
        ))}
      </div>
      {!usage.trial ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {!usage.overageBilled
            ? ""
            : projected > 0
              ? tr("atTheCurrentPaceAboutOfOverage", { value: String(formatUsd(projected)) })
              : tr("noOverageExpectedThisPeriodAtThe")}
          {tr("usageResetsAtTheStartOfEach")}
        </p>
      ) : null}
    </section>
  );
}
