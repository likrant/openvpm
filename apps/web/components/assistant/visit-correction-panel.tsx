"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConsentNotice, RecordingStatus } from "@/components/scribe/recorder-parts";
import { trpc } from "@/lib/trpc";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { scribeDocumentLanguage, scribeLanguageForTag } from "@/lib/scribe/language";
import { scribeSections } from "@/lib/scribe/policy";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import type { SoapDraft } from "@/lib/ai/soap-draft";
import type { VisitCorrection } from "@/lib/scribe/visit-correction";

export function VisitCorrectionPanel({ appointmentId, patientId, note, noteVersion, disabled, onApply, onPendingChange }: {
  appointmentId: string;
  patientId: string;
  note: SoapDraft;
  noteVersion: string;
  disabled: boolean;
  onApply: (changes: VisitCorrection["changes"]) => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const t = useTranslations("visitCorrection");
  const locale = useLocale();
  const [instruction, setInstruction] = useState("");
  const instructionRef = useRef(instruction);
  instructionRef.current = instruction;
  const [consent, setConsent] = useState(false);
  const [proposal, setProposal] = useState<VisitCorrection | null>(null);
  const [snapshot, setSnapshot] = useState<{ version: string; note: SoapDraft } | null>(null);
  const [error, setError] = useState("");
  const [overflow, setOverflow] = useState(false);
  const transcribe = trpc.scribe.transcribeSegment.useMutation();
  const transcribeRef = useRef(transcribe.mutateAsync);
  transcribeRef.current = transcribe.mutateAsync;
  const recorder = useScribeRecorder({
    transcribe: useCallback(async ({ clientKey: _key, ...input }) => {
      try { return await transcribeRef.current(input); } catch (problem) { rethrowForRecorder(problem); }
    }, []),
    onText: useCallback((part: string) => {
      setProposal(null);
      const combined = [instructionRef.current, part].filter(Boolean).join(" ");
      if (combined.length > 4000) { setOverflow(true); setError(t("tooLong")); return; }
      instructionRef.current = combined;
      setInstruction(combined);
    }, [t]),
  });
  useUnsavedChangesGuard(recorder.busy || Boolean(instruction.trim()), t("recordingLeave"));
  const correction = trpc.scribe.proposeVisitCorrection.useMutation();
  const pending = Boolean(instruction.trim()) || recorder.busy || correction.isPending || proposal !== null;
  useEffect(() => { onPendingChange(pending); }, [onPendingChange, pending]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);
  const labels = Object.fromEntries(scribeSections(scribeLanguageForTag(locale)).map((section) => [section.key, section.label]));
  const stale = snapshot !== null && snapshot.version !== noteVersion;
  async function prepare() {
    if (!instruction.trim() || recorder.busy || disabled) return;
    setError(""); setProposal(null);
    const original = { version: noteVersion, note };
    setSnapshot(original);
    try {
      const result = await correction.mutateAsync({ appointmentId, patientId, note: original.note, instruction: instruction.trim(), language: scribeDocumentLanguage() });
      setProposal(result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("error"));
    }
  }
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label={t("title")}>
      <h3 className="font-semibold">{t("title")}</h3>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
      <p className="text-sm text-muted-foreground">{t("recoveryNotice")}</p>
      <label className="block text-sm font-medium" htmlFor="visit-correction-instruction">{t("instruction")}</label>
      <textarea id="visit-correction-instruction" value={instruction} disabled={correction.isPending} maxLength={4000} onChange={(event) => { setInstruction(event.target.value); setOverflow(false); setError(""); setProposal(null); }} className="min-h-20 w-full rounded-md border bg-background p-2 text-sm" />
      {consent ? <ConsentNotice onAgree={() => { setConsent(false); void recorder.start(); }} onCancel={() => setConsent(false)} /> : null}
      {recorder.status === "recording" || recorder.status === "paused" ? <RecordingStatus paused={recorder.status === "paused"} interrupted={recorder.interrupted} hearingNothing={recorder.hearingNothing} elapsedSeconds={recorder.elapsedSeconds} level={recorder.level} /> : null}
      <div className="flex flex-wrap gap-2">
        {recorder.status === "recording" || recorder.status === "paused" ? <Button type="button" onClick={() => recorder.stop()}>{t("stop")}</Button> : <Button type="button" variant="outline" disabled={disabled || recorder.busy || correction.isPending} onClick={() => setConsent(true)}>{t("record")}</Button>}
        <Button type="button" disabled={disabled || overflow || recorder.busy || correction.isPending || !instruction.trim()} onClick={() => void prepare()}>{correction.isPending ? t("preparing") : t("prepare")}</Button>
        {recorder.failed ? <Button type="button" variant="outline" onClick={() => recorder.retry()}>{t("retry")}</Button> : null}
      </div>
      {pending ? <p role="status" className="text-sm">{t("finishPending")}</p> : null}
      {pending && (!recorder.busy || recorder.failed) && !correction.isPending ? <Button type="button" variant="ghost" onClick={() => { if (recorder.failed && !window.confirm(t("recordingLeave"))) return; if (recorder.failed) recorder.reset(); setInstruction(""); instructionRef.current = ""; setProposal(null); setSnapshot(null); setError(""); setOverflow(false); }}>{t("clearPending")}</Button> : null}
      {recorder.busy && recorder.status === "idle" ? <p role="status">{t("transcribing")}</p> : null}
      {recorder.error || error ? <p className="text-sm text-destructive" role="alert">{recorder.error || error}</p> : null}
      {proposal && snapshot ? <div className="space-y-3 rounded-md border p-3" aria-live="polite">
        {proposal.question ? <p>{proposal.question}</p> : null}
        {!proposal.question && !proposal.changes.length ? <p>{t("noChanges")}</p> : null}
        {proposal.changes.map((change) => <div key={change.section} className="space-y-1 text-sm">
          <h4 className="font-semibold">{labels[change.section]}</h4>
          <p className="font-medium">{t("before")}</p><p className="whitespace-pre-wrap break-words">{snapshot.note[change.section] || "—"}</p>
          <p className="font-medium">{t("after")}</p><p className="whitespace-pre-wrap break-words">{change.text || "—"}</p>
        </div>)}
        {proposal.changes.length ? <><p className="text-sm text-muted-foreground">{t("reviewNotice")}</p>
          {stale ? <p role="alert" className="text-sm text-destructive">{t("stale")}</p> : null}
          <Button type="button" disabled={disabled || stale || consent || recorder.busy || correction.isPending} onClick={() => { onApply(proposal.changes); setProposal(null); setInstruction(""); }}>{t("apply")}</Button>
          <Button type="button" variant="ghost" onClick={() => setProposal(null)}>{t("discard")}</Button></> : null}
      </div> : null}
    </section>
  );
}
