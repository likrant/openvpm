"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { scribeDocumentLanguage, scribeLanguageForTag } from "@/lib/scribe/language";
import { SCRIBE_CORRECTION_MAX_LENGTH, scribeSections } from "@/lib/scribe/policy";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import type { SoapDraft } from "@/lib/ai/soap-draft";
import type { VisitCorrection } from "@/lib/scribe/visit-correction";

export function useVisitCorrection({
  actor,
  saved,
  appointmentId,
  patientId,
  note,
  noteVersion,
  disabled,
  onApply,
  onPendingChange,
}: {
  actor: string;
  saved: boolean;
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
      try {
        return await transcribeRef.current({ ...input, language: scribeDocumentLanguage() });
      } catch (problem) {
        rethrowForRecorder(problem);
      }
    }, []),
    onText: useCallback(
      (part: string) => {
        setProposal(null);
        const combined = [instructionRef.current, part].filter(Boolean).join(" ");
        if (combined.length > SCRIBE_CORRECTION_MAX_LENGTH) {
          setOverflow(true);
          setError(t("tooLong"));
          return;
        }
        instructionRef.current = combined;
        setInstruction(combined);
      },
      [t],
    ),
  });
  const correction = trpc.scribe.proposeVisitCorrection.useMutation();
  const recovery = trpc.scribe.correctionRecovery.useMutation({ gcTime: 0 });
  const request = useRef(recovery.mutateAsync);
  request.current = recovery.mutateAsync;
  const key = "scribe-recovery-v1/" + [actor, appointmentId, patientId].join("/");
  const previous = useRef<string | null>(null);
  const skipFirstSave = useRef(false);
  const applying = useRef<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "saving" | "stored" | "failed" | "blocked">(
    "loading",
  );
  const [restored, setRestored] = useState(false);
  const [saveAttempt, retrySave] = useState(0);
  const [attempt, retry] = useState(0);
  const current = useRef({ noteVersion, note });
  current.current = { noteVersion, note };
  const locked = state === "loading" || state === "blocked";
  const pending =
    locked ||
    Boolean(instruction.trim()) ||
    recorder.busy ||
    correction.isPending ||
    proposal !== null ||
    (state === "failed" && !!previous.current) ||
    !!applying.current;
  useUnsavedChangesGuard(
    recorder.busy || state === "saving" || state === "failed" || (state !== "stored" && !!instruction.trim()),
    t("recordingLeave"),
  );

  useEffect(() => {
    let cancelled = false;
    async function read() {
      try {
        for (const name of Object.keys(localStorage)) {
          if (
            name.startsWith("scribe-recovery-v1/") &&
            Number(localStorage.getItem(name)?.split(".")[0]) <= Date.now()
          )
            localStorage.removeItem(name);
        }
        const value = (previous.current = localStorage.getItem(key));
        if (!value) {
          setState("ready");
          return;
        }
        const source = current.current;
        const result = await request.current({
          appointmentId,
          patientId,
          action: { kind: "restore", token: value.split(".")[1]!, version: source.noteVersion },
        });
        if (cancelled) return;
        if (result.kind === "restored") {
          skipFirstSave.current = true;
          setInstruction(result.instruction);
          setProposal(result.proposal);
          setSnapshot({ version: source.noteVersion, note: source.note });
          setRestored(true);
          if (result.stale) setError(t("stale"));
        }
        setState(result.kind === "restored" ? "stored" : "ready");
      } catch {
        if (!cancelled) setState("blocked");
      }
    }
    function changed(event: StorageEvent) {
      if ((event.key === key || event.key === null) && event.newValue !== previous.current) {
        setState("failed");
      }
    }
    void read();
    window.addEventListener("storage", changed);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", changed);
    };
  }, [key, appointmentId, patientId, attempt, t]);

  const sourceVersion = proposal && snapshot ? snapshot.version : noteVersion;
  useEffect(() => {
    if (locked) return;
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    if (applying.current && !instruction && (!saved || applying.current === noteVersion)) return;
    applying.current = null;
    let cancelled = false;
    function replace(value: string | null) {
      if (localStorage.getItem(key) !== previous.current)
        throw new Error("Another tab changed this correction");
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      previous.current = value;
    }
    if (!instruction.trim()) {
      try {
        replace(null);
        setState("ready");
        setRestored(false);
      } catch {
        setState("failed");
      }
      return;
    }
    setState("saving");
    const timer = window.setTimeout(async () => {
      try {
        const result = await request.current({
          appointmentId,
          patientId,
          action: { kind: "save", instruction, proposal, version: sourceVersion },
        });
        if (cancelled || result.kind !== "saved") return;
        replace(result.expires + "." + result.token);
        setState("stored");
      } catch {
        if (!cancelled) setState("failed");
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    saveAttempt,
    appointmentId,
    patientId,
    key,
    instruction,
    proposal,
    sourceVersion,
    locked,
    saved,
    noteVersion,
  ]);

  useEffect(() => {
    onPendingChange(pending);
  }, [onPendingChange, pending]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);
  const labels = Object.fromEntries(
    scribeSections(scribeLanguageForTag(locale)).map((section) => [section.key, section.label]),
  );
  const stale = snapshot !== null && snapshot.version !== noteVersion;
  function applyCorrection() {
    if (!proposal || stale || state !== "stored") return;
    try {
      if (localStorage.getItem(key) !== previous.current) {
        setState("failed");
        return;
      }
    } catch {
      setState("failed");
      return;
    }
    if (proposal.changes.some((change) => note[change.section] !== change.text)) {
      applying.current = noteVersion;
    }
    onApply(proposal.changes);
    setProposal(null);
    setInstruction("");
  }

  function discard() {
    if ((recorder.failed || locked || applying.current) && !window.confirm(t("recordingLeave"))) return;
    try {
      if (localStorage.getItem(key) !== previous.current) {
        setState("loading");
        retry((n) => n + 1);
      } else {
        localStorage.removeItem(key);
        previous.current = null;
        setState("ready");
      }
    } catch {
      setState("failed");
    }
    if (recorder.failed) recorder.reset();
    applying.current = null;
    setInstruction("");
    instructionRef.current = "";
    setProposal(null);
    setSnapshot(null);
    setRestored(false);
    setError("");
    setOverflow(false);
  }

  async function prepare() {
    if (!instruction.trim() || recorder.busy || disabled) return;
    setError("");
    setProposal(null);
    const original = { version: noteVersion, note };
    setSnapshot(original);
    try {
      const result = await correction.mutateAsync({
        appointmentId,
        patientId,
        note: original.note,
        instruction: instruction.trim(),
        language: scribeDocumentLanguage(),
      });
      setProposal(result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("error"));
    }
  }

  return {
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
    correction: { isPending: correction.isPending },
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
  };
}
