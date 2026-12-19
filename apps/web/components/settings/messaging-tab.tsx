"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Loader2,
  MessageSquare,
  Phone,
  Send,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  MessagingWizard,
  type MessagingSetupLocation,
} from "@/components/settings/messaging-wizard";
import {
  isMessagingPhoneInputValid,
  MESSAGING_PHONE_MAX_LENGTH,
} from "@/lib/messaging/policy";
import { toast } from "sonner";
import { MessagingRegistrationForm } from "@/components/settings/messaging-registration-form";

const REGISTRATION_BADGE: Record<
  NonNullable<MessagingSetupLocation["messaging"]>["registrationStatus"],
  {
    label: string;
    variant: "success" | "warning" | "destructive" | "secondary";
  }
> = {
  not_started: { label: "Not started", variant: "secondary" },
  pending: { label: "Registration pending", variant: "warning" },
  active: { label: "Active", variant: "success" },
  action_required: { label: "Action required", variant: "warning" },
  failed: { label: "Failed", variant: "destructive" },
  suspended: { label: "Suspended", variant: "destructive" },
};

const EMPTY_MESSAGING_LOCATIONS: MessagingSetupLocation[] = [];
const APPOINTMENT_REMINDER_LEAD_OPTIONS = [24, 48, 72] as const;

function confirmReminderCatchUp(
  action: "enable" | "expand",
  leadHours: (typeof APPOINTMENT_REMINDER_LEAD_OPTIONS)[number],
) {
  const actionLabel =
    action === "enable"
      ? "Enabling automatic reminders"
      : `Increasing the reminder window to ${leadHours} hours`;
  return window.confirm(
    `${actionLabel} may send reminders for existing eligible confirmed appointments on the next hourly run. Continue?`,
  );
}

function hasConfiguredSender(
  messaging: NonNullable<MessagingSetupLocation["messaging"]>,
) {
  return Boolean(
    messaging.senderE164?.trim() || messaging.messagingProfileId?.trim(),
  );
}

