"use client";
import { Button } from "@/components/ui/button";
import { ConsentNotice, RecordingStatus } from "@/components/scribe/recorder-parts";
import { SCRIBE_CORRECTION_MAX_LENGTH } from "@/lib/scribe/policy";
import { useVisitCorrection } from "./use-visit-correction";
export function VisitCorrectionPanel(props: Parameters<typeof useVisitCorrection>[0]) {
  const {
    note,
    disabled,
    t,
    instruction,
    setInstruction,
    consent,
    setConsent,
    proposal,
    setProposal,
    snapshot,
    error,
    setError,
    overflow,
    setOverflow,
    recorder,
    correction,
    key,
    state,
    setState,
    restored,
    retrySave,
    retry,
    locked,
    pending,
    labels,
    stale,
    applyCorrection,
    discard,
    prepare,
  } = useVisitCorrection(props);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label={t("title")}>
      <h3 className="font-semibold">{t("title")}</h3>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
      <p className="text-sm text-muted-foreground">{t("recoveryNotice")}</p>
      {restored && <p role="status">{t("restored")}</p>}
      {state === "stored" && <p role="status">{t("stored")}</p>}
      {(state === "saving" || state === "loading") && <p role="status">{t("saving")}</p>}
      {(state === "blocked" || state === "failed") && <p role="alert">{t("storageError")}</p>}
      {state === "failed" && (
        <Button type="button" onClick={() => retrySave((n) => n + 1)}>
          {t("retrySave")}
        </Button>
      )}
      {state === "blocked" && (
        <Button
          type="button"
          onClick={() => {
            setState("loading");
            retry((n) => n + 1);
          }}
        >
          {t("retrySave")}
        </Button>
      )}
      <label className="block text-sm font-medium" htmlFor="visit-correction-instruction">
        {t("instruction")}
      </label>
      <textarea
        id="visit-correction-instruction"
        value={instruction}
        disabled={locked || correction.isPending}
        maxLength={SCRIBE_CORRECTION_MAX_LENGTH}
        onChange={(event) => {
          setInstruction(event.target.value);
          setOverflow(false);
          setError("");
          setProposal(null);
        }}
        className="min-h-20 w-full rounded-md border bg-background p-2 text-sm"
      />
      {consent ? (
        <ConsentNotice
          onAgree={() => {
            setConsent(false);
            void recorder.start();
          }}
          onCancel={() => setConsent(false)}
        />
      ) : null}
      {recorder.status === "recording" || recorder.status === "paused" ? (
        <RecordingStatus
          paused={recorder.status === "paused"}
          interrupted={recorder.interrupted}
          hearingNothing={recorder.hearingNothing}
          elapsedSeconds={recorder.elapsedSeconds}
          level={recorder.level}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {recorder.status === "recording" || recorder.status === "paused" ? (
          <Button type="button" onClick={() => recorder.stop()}>
            {t("stop")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={locked || disabled || recorder.busy || correction.isPending}
            onClick={() => setConsent(true)}
          >
            {t("record")}
          </Button>
        )}
        <Button
          type="button"
          disabled={disabled || overflow || recorder.busy || correction.isPending || !instruction.trim()}
          onClick={() => void prepare()}
        >
          {correction.isPending ? t("preparing") : t("prepare")}
        </Button>
        {recorder.failed ? (
          <Button type="button" variant="outline" onClick={() => recorder.retry()}>
            {t("retry")}
          </Button>
        ) : null}
      </div>
      {pending ? (
        <p role="status" className="text-sm">
          {t("finishPending")}
        </p>
      ) : null}
      {pending && state !== "loading" && (!recorder.busy || recorder.failed) && !correction.isPending ? (
        <Button type="button" variant="ghost" onClick={discard}>
          {t("clearPending")}
        </Button>
      ) : null}
      {recorder.busy && recorder.status === "idle" ? <p role="status">{t("transcribing")}</p> : null}
      {recorder.error || error ? (
        <p className="text-sm text-destructive" role="alert">
          {recorder.error || error}
        </p>
      ) : null}
      {proposal && snapshot ? (
        <div className="space-y-3 rounded-md border p-3" aria-live="polite">
          {proposal.question ? <p>{proposal.question}</p> : null}
          {!proposal.question && !proposal.changes.length ? <p>{t("noChanges")}</p> : null}
          {proposal.changes.map((change) => (
            <div key={change.section} className="space-y-1 text-sm">
              <h4 className="font-semibold">{labels[change.section]}</h4>
              <p className="font-medium">{t("before")}</p>
              <p className="whitespace-pre-wrap break-words">{snapshot.note[change.section] || "—"}</p>
              <p className="font-medium">{t("after")}</p>
              <p className="whitespace-pre-wrap break-words">{change.text || "—"}</p>
            </div>
          ))}
          {proposal.changes.length ? (
            <>
              <p className="text-sm text-muted-foreground">{t("reviewNotice")}</p>
              {stale ? (
                <p role="alert" className="text-sm text-destructive">
                  {t("stale")}
                </p>
              ) : null}
              <Button
                type="button"
                disabled={
                  state !== "stored" || disabled || stale || consent || recorder.busy || correction.isPending
                }
                onClick={applyCorrection}
              >
                {t("apply")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setProposal(null)}>
                {t("discard")}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
