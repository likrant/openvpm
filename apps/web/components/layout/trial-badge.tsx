"use client";

import { useTranslations } from "next-intl";
import { PreviewPill } from "./preview-allotments";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { AlertTriangle, Clock, CreditCard, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { trialCalendarDaysLeft } from "@/lib/billing/trial-days";

/**
 * Trial countdown / read-only indicator in the TopBar. Admin-only and hidden on
 * self-host (billing not enforced) or once a paid subscription is active.
 * During the trial the badge opens the single native billing surface where the
 * clinic can compare monthly and annual billing before entering Stripe.
 */
export function TrialBadge() {
  const tr = useTranslations("layoutTrialBadge");
  const { data: session, status } = useSession();
  const isAdmin = status === "authenticated" && session?.user?.role === "admin";

  const subscription = trpc.subscription.get.useQuery(undefined, {
    enabled: isAdmin,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const { data, isLoading, error } = subscription;
  if (!isAdmin) return null;

  if (isLoading) {
    return (
      <span
        aria-label={tr("checkingBillingStatus")}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium text-muted-foreground"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {tr("billing")}
      </span>
    );
  }

  if (error || !data) {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        {tr("billingStatusUnavailable")}
      </Link>
    );
  }

  if (!data.billingEnforced || data.billingStatus === "active") {
    return null;
  }

  if (data.billingStatus === "past_due") {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
      >
        <CreditCard className="h-3.5 w-3.5" />
        {tr("paymentRetryingReviewBilling")}
      </Link>
    );
  }

  if (data.billingStatus === "unpaid") {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
      >
        <CreditCard className="h-3.5 w-3.5" />
        {tr("paymentUnpaidReadOnly")}
      </Link>
    );
  }

  // A Stripe subscription can legitimately remain `trialing` after Checkout
  // while the saved card waits for the free trial to end. Never offer another
  // Checkout in that state; it could create a duplicate subscription.
  if (data.hasSubscription) {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-100"
      >
        <CreditCard className="h-3.5 w-3.5" />
        {tr("billingConnectedManageBilling")}
      </Link>
    );
  }

  if (data.previewRemaining && data.previewEndsAt) {
    return <PreviewPill label={data.previewActive ? previewTimeLeftLabel(data.previewEndsAt) : tr("previewEnded")}
      remaining={data.previewActive ? data.previewRemaining : null} refresh={() => void subscription.refetch()} />;
  }

  if (data.previewActive && data.previewEndsAt) {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-100"
      >
        <Clock className="h-3.5 w-3.5" />
        {previewTimeLeftLabel(data.previewEndsAt)} {tr("startFreeTrial")}
      </Link>
    );
  }

  if (data.billingStatus === "none" && !data.trialEndsAt) {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-100"
      >
        <CreditCard className="h-3.5 w-3.5" />
        {tr("startTrialAddACard")}
      </Link>
    );
  }

  const trialing = data.billingStatus === "trialing" && data.trialEndsAt;
  if (trialing) {
    const days = trialCalendarDaysLeft(data.trialEndsAt, data.timezone) ?? 0;
    const urgent = days <= 3;
    return (
      <Link
        href="/settings?tab=billing"
        aria-label={tr("activateAccount")}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
          urgent
            ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
            : "border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100",
        )}
      >
        <Clock className="h-3.5 w-3.5" />
        {days === 0
          ? tr("trialEndsToday")
          : tr("dayLeftInTrial", { days: String(days), value: String(days === 1 ? "" : "s") })}
        <span className="font-semibold">{tr("activateAccount2")}</span>
      </Link>
    );
  }

  // Billing enforced, not trialing, no full access → lapsed / read-only.
  if (!data.hasFullAccess) {
    return (
      <Link
        href="/settings?tab=billing"
        className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20"
      >
        <Clock className="h-3.5 w-3.5" />
        {tr("trialEndedReadOnlyTurnItBack")}
      </Link>
    );
  }

  return null;
}

/** "Preview: 2 days left", or hours on the last day. */
export function previewTimeLeftLabel(
  endsAt: Date | string,
  now: Date = new Date(),
): string {
  const msLeft = new Date(endsAt).getTime() - now.getTime();
  const hours = Math.max(1, Math.ceil(msLeft / (60 * 60 * 1000)));
  if (hours < 24) return `Preview: ${hours}h left`;
  const days = Math.ceil(hours / 24);
  return `Preview: ${days} day${days === 1 ? "" : "s"} left`;
}