export function MessagingTab() {
  const tr = useTranslations("settingsMessagingTab");
  const searchParams = useSearchParams();
  const { data, isLoading, error, refetch } =
    trpc.messaging.getStatus.useQuery();
  const utils = trpc.useUtils();
  const updateReminderSettings =
    trpc.messaging.setAppointmentReminderSettings.useMutation({
      onSuccess: async (_result, variables) => {
        await utils.messaging.getStatus.invalidate();
        toast.success(
          variables.enabled
            ? tr("appointmentRemindersEnabled")
            : tr("appointmentRemindersTurnedOff"),
        );
      },
      onError: (mutationError) => toast.error(mutationError.message),
    });
  const [wizardLocation, setWizardLocation] =
    useState<MessagingSetupLocation | null>(null);
  const openedSetupParam = useRef(false);

  const statusLocations = data?.locations as
    | MessagingSetupLocation[]
    | undefined;
  const setupLocations = statusLocations ?? EMPTY_MESSAGING_LOCATIONS;

  useEffect(() => {
    if (openedSetupParam.current) return;
    if (searchParams.get("setup") !== "texting") return;
    if (!data?.launch.setupAvailable) return;
    const loc = setupLocations.find((l) => !l.messaging) ?? setupLocations[0];
    if (!loc) return;
    openedSetupParam.current = true;
    setWizardLocation(loc);
  }, [data?.launch.setupAvailable, setupLocations, searchParams]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <MessagingLoadError
        message={error.message}
        onRetry={() => void refetch()}
      />
    );
  }

  if (!data) {
    return (
      <MessagingLoadError
        message="Messaging status is unavailable. Retry before changing texting setup."
        onRetry={() => void refetch()}
      />
    );
  }

  const locations = data.locations as MessagingSetupLocation[];
  const usage = data.usage;
  const consent = data.consent;
  const reminderSettings = data.appointmentReminders;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <MessageSquare className="h-5 w-5" /> {tr("messaging")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {tr("textAppointmentRemindersFromEachLocationsOwn")}
        </p>
      </div>

      {data.launch.hosted && !data.launch.setupAvailable ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-medium">{tr("textingIsAControlledClinicPilot")}</p>
          <p className="mt-1">
            {tr("numberSetupIsNotEnabledForThis")}
          </p>
        </div>
      ) : data.launch.hosted && !data.launch.pilotEnabled ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-medium">{tr("outboundTextingIsSafelyOff")}</p>
          <p className="mt-1">
            {tr("yourClinicCanContinueSetupButNo")}
          </p>
        </div>
      ) : null}

      <div className="rounded-lg border border-border bg-card p-4 sm:p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-medium">{tr("automaticAppointmentReminders")}</p>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {tr("sendOneReminderForEachConfirmedAppointment")}
            </p>
          </div>
          <Checkbox
            aria-label={tr("enableAutomaticAppointmentReminders")}
            checked={reminderSettings.enabled}
            disabled={updateReminderSettings.isPending}
            onChange={(event) => {
              const enabled = event.target.checked;
              if (
                enabled &&
                !confirmReminderCatchUp(
                  "enable",
                  reminderSettings.leadHours as 24 | 48 | 72,
                )
              ) {
                return;
              }
              updateReminderSettings.mutate({
                enabled,
                leadHours: reminderSettings.leadHours as 24 | 48 | 72,
              });
            }}
          />
        </div>

        <label className="mt-4 block max-w-xs space-y-1.5 text-sm">
          <span className="font-medium">{tr("sendApproximately")}</span>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50"
            value={reminderSettings.leadHours}
            disabled={updateReminderSettings.isPending}
            onChange={(event) => {
              const leadHours = Number(event.target.value) as 24 | 48 | 72;
              if (
                reminderSettings.enabled &&
                leadHours > reminderSettings.leadHours &&
                !confirmReminderCatchUp("expand", leadHours)
              ) {
                return;
              }
              updateReminderSettings.mutate({
                enabled: reminderSettings.enabled,
                leadHours,
              });
            }}
          >
            {APPOINTMENT_REMINDER_LEAD_OPTIONS.map((hours) => (
              <option key={hours} value={hours}>
                {hours} {tr("hoursBeforeTheAppointment")}
              </option>
            ))}
          </select>
        </label>

        <p className="mt-3 text-xs text-muted-foreground">
          {reminderSettings.enabled
            ? tr("automaticRemindersAreOn")
            : tr("offByDefaultNoAutomaticAppointmentReminders")}
          {tr("enablingRemindersOrIncreasingThisWindowMay")}
        </p>
      </div>

      {data.texting && !data.texting.allowed ? (
        <p
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        >
          {data.texting.message}
        </p>
      ) : null}

      {/* Usage + consent summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryStat
          label={tr("textSegmentsThisPeriod")}
          value={
            usage
              ? usage.includedSms != null
                ? `${usage.smsUsed} / ${usage.includedSms.toLocaleString()}`
                : String(usage.smsUsed)
              : "—"
          }
          hint={usage?.includedSms != null ? "included" : undefined}
        />
        <SummaryStat
          label={tr("clientsOptedIn")}
          value={String(consent?.optedIn ?? 0)}
        />
        <SummaryStat
          label={tr("doNotTextNumbers")}
          value={String(consent?.suppressed ?? 0)}
        />
      </div>

      {/* Per-location setup */}
      <div className="space-y-4">
        {locations.map((loc) => (
          <LocationCard
            key={loc.locationId}
            loc={loc}
            hosted={data.launch.hosted}
            setupAvailable={data.launch.setupAvailable}
            testSendAllowed={data.launch.testSendAllowed}
            onStartSetup={() => setWizardLocation(loc)}
          />
        ))}
        {locations.length === 0 && (
          <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            {tr("addALocationInPracticeInfoTo")}
          </p>
        )}
      </div>

      {data.launch.setupAvailable ||
      locations.some((location) => location.messaging) ? (
        <MessagingRegistrationForm />
      ) : null}

      {data.launch.setupAvailable ? (
        <MessagingWizard
          location={wizardLocation}
          hosted={data.launch.hosted}
          open={Boolean(wizardLocation)}
          onOpenChange={(open) => {
            if (!open) setWizardLocation(null);
          }}
          onChanged={() => utils.messaging.getStatus.invalidate()}
        />
      ) : null}
    </div>
  );
}

function MessagingLoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const tr = useTranslations("settingsMessagingTab");
  return (
    <div className="rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-medium">{tr("unableToLoadMessagingSettings")}</p>
          <p className="mt-1">{message}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="mt-3"
          >
            {tr("retry")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SummaryStat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">
        {value}
        {hint && (
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </p>
    </div>
  );
}

function LocationCard({
  loc,
  hosted,
  setupAvailable,
  testSendAllowed,
  onStartSetup,
}: {
  loc: MessagingSetupLocation;
  hosted: boolean;
  setupAvailable: boolean;
  testSendAllowed: boolean;
  onStartSetup: () => void;
}) {
  const tr = useTranslations("settingsMessagingTab");
  const utils = trpc.useUtils();
  const refresh = () => utils.messaging.getStatus.invalidate();

  return (
    <div className="rounded-lg border border-border bg-card p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="font-medium">{loc.name}</span>
          {loc.isPrimary && <Badge variant="secondary">{tr("primary")}</Badge>}
        </div>
        {loc.messaging && (
          <Badge
            variant={
              REGISTRATION_BADGE[loc.messaging.registrationStatus].variant
            }
          >
            {REGISTRATION_BADGE[loc.messaging.registrationStatus].label}
          </Badge>
        )}
      </div>

      {loc.messaging ? (
        <ConfiguredLocation
          loc={loc}
          hosted={hosted}
          setupAvailable={setupAvailable}
          testSendAllowed={testSendAllowed}
          onChanged={refresh}
        />
      ) : (
        <UnconfiguredLocation
          loc={loc}
          hosted={hosted}
          setupAvailable={setupAvailable}
          onStartSetup={onStartSetup}
        />
      )}
    </div>
  );
}

function ConfiguredLocation({
  loc,
  hosted,
  setupAvailable,
  testSendAllowed,
  onChanged,
}: {
  loc: MessagingSetupLocation;
  hosted: boolean;
  setupAvailable: boolean;
  testSendAllowed: boolean;
  onChanged: () => void;
}) {
  const tr = useTranslations("settingsMessagingTab");
  const m = loc.messaging!;
  const [testTo, setTestTo] = useState("");
  const senderLabel =
    m.senderE164?.trim() || m.messagingProfileId?.trim() || "—";
  const canEnableSending =
    m.registrationStatus === "active" &&
    hasConfiguredSender(m) &&
    m.launchEligible !== false &&
    m.providerProfileAttestationFresh !== false;
  const waitingForProviderVerification =
    m.registrationStatus === "active" &&
    hasConfiguredSender(m) &&
    m.launchEligible !== false &&
    m.providerProfileAttestationFresh === false;
  const canSendTest =
    testSendAllowed &&
    m.enabled &&
    canEnableSending &&
    isMessagingPhoneInputValid(testTo);

  const setEnabled = trpc.messaging.setEnabled.useMutation({
    onSuccess: () => onChanged(),
    onError: (e) => toast.error(e.message),
  });
  const testSend = trpc.messaging.testSend.useMutation({
    onSuccess: () => toast.success(tr("testMessageSent")),
    onError: (e) => toast.error(e.message),
  });
  const reconcileSetup = trpc.messaging.provisionNumber.useMutation({
    onSuccess: () => {
      toast.success(
        tr("providerSetupReconciledNoAdditionalNumberWas"),
      );
      onChanged();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Phone className="h-4 w-4 text-muted-foreground" />
        <span className="font-medium">{senderLabel}</span>
        {m.numberSource && (
          <Badge variant="outline">
            {m.numberSource === "hosted"
              ? tr("yourExistingNumber")
              : m.numberSource === "purchased"
                ? tr("newLocalNumber")
                : tr("tollFree")}
          </Badge>
        )}
      </div>

      {m.registrationDetail && m.registrationStatus !== "active" && (
        <p className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
          {m.registrationDetail}
        </p>
      )}

      {waitingForProviderVerification ? (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <p className="font-medium">{tr("providerSafetyCheckRequired")}</p>
          <p className="mt-1">
            {tr("openVPMMustVerifyTheExactTextingProfile")}
          </p>
        </div>
      ) : null}

      {m.registrationStatus === "failed" && !m.enabled && setupAvailable ? (
        <Button
          variant="outline"
          disabled={reconcileSetup.isPending}
          onClick={() =>
            reconcileSetup.mutate({
              locationId: loc.locationId,
              mode: "buy",
              action: "resume",
            })
          }
        >
          {reconcileSetup.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : null}
          {tr("reconcileProviderSetup")}
        </Button>
      ) : m.registrationStatus === "failed" && !m.enabled ? (
        <p className="text-xs text-muted-foreground">
          {hosted
            ? tr("openVPMSupportMustReviewThisFailedPilot")
            : tr("yourOpenVPMAdministratorMustEnableProvisioningBefore")}
        </p>
      ) : null}

      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={m.enabled}
          disabled={setEnabled.isPending || (!m.enabled && !canEnableSending)}
          onChange={(e) =>
            setEnabled.mutate({
              locationId: loc.locationId,
              enabled: e.target.checked,
            })
          }
        />
        {tr("sendingEnabled")}
      </label>

      {testSendAllowed ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
          <label className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {tr("sendATestMessageTo")}
            </span>
            <Input
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              maxLength={MESSAGING_PHONE_MAX_LENGTH}
              placeholder="+1 555 555 0123"
              className="w-48"
            />
          </label>
          <Button
            variant="outline"
            disabled={!canSendTest || testSend.isPending}
            onClick={() =>
              testSend.mutate({
                locationId: loc.locationId,
                to: testTo.trim(),
                requestId: crypto.randomUUID(),
              })
            }
          >
            {testSend.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Send className="mr-2 h-4 w-4" />
            )}
            {tr("sendTest")}
          </Button>
        </div>
      ) : (
        <p className="border-t border-border pt-4 text-xs text-muted-foreground">
          {tr("arbitraryTestDestinationsAreDisabledForHosted")}
        </p>
      )}
    </div>
  );
}

function UnconfiguredLocation({
  loc,
  hosted,
  setupAvailable,
  onStartSetup,
}: {
  loc: MessagingSetupLocation;
  hosted: boolean;
  setupAvailable: boolean;
  onStartSetup: () => void;
}) {
  const tr = useTranslations("settingsMessagingTab");
  return (
    <div className="mt-4 rounded-xl border border-dashed border-border bg-muted/20 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-medium">{tr("textingIsNotSetUpYet")}</p>
          <p className="text-sm text-muted-foreground">
            {setupAvailable
              ? tr("startAGuidedSetupAndChooseA")
              : hosted
                ? tr("openVPMWillEnableNumberSetupAfterYour")
                : tr("numberSetupIsDisabledByYourOpenVPM")}
          </p>
          {loc.existingPhone ? (
            <p className="text-xs text-muted-foreground">
              {tr("existingPhoneOnFile")} {loc.existingPhone}
            </p>
          ) : null}
        </div>
        {setupAvailable ? (
          <Button onClick={onStartSetup} className="shrink-0">
            {tr("setUpTexting")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
