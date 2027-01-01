"use client";

import { useTranslations } from "next-intl";
import { Loader2, Mic } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Small pieces shared by every place Scribe records: the chart, and the phone
 * page behind a QR link.
 */

export function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function RecordingStatus({
  paused,
  interrupted = false,
  hearingNothing = false,
  elapsedSeconds,
  level,
}: {
  paused: boolean;
  /** The browser suspended the recording behind our back. */
  interrupted?: boolean;
  /** Recording, but nothing at speech level for a while. */
  hearingNothing?: boolean;
  elapsedSeconds: number;
  level: number;
}) {
  const tr = useTranslations("scribeRecorderParts");
  const stopped = paused || interrupted;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-sm font-medium" role="status">
          <span
            aria-hidden="true"
            className={
              stopped
                ? "h-2.5 w-2.5 rounded-full bg-muted-foreground"
                : "h-2.5 w-2.5 animate-pulse rounded-full bg-destructive motion-reduce:animate-none"
            }
          />
          {interrupted ? tr("recordingInterrupted") : paused ? tr("paused") : tr("recording")}
        </span>
        <span className="font-mono text-sm tabular-nums">
          {formatClock(elapsedSeconds)}
        </span>
        <MicLevel level={stopped ? 0 : level} />
      </div>
      {interrupted ? (
        <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
          {tr("somethingElseTookOverTheMicrophoneSo")}
        </p>
      ) : hearingNothing ? (
        <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
          {tr("scribeIsntHearingAnythingIfPeopleAre")}
        </p>
      ) : null}
    </div>
  );
}

const LEVEL_BARS = 12;

/** A small input meter: bars that light up with how loud the room is. */
function MicLevel({ level }: { level: number }) {
  const tr = useTranslations("scribeRecorderParts");
  const lit = Math.round(Math.min(1, Math.max(0, level)) * LEVEL_BARS);
  return (
    <div
      className="flex h-4 items-end gap-0.5"
      role="meter"
      aria-label={tr("microphoneLevel")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(level * 100)}
    >
      {Array.from({ length: LEVEL_BARS }, (_, bar) => (
        <span
          key={bar}
          className={
            bar < lit
              ? "h-full w-1 rounded-sm bg-primary"
              : "h-1.5 w-1 rounded-sm bg-muted-foreground/30"
          }
        />
      ))}
    </div>
  );
}

/**
 * The clinic's plan is holding AI back (on the hosted service: a trial with
 * no card yet, or a lapsed subscription). Shown in place of the record
 * buttons, so nobody records a visit that cannot be written up.
 */
export function ScribePlanNotice({
  blocked,
  canManage,
}: {
  blocked: { needsCard: boolean; message: string };
  canManage: boolean;
}) {
  const tr = useTranslations("scribeRecorderParts");
  return (
    <div className="space-y-2 text-sm" role="status">
      <p>
        {blocked.needsCard
          ? tr("scribeUsesOpenVPMAIWhichStartsOnce")
          : blocked.message}
      </p>
      {canManage ? (
        <Button asChild size="sm">
          <a href="/settings?tab=billing">
            {blocked.needsCard ? tr("addACardToStartUsingScribe") : tr("openBilling")}
          </a>
        </Button>
      ) : (
        <p className="text-muted-foreground">{tr("askAPracticeAdministrator")}</p>
      )}
    </div>
  );
}

export function ConsentNotice({
  onAgree,
  onCancel,
  agreeLabel,
  pending = false,
}: {
  onAgree: () => void;
  onCancel: () => void;
  agreeLabel?: string;
  pending?: boolean;
}) {
  const tr = useTranslations("scribeRecorderParts");
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {tr.rich("recordingConsent", {
          span: (chunks) => <span className="font-medium">{chunks}</span>,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onAgree} disabled={pending}>
          {pending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Mic className="mr-2 h-4 w-4" />
          )}
          {agreeLabel ?? tr("everyoneAgreesStartRecording")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          {tr("cancel")}
        </Button>
      </div>
    </div>
  );
}
