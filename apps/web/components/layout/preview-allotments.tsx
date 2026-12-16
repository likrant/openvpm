"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { isSafeCheckoutRedirectUrl } from "@/lib/checkout-redirect";
import { workspaceCheckoutReturn } from "@/lib/billing/checkout-return-path";
import {
  PREVIEW_LIMITS,
  PREVIEW_LABELS,
  PREVIEW_VERIFY_ADMIN,
  TRIAL_ACTION,
  type PreviewBalance,
  type PreviewResource,
} from "@/lib/billing/preview-allotments";
import type { BillingCadence } from "@/lib/billing/catalog";

export function StartFreeTrial({
  cadence = "month",
  disabled,
  resumeSetup = false,
}: {
  cadence?: BillingCadence;
  disabled?: boolean;
  resumeSetup?: boolean;
}) {
  const tr = useTranslations("layoutPreviewAllotments");
  const checkout = trpc.subscription.createCheckout.useMutation({
    onSuccess: ({ url }) => {
      if (isSafeCheckoutRedirectUrl(url)) window.location.assign(url);
      else toast.error(tr("checkoutIsUnavailableTryAgainInA"));
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <Button
      size="sm"
      disabled={disabled || checkout.isPending}
      onClick={() => {
        checkout.mutate({
          tier: "cloud",
          billingCadence: cadence,
          returnTo: resumeSetup
            ? "setup"
            : workspaceCheckoutReturn(
                window.location.pathname,
                window.location.search,
              ),
        });
      }}
    >
      {checkout.isPending ? tr("openingCheckout") : tr("startFreeTrial")}
    </Button>
  );
}

export function PreviewAllotments({
  remaining,
}: {
  remaining: PreviewBalance;
}) {
  const tr = useTranslations("layoutPreviewAllotments");
  return (
    <div className="space-y-2 text-sm">
      <ul className="space-y-1">
        {(Object.keys(PREVIEW_LIMITS) as PreviewResource[]).map((resource) => (
          <li key={resource}>
            {resource === "uploadBytes"
              ? tr("ofMBOfUploadsLeft", { value: String(Number((remaining.uploadBytes / 1048576).toFixed(2))), uploadBytes1048576: String(PREVIEW_LIMITS.uploadBytes / 1048576) })
              : tr("ofLeft", { remainingResource: String(remaining[resource]), pREVIEWLIMITSResource: String(PREVIEW_LIMITS[resource]), pREVIEWLABELSResource: String(PREVIEW_LABELS[resource]) })}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {tr("eachAssistantRequestScribeDraftOrTranscribed")}
      </p>
      <p className="text-xs text-muted-foreground">{PREVIEW_VERIFY_ADMIN}</p>
    </div>
  );
}

export function PreviewRefusalAction({ message }: { message: string | null }) {
  const tr = useTranslations("layoutPreviewAllotments");
  const { data } = useSession();
  if (!message?.endsWith(TRIAL_ACTION)) return null;
  return data?.user?.role === "admin" ? (
    <StartFreeTrial />
  ) : (
    <span>{tr("askYourAdministratorToStartTheTrial")}</span>
  );
}

export function PreviewPill({
  label,
  remaining,
  refresh,
}: {
  label: string;
  remaining: PreviewBalance | null;
  refresh: () => void;
}) {
  const tr = useTranslations("layoutPreviewAllotments");
  const details = useRef<HTMLDetailsElement>(null);
  const queryClient = useQueryClient();
  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (
          event.type === "updated" &&
          event.action.type === "error" &&
          event.action.error instanceof Error &&
          event.action.error.message.endsWith(TRIAL_ACTION) &&
          details.current
        ) {
          details.current.open = true;
        }
      }),
    [queryClient],
  );
  return (
    <details
      ref={details}
      data-preview-allotments
      className="relative"
      onToggle={(event) => {
        if (event.currentTarget.open) refresh();
      }}
    >
      <summary className="cursor-pointer rounded-full border px-3 py-1 text-xs font-medium">
        <span className="sm:hidden">{tr("preview")}</span>
        <span className="hidden sm:inline">{label}</span>
      </summary>
      <div className="fixed right-3 z-50 mt-2 w-64 space-y-3 rounded-lg border bg-card p-4 shadow-lg sm:absolute sm:right-0">
        {remaining && <PreviewAllotments remaining={remaining} />}
        <p className="text-xs">{tr("noChargeTodayEverythingYouSetUp")}</p>
        <StartFreeTrial />
      </div>
    </details>
  );
}
