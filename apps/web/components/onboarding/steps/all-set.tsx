"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { StartFreeTrial } from "@/components/layout/preview-allotments";
import Link from "next/link";
import { CalendarPlus, CreditCard, UserPlus } from "lucide-react";
import { FirstDayRecommendations } from "@/components/onboarding/first-day-recommendations";
import { trpc } from "@/lib/trpc";
import { TRIAL_DAYS } from "@/lib/billing/plans";
import type { JourneyState, StepHandle } from "../journey-types";

/**
 * Closing step: turn setup momentum into the first real clinic action. The
 * overlay completes guided setup and routes to the action named here. A clinic
 * still in its preview goes to the same first real visit; starting the trial
 * is offered alongside it rather than in its place.
 */
export function AllSetStep({
  register,
  state,
}: {
  register: (h: StepHandle) => void;
  state: JourneyState;
}) {
  const tr = useTranslations("onboardingStepsAllSet");
  const hasImportedData = state.hasImportedData;
  const subscription = trpc.subscription.get.useQuery(undefined, {
    retry: false,
  });
  const inPreview = subscription.data?.previewActive === true;

  useEffect(() => {
    register({
      continueLabel: hasImportedData
        ? "Book the first appointment"
        : "Add the first real client",
      onContinue: async () => true,
    });
  }, [hasImportedData, register]);

  const Icon = hasImportedData ? CalendarPlus : UserPlus;

  return (
    <div className="space-y-7">
      {inPreview ? (
        <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <CreditCard className="h-5 w-5" />
          </span>
          <div className="max-w-3xl text-sm leading-6 text-slate-700">
            <p className="font-medium text-slate-900">
              {tr("yourClinicIsOpenInPreviewWith")}
            </p>
            <p className="mt-1">
              {subscription.data?.previewRemaining ? tr("useAISendVisitFormsAndClient") : tr("yourPreviewLetsYouAddRealClients", { tRIALDAYS: String(TRIAL_DAYS) })}
            </p>
            {subscription.data?.previewRemaining ? <StartFreeTrial resumeSetup /> : <Link
              href="/settings?tab=billing&from=setup"
              className="mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
            >
              {tr("startMyFreeTrialNow")}
            </Link>}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </span>
        <p className="max-w-3xl text-sm leading-6 text-slate-600">
          {hasImportedData
            ? tr("yourReviewedRecordsAreSavedStartWith")
            : tr("yourClinicBasicsAreSavedStartWith")}
        </p>
      </div>

      <FirstDayRecommendations hasImportedData={hasImportedData} />
    </div>
  );
}
