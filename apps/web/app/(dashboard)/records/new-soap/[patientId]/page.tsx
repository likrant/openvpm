"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ArrowLeft,
  ClipboardList,
  Loader2,
  Save,
  ShieldAlert,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/common/empty-state";
import { CapturePhotos } from "@/components/records/capture-photos";
import {
  useVisitScribe,
  VisitScribePanel,
} from "@/components/scribe/visit-scribe-panel";
import type { SoapDraft } from "@/lib/ai/soap-draft";
import { VisitSummary } from "@/components/assistant/visit-summary";
import { useVisitReview, VisitReview } from "@/components/assistant/visit-review";
import { VisitCorrectionPanel } from "@/components/assistant/visit-correction-panel";
import { toast } from "sonner";
import {
  hasSoapContent,
  normalizeSoapSection,
  soapLengthMessage,
  soapSectionText,
} from "@/lib/records/soap-content";
import {
  SOAP_NOTE_TEMPLATES,
  applySoapTemplateToSections,
  getSoapTemplateById,
  hasUnresolvedScribeReviewMarkers,
  hasUnresolvedSoapTemplatePrompts,
  SCRIBE_REVIEW_MARKER_MESSAGE,
} from "@/lib/records/soap-templates";
import {
  guardedSoapNavigationDestination,
  runSoapSafeLeave,
  soapEditorNeedsLeaveGuard,
} from "@/lib/records/soap-navigation";
import { useOnlineStatus } from "@/lib/use-online-status";

function EditorLoading() {
  const tr = useTranslations("recordsNewSoapPatientId");
  return (
    <div className="min-h-32 rounded-lg border border-border bg-muted/20 p-3 text-sm text-muted-foreground">
      {tr("loadingEditor")}
    </div>
  );
}

const SoapNoteEditor = dynamic(
  () => import("@/components/SoapNoteEditor").then((mod) => mod.SoapNoteEditor),
  {
    ssr: false,
    loading: () => <EditorLoading />,
  },
);

function canCreateSoapNoteRole(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian";
}

/** Plain-text AI draft sections -> simple HTML the tiptap editor can load. */
function draftTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const paragraphs = escaped
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`);
  return paragraphs.join("");
}

type SoapEditorSections = {
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
};

type SoapDraftSaveState =
  | "idle"
  | "offline"
  | "unsaved"
  | "saving"
  | "saved"
  | "error"
  | "conflict";

function soapDraftFingerprint(sections: SoapEditorSections): string {
  return JSON.stringify({
    subjective: normalizeSoapSection(sections.subjective),
    objective: normalizeSoapSection(sections.objective),
    assessment: normalizeSoapSection(sections.assessment),
    plan: normalizeSoapSection(sections.plan),
  });
}

function localSoapTextForClipboard(sections: SoapEditorSections): string {
  return [
    ["Subjective", soapSectionText(sections.subjective)],
    ["Objective", soapSectionText(sections.objective)],
    ["Assessment", soapSectionText(sections.assessment)],
    ["Plan", soapSectionText(sections.plan)],
  ]
    .filter((entry) => Boolean(entry[1]))
    .map(([label, content]) => `${label}\n${content}`)
    .join("\n\n");
}

async function copyTextToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard API can be unavailable or denied in some managed browsers.
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Clipboard access was denied");
}

export default function NewSoapNotePage() {
  const tr = useTranslations("recordsNewSoapPatientId");
  const params = useParams<{ patientId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const userRole = session?.user?.role;
  const canCreateSoapNote = canCreateSoapNoteRole(userRole);
  const accessDenied = status !== "loading" && !canCreateSoapNote;
  const appointmentId = searchParams.get("appointmentId") ?? undefined;
  const returnPath = appointmentId
    ? `/encounters/${encodeURIComponent(appointmentId)}`
    : "/records";

  const [capturePending, setCapturePending] = useState(false);
  const captureRef = useRef(false);
  const onCapturePending = useCallback((pending: boolean) => {
    captureRef.current = pending;
    setCapturePending(pending);
  }, []);
  const [pendingCorrection, setPendingCorrection] = useState(false);
  const pendingCorrectionRef = useRef(false);
  const onPendingCorrectionChange = useCallback((pending: boolean) => { pendingCorrectionRef.current = pending; setPendingCorrection(pending); }, []);
  const [subjective, setSubjective] = useState("");
  const [objective, setObjective] = useState("");
  const [assessment, setAssessment] = useState("");
  const [plan, setPlan] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState(
    SOAP_NOTE_TEMPLATES[0]?.id ?? "",
  );
  const [replaceTemplateContent, setReplaceTemplateContent] = useState(false);
  const canSave = hasSoapContent({ subjective, objective, assessment, plan });
  const hasTemplatePrompts = hasUnresolvedSoapTemplatePrompts({
    subjective,
    objective,
    assessment,
    plan,
  });
  const reviewText = useTranslations("scribeVisitScribePanel");
  const needsClarification = [subjective, objective, assessment, plan].some(
    section => /\[unclear\]/i.test(soapSectionText(section)),
  );
  // Scribe marks what it could not settle; each must be resolved first.
  const hasReviewMarkers = hasUnresolvedScribeReviewMarkers({
    subjective,
    objective,
    assessment,
    plan,
  });
  const tooLong = soapLengthMessage({
    subjective,
    objective,
    assessment,
    plan,
  });
  const canSubmit =
    canSave && !hasTemplatePrompts && !hasReviewMarkers && !tooLong && !needsClarification;
  const selectedTemplate = getSoapTemplateById(selectedTemplateId);

  const {
    data: patient,
    isLoading: patientLoading,
    error: patientError,
  } = trpc.patients.getById.useQuery(
    { id: params.patientId },
    { enabled: !!params.patientId && canCreateSoapNote && !!appointmentId },
  );

  const draftQuery = trpc.records.getSoapDraft.useQuery(
    { patientId: params.patientId, appointmentId: appointmentId! },
    {
      enabled:
        !!params.patientId && !!appointmentId && canCreateSoapNote && !!patient,
    },
  );
  const saveDraftMutation = trpc.records.saveSoapDraft.useMutation();
  const finalizeMutation = trpc.records.finalizeSoapNote.useMutation();
  const discardMutation = trpc.records.discardSoapDraft.useMutation();
  const [draftInitialized, setDraftInitialized] = useState(false);
  const draftInitializedRef = useRef(false);
  const [saveState, setSaveState] = useState<SoapDraftSaveState>("idle");
  const isOnline = useOnlineStatus();
  const onlineStatusRef = useRef(isOnline);
  onlineStatusRef.current = isOnline;
  const wasOnlineRef = useRef(isOnline);
  const [finalizedElsewhere, setFinalizedElsewhere] = useState(false);
  const [localTextCopied, setLocalTextCopied] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [conflictDraft, setConflictDraft] = useState<NonNullable<
    typeof draftQuery.data
  > | null>(null);
  const draftIdRef = useRef<string | null>(null);
  const revisionRef = useRef(0);
  const lastSavedFingerprintRef = useRef("");
  const savePromiseRef = useRef<Promise<unknown> | null>(null);
  const navigationAttemptRef = useRef<Promise<boolean> | null>(null);
  const saveDraftRef = useRef(saveDraftMutation.mutateAsync);
  saveDraftRef.current = saveDraftMutation.mutateAsync;
  const conflictRef = useRef(false);
  const finalizedElsewhereRef = useRef(false);
  const localTextCopiedRef = useRef(false);
  const sectionsRef = useRef<SoapEditorSections>({
    subjective,
    objective,
    assessment,
    plan,
  });
  sectionsRef.current = { subjective, objective, assessment, plan };

  const editorNeedsLeaveGuard = useCallback(
    () =>
      soapEditorNeedsLeaveGuard({
        draftInitialized: draftInitializedRef.current,
        finalizedElsewhere: finalizedElsewhereRef.current,
        localTextCopied: localTextCopiedRef.current,
        hasLocalText: Boolean(localSoapTextForClipboard(sectionsRef.current)),
        conflict: conflictRef.current,
        savePending: savePromiseRef.current !== null,
        dirty:
          soapDraftFingerprint(sectionsRef.current) !==
          lastSavedFingerprintRef.current,
      }),
    [],
  );

  useEffect(() => {
    if (!draftQuery.isSuccess || draftInitialized) return;
    const draft = draftQuery.data;
    const sections = {
      subjective: draft?.subjective ?? "",
      objective: draft?.objective ?? "",
      assessment: draft?.assessment ?? "",
      plan: draft?.plan ?? "",
    };
    setSubjective(sections.subjective);
    setObjective(sections.objective);
    setAssessment(sections.assessment);
    setPlan(sections.plan);
    sectionsRef.current = sections;
    draftIdRef.current = draft?.id ?? null;
    revisionRef.current = draft?.revision ?? 0;
    lastSavedFingerprintRef.current = soapDraftFingerprint(sections);
    setLastSavedAt(draft?.updatedAt ?? null);
    setSaveState(draft ? "saved" : "idle");
    draftInitializedRef.current = true;
    setDraftInitialized(true);
  }, [draftInitialized, draftQuery.data, draftQuery.isSuccess]);

  const persistDraft = useCallback(async () => {
    if (
      finalizedElsewhereRef.current ||
      !appointmentId ||
      !params.patientId ||
      !draftInitialized
    )
      return null;

    if (!onlineStatusRef.current) {
      setSaveState("offline");
      return null;
    }

    while (true) {
      if (finalizedElsewhereRef.current) return null;
      if (conflictRef.current) return null;
      if (!onlineStatusRef.current) {
        setSaveState("offline");
        return null;
      }
      if (savePromiseRef.current) {
        await savePromiseRef.current.catch(() => null);
        continue;
      }
      const sections = { ...sectionsRef.current };
      const fingerprint = soapDraftFingerprint(sections);
      if (fingerprint === lastSavedFingerprintRef.current) {
        return draftIdRef.current
          ? { id: draftIdRef.current, revision: revisionRef.current }
          : null;
      }
      setSaveState("saving");
      const request = saveDraftRef.current({
        patientId: params.patientId,
        appointmentId,
        noteId: draftIdRef.current ?? undefined,
        expectedRevision: revisionRef.current,
        ...sections,
      });
      savePromiseRef.current = request;
      try {
        const result = await request;
        if (result.outcome === "already_finalized") {
          finalizedElsewhereRef.current = true;
          localTextCopiedRef.current = false;
          setLocalTextCopied(false);
          setFinalizedElsewhere(true);
          return null;
        }
        if (result.outcome === "conflict") {
          conflictRef.current = true;
          setConflictDraft(result.draft);
          setSaveState("conflict");
          return null;
        }
        draftIdRef.current = result.draft.id;
        revisionRef.current = result.draft.revision;
        lastSavedFingerprintRef.current = fingerprint;
        setLastSavedAt(result.draft.updatedAt);
        setSaveState("saved");
      } catch (error) {
        if (!onlineStatusRef.current) {
          setSaveState("offline");
        } else {
          setSaveState("error");
          toast.error(
            soapLengthMessage(sections) ??
              (error instanceof Error
                ? error.message
                : tr("sOAPDraftCouldNotBeSaved")),
          );
        }
        return null;
      } finally {
        if (savePromiseRef.current === request) savePromiseRef.current = null;
      }
    }
  }, [appointmentId, draftInitialized, params.patientId]);

  useEffect(() => {
    const wasOnline = wasOnlineRef.current;
    wasOnlineRef.current = isOnline;
    if (
      !draftInitialized ||
      finalizedElsewhereRef.current ||
      conflictRef.current
    ) {
      return;
    }
    if (!isOnline) {
      setSaveState("offline");
      return;
    }
    if (wasOnline) return;

    const fingerprint = soapDraftFingerprint(sectionsRef.current);
    if (fingerprint === lastSavedFingerprintRef.current) {
      setSaveState(draftIdRef.current ? "saved" : "idle");
      return;
    }

    // Retry only the in-memory SOAP draft through the existing revision guard.
    // No clinical content is written to browser persistence while offline.
    setSaveState("unsaved");
    void persistDraft();
  }, [draftInitialized, isOnline, persistDraft]);

  useEffect(() => {
    if (finalizedElsewhere || !draftInitialized || conflictRef.current) return;
    const fingerprint = soapDraftFingerprint(sectionsRef.current);
    if (fingerprint === lastSavedFingerprintRef.current) return;
    if (!isOnline) {
      setSaveState("offline");
      return;
    }
    if (savePromiseRef.current) return;
    setSaveState("unsaved");
    const timer = window.setTimeout(() => void persistDraft(), 1_200);
    return () => window.clearTimeout(timer);
  }, [
    assessment,
    draftInitialized,
    finalizedElsewhere,
    isOnline,
    objective,
    persistDraft,
    plan,
    subjective,
  ]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!editorNeedsLeaveGuard()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [editorNeedsLeaveGuard]);

  // AI draft availability mirrors the OpenVPM Agent (same key + model config).
  const agentStatus = trpc.agent.status.useQuery(undefined, {
    enabled: canCreateSoapNote && !!appointmentId,
  });
  const aiConfigured = agentStatus.data?.configured ?? false;
  const canUseAi = agentStatus.data?.canUseAi ?? false;
  const needsAiBillingSetup = agentStatus.data?.needsBillingSetup ?? false;
  const applyAiDraft = useCallback((draft: SoapDraft) => {
    if (finalizedElsewhereRef.current) return;
    setSubjective(draftTextToHtml(draft.subjective));
    setObjective(draftTextToHtml(draft.objective));
    setAssessment(draftTextToHtml(draft.assessment));
    setPlan(draftTextToHtml(draft.plan));
  }, []);
  const draftWithAi = trpc.ai.draftSoapNote.useMutation({
    onSuccess: (draft) => {
      if (finalizedElsewhereRef.current) return;
      applyAiDraft(draft);
      toast.success(tr("draftReadyPleaseReviewAndEditBefore"));
    },
    onError: (err) => toast.error(err.message),
  });
  // Scribe records the visit and drafts into this editor (when switched on).
  const scribeUsable = useVisitScribe(userRole);

  const review = useVisitReview(scribeUsable && canCreateSoapNote && !finalizedElsewhere, appointmentId, params.patientId,
    [subjective, objective, assessment, plan].map(section => soapSectionText(section)).join("\n"),
    patient?.weights[0]?.weightKg?.toString() ?? null);

  function handleDraftWithAi() {
    if (
      finalizedElsewhereRef.current ||
      !params.patientId ||
      draftWithAi.isPending
    )
      return;
    if (
      canSave &&
      !window.confirm(tr("replaceWhatYouTypedWithTheAI"))
    ) {
      return;
    }
    draftWithAi.mutate({ patientId: params.patientId });
  }

  async function handleFinalize() {
    if (finalizedElsewhereRef.current || pendingCorrectionRef.current || captureRef.current) return;
    if (!appointmentId) {
      toast.error(tr("openAnActiveVisitBeforeFinalizingA"));
      return;
    }
    if (!params.patientId || !patient) {
      toast.error(tr("loadThePatientBeforeFinalizingASOAP"));
      return;
    }
    if (!canSave) {
      toast.error(tr("addAtLeastOneSOAPSectionBefore"));
      return;
    }
    if (needsClarification || review.pending) return;
    if (hasTemplatePrompts) {
      toast.error(tr("replaceOrDeleteEveryDraftPromptBefore"));
      return;
    }
    if (hasReviewMarkers) {
      toast.error(SCRIBE_REVIEW_MARKER_MESSAGE);
      return;
    }
    const saved = await persistDraft();
    if (!saved || pendingCorrectionRef.current || captureRef.current || review.changed()) return;
    if (
      !window.confirm(
        tr("finalizeThisSOAPNoteTheSignedNote"),
      )
    ) {
      return;
    }
    if (pendingCorrectionRef.current || captureRef.current) return;
    try {
      const result = await finalizeMutation.mutateAsync({
        patientId: params.patientId,
        appointmentId,
        noteId: saved.id,
        expectedRevision: saved.revision,
      });
      if (result.outcome === "conflict") {
        if (result.note.status === "finalized") {
          finalizedElsewhereRef.current = true;
          localTextCopiedRef.current = false;
          setLocalTextCopied(false);
          setFinalizedElsewhere(true);
          return;
        }
        conflictRef.current = true;
        setConflictDraft(result.note);
        setSaveState("conflict");
        return;
      }
      toast.success(tr("sOAPNoteFinalized"));
      router.push(returnPath);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tr("sOAPNoteCouldNotBeFinalized"),
      );
    }
  }

  function useServerDraft() {
    if (finalizedElsewhereRef.current || !conflictDraft) return;
    const sections = {
      subjective: conflictDraft.subjective ?? "",
      objective: conflictDraft.objective ?? "",
      assessment: conflictDraft.assessment ?? "",
      plan: conflictDraft.plan ?? "",
    };
    setSubjective(sections.subjective);
    setObjective(sections.objective);
    setAssessment(sections.assessment);
    setPlan(sections.plan);
    sectionsRef.current = sections;
    draftIdRef.current = conflictDraft.id;
    revisionRef.current = conflictDraft.revision;
    lastSavedFingerprintRef.current = soapDraftFingerprint(sections);
    setLastSavedAt(conflictDraft.updatedAt);
    conflictRef.current = false;
    setConflictDraft(null);
    setSaveState("saved");
  }

  async function overwriteServerDraft() {
    if (finalizedElsewhereRef.current || !conflictDraft) return;
    if (
      !window.confirm(
        tr("replaceTheNewerServerDraftWithThe"),
      )
    )
      return;
    draftIdRef.current = conflictDraft.id;
    revisionRef.current = conflictDraft.revision;
    lastSavedFingerprintRef.current = soapDraftFingerprint({
      subjective: conflictDraft.subjective ?? "",
      objective: conflictDraft.objective ?? "",
      assessment: conflictDraft.assessment ?? "",
      plan: conflictDraft.plan ?? "",
    });
    conflictRef.current = false;
    setConflictDraft(null);
    setSaveState("unsaved");
    await persistDraft();
  }

  async function handleDiscardDraft() {
    if (finalizedElsewhereRef.current || !appointmentId || !draftIdRef.current)
      return;
    if (
      !window.confirm(
        tr("discardThisUnfinishedSOAPDraftThisCannot"),
      )
    )
      return;
    try {
      const result = await discardMutation.mutateAsync({
        patientId: params.patientId,
        appointmentId,
        noteId: draftIdRef.current,
        expectedRevision: revisionRef.current,
      });
      if (result.outcome === "already_finalized") {
        finalizedElsewhereRef.current = true;
        localTextCopiedRef.current = false;
        setLocalTextCopied(false);
        setFinalizedElsewhere(true);
        return;
      }
      if (result.outcome === "conflict") {
        conflictRef.current = true;
        setConflictDraft(result.draft);
        setSaveState("conflict");
        return;
      }
      toast.success(tr("sOAPDraftDiscarded"));
      router.push(returnPath);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tr("sOAPDraftCouldNotBeDiscarded"),
      );
    }
  }

  function handleApplyTemplate() {
    if (finalizedElsewhereRef.current || !selectedTemplate) return;
    const next = applySoapTemplateToSections(
      { subjective, objective, assessment, plan },
      selectedTemplate,
      { replaceExisting: replaceTemplateContent },
    );
    setSubjective(next.subjective);
    setObjective(next.objective);
    setAssessment(next.assessment);
    setPlan(next.plan);
    toast.info(
      replaceTemplateContent || !canSave
        ? tr("draftPromptsApplied", { name: String(selectedTemplate.name) })
        : tr("draftPromptsFilledBlankSections", { name: String(selectedTemplate.name) }),
    );
  }

  const leaveEditorSafely = useCallback(
    (destination: string): Promise<boolean> => {
      if (navigationAttemptRef.current) {
        return navigationAttemptRef.current;
      }

      const attempt = runSoapSafeLeave({
        readState: () => ({
          finalizedElsewhere: finalizedElsewhereRef.current,
          needsGuard: editorNeedsLeaveGuard(),
          localTextCopied: localTextCopiedRef.current,
          hasLocalText: Boolean(localSoapTextForClipboard(sectionsRef.current)),
        }),
        persistDraft,
        confirmFinalizedLocalTextLeave: () =>
          window.confirm(
            tr("yourLocalSOAPTextWasNotIncluded"),
          ),
        confirmUnsavedLeave: () =>
          window.confirm(
            tr("theLatestDraftChangesCouldNotBe"),
          ),
        navigate: () => router.push(destination),
      });

      navigationAttemptRef.current = attempt;
      void attempt.finally(() => {
        if (navigationAttemptRef.current === attempt) {
          navigationAttemptRef.current = null;
        }
      });
      return attempt;
    },
    [editorNeedsLeaveGuard, persistDraft, router],
  );

  const copyLocalSoapText = useCallback(async () => {
    const text = localSoapTextForClipboard(sectionsRef.current);
    if (!text) {
      toast.error(tr("thereIsNoLocalSOAPTextTo"));
      return;
    }
    try {
      await copyTextToClipboard(text);
      localTextCopiedRef.current = true;
      setLocalTextCopied(true);
      toast.success(tr("localSOAPTextCopied"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tr("localSOAPTextCouldNotBeCopied"),
      );
    }
  }, []);

  useEffect(() => {
    const handleDocumentClick = (event: MouseEvent) => {
      if (!editorNeedsLeaveGuard() && navigationAttemptRef.current === null) {
        return;
      }
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;

      const destination = guardedSoapNavigationDestination({
        href: anchor.href,
        currentHref: window.location.href,
        button: event.button,
        defaultPrevented: event.defaultPrevented,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        target: anchor.getAttribute("target"),
        download: anchor.hasAttribute("download"),
      });
      if (!destination) return;

      event.preventDefault();
      event.stopPropagation();
      void leaveEditorSafely(destination);
    };

    document.addEventListener("click", handleDocumentClick, true);
    return () =>
      document.removeEventListener("click", handleDocumentClick, true);
  }, [editorNeedsLeaveGuard, leaveEditorSafely]);

  if (accessDenied) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <ShieldAlert className="h-12 w-12 text-muted-foreground mb-4" />
        <h2 className="font-heading text-xl font-semibold">{tr("accessDenied")}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {tr("onlyVeterinariansAndAdministratorsCanCreateSOAP")}
        </p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => router.push(returnPath)}
        >
          {appointmentId ? tr("backToVisit") : tr("backToRecords")}
        </Button>
      </div>
    );
  }

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card p-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {tr("checkingSOAPNoteAccess")}
      </div>
    );
  }

  if (!appointmentId) {
    return (
      <EmptyState
        icon={ClipboardList}
        title={tr("openAnActiveVisitFirst")}
        description={tr("sOAPNotesMustBeAttachedToA")}
        action={{
          label: tr("backToRecords"),
          onClick: () => router.push("/records"),
          icon: ArrowLeft,
        }}
      />
    );
  }

  if (patientLoading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card p-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {tr("loadingPatient")}
      </div>
    );
  }

  if (patientError || !patient) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("unableToLoadPatient")}
        description={
          patientError?.message ??
          tr("chooseAPatientFromRecordsBeforeCreating")
        }
        action={{
          label: tr("backToRecords"),
          onClick: () => router.push("/records"),
          icon: ArrowLeft,
        }}
      />
    );
  }

  if (!draftQuery.error && (draftQuery.isLoading || !draftInitialized)) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card p-8 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {tr("loadingSavedSOAPDraft")}
      </div>
    );
  }

  if (draftQuery.error) {
    return (
      <EmptyState
        icon={AlertCircle}
        title={tr("unableToLoadTheSavedDraft")}
        description={tr("editingIsPausedToPreventADuplicate", { message: String(draftQuery.error.message) })}
        action={{
          label: tr("backToVisit"),
          onClick: () => router.push(returnPath),
          icon: ArrowLeft,
        }}
      />
    );
  }

  if (finalizedElsewhere) {
    const localSections = [
      ["Subjective", soapSectionText(subjective)],
      ["Objective", soapSectionText(objective)],
      ["Assessment", soapSectionText(assessment)],
      ["Plan", soapSectionText(plan)],
    ].filter((entry) => Boolean(entry[1]));
    return (
      <div className="space-y-5">
        <div
          role="alert"
          className="rounded-lg border-2 border-destructive bg-destructive/10 p-5"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
            <div>
              <h2 className="font-heading text-xl font-semibold text-destructive">
                {tr("sOAPNoteFinalizedInAnotherSession")}
              </h2>
              <p className="mt-2 font-medium">
                {tr("importantTheLocalSOAPTextBelowWas")}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {tr("copyItBeforeLeavingCompareItWith")}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-5">
          <h3 className="font-semibold">{tr("preservedLocalSOAPText")}</h3>
          <div className="mt-4 space-y-4">
            {localSections.length > 0 ? (
              localSections.map(([label, content]) => (
                <div key={label}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {label}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{content}</p>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                {tr("noLocalSOAPTextWasPresent")}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => void copyLocalSoapText()}
            disabled={localSections.length === 0}
          >
            {localTextCopied ? (
              <CheckCircle2 className="mr-2 h-4 w-4" />
            ) : (
              <Copy className="mr-2 h-4 w-4" />
            )}
            {localTextCopied
              ? tr("localSOAPTextCopied")
              : tr("copyLocalSOAPText")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void leaveEditorSafely(returnPath)}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {tr("backToVisit")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void leaveEditorSafely(
                `/patients/${encodeURIComponent(params.patientId)}`,
              )
            }
          >
            {tr("viewSignedPatientChart")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void leaveEditorSafely(returnPath)}
        className="mb-4"
      >
        <ArrowLeft className="mr-2 h-4 w-4" />
        {tr("backToVisit")}
      </Button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-xl font-semibold">
            {tr("sOAPDocumentation")}
          </h2>
          {patient && (
            <p className="text-sm text-muted-foreground">
              {tr("patient")} {patient.name}
              {patient.species
                ? ` - ${patient.species.charAt(0).toUpperCase() + patient.species.slice(1)}`
                : ""}
              {patient.breed ? ` (${patient.breed})` : ""}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {tr("draftChangesSaveAutomaticallyFinalizationCreatesThe")}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex flex-wrap items-center gap-2">
            {process.env.NEXT_PUBLIC_OFFLINE_WORKSPACE_ENABLED === "true" && appointmentId ? (
              <Button variant="outline" size="sm" asChild>
                <a href={`/offline/index.html#patientId=${params.patientId}&appointmentId=${appointmentId}`}>
                  {tr("saveChartForOfflineNotes")}
                </a>
              </Button>
            ) : null}
            <CapturePhotos patientId={params.patientId} />
            <Button
              variant="outline"
              size="sm"
              onClick={handleDraftWithAi}
              disabled={
                !isOnline || !aiConfigured || !canUseAi || draftWithAi.isPending
              }
            >
              {draftWithAi.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4" />
              )}
              {draftWithAi.isPending ? tr("drafting") : tr("draftWithAI")}
            </Button>
          </div>
          {needsAiBillingSetup && !agentStatus.isLoading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{tr("addACardToYourTrialTo")}</span>
              {userRole === "admin" ? (
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                  onClick={() => router.push("/settings?tab=billing")}
                >
                  {tr("addACard")}
                </button>
              ) : (
                <span>{tr("askAPracticeAdministrator")}</span>
              )}
            </div>
          ) : !canUseAi && !agentStatus.isLoading ? (
            <p className="text-xs text-muted-foreground">
              {agentStatus.data?.accessMessage ??
                tr("aIIsNotAvailableForThisWorkspace")}
            </p>
          ) : !aiConfigured && !agentStatus.isLoading ? (
            <p className="text-xs text-muted-foreground">
              {tr("aIIsNotAvailableRightNowPlease")}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-6 space-y-6">
        {scribeUsable && appointmentId && canCreateSoapNote && !finalizedElsewhere ? (
          <VisitScribePanel
            onCapturePending={onCapturePending}
            appointmentId={appointmentId}
            patientId={params.patientId}
            noteHasText={canSave}
            noteVersion={JSON.stringify([subjective, objective, assessment, plan])}
            onDraft={applyAiDraft}
            disabled={!isOnline}
            startOpen={searchParams.get("scribe") === "1"}
          />
        ) : null}
        {scribeUsable && appointmentId && canCreateSoapNote && !finalizedElsewhere ? (
          <VisitCorrectionPanel
            key={JSON.stringify([session?.user.practiceId, session?.user.id, appointmentId, params.patientId])}
            actor={session!.user.id}
            saved={saveState === "saved" && !conflictDraft && soapDraftFingerprint(sectionsRef.current) === lastSavedFingerprintRef.current}
            onPendingChange={onPendingCorrectionChange}
            appointmentId={appointmentId}
            patientId={params.patientId}
            note={{ subjective: soapSectionText(subjective), objective: soapSectionText(objective), assessment: soapSectionText(assessment), plan: soapSectionText(plan) }}
            noteVersion={JSON.stringify([subjective, objective, assessment, plan])}
            disabled={!isOnline || Boolean(conflictDraft) || !canSave}
            onApply={(changes) => {
              for (const change of changes) {
                const text = draftTextToHtml(change.text);
                if (change.section === "subjective") setSubjective(text);
                else if (change.section === "objective") setObjective(text);
                else if (change.section === "assessment") setAssessment(text);
                else setPlan(text);
              }
            }}
          />
        ) : null}
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-sm">
            {saveState === "offline" ? (
              <WifiOff className="h-4 w-4 text-amber-600" />
            ) : saveState === "saving" ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : saveState === "saved" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : saveState === "error" || saveState === "conflict" ? (
              <AlertCircle className="h-4 w-4 text-destructive" />
            ) : (
              <Save className="h-4 w-4 text-muted-foreground" />
            )}
            <span>
              {saveState === "saving"
                ? tr("savingDraft")
                : saveState === "offline"
                  ? tr("offlineAutosaveIsPaused")
                  : saveState === "saved"
                    ? tr("draftSaved", { value: String(lastSavedAt ? ` at ${lastSavedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "") })
                    : saveState === "error"
                      ? tr("draftCouldNotBeSaved")
                      : saveState === "conflict"
                        ? tr("aNewerDraftExistsInAnotherSession")
                        : saveState === "unsaved"
                          ? tr("changesNotSavedYet")
                          : tr("draftWillSaveAfterYouBeginTyping")}
            </span>
          </div>
          <div className="flex gap-2">
            {isOnline && (saveState === "error" || saveState === "unsaved") ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void persistDraft()}
              >
                {tr("retrySave")}
              </Button>
            ) : null}
            {draftIdRef.current ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={
                  !isOnline ||
                  discardMutation.isPending ||
                  saveState === "saving"
                }
                onClick={() => void handleDiscardDraft()}
              >
                {discardMutation.isPending ? tr("discarding") : tr("discardDraft")}
              </Button>
            ) : null}
          </div>
        </div>

        {saveState === "offline" ? (
          <div
            role="status"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          >
            {tr("keepThisTabOpenNewSOAPChanges")}
          </div>
        ) : null}

        {conflictDraft ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/5 p-4"
          >
            <h3 className="font-medium">
              {tr("thisDraftChangedInAnotherSession")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("theSavedDraftWasUpdatedInAnother")}{" "}
              {conflictDraft.updatedAt.toLocaleString()}{tr("yourEditorContentHasBeenKeptUnchanged")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={useServerDraft}>
                {tr("useServerVersion")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void overwriteServerDraft()}
              >
                {tr("overwriteWithMyVersion")}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="w-full lg:max-w-sm">
              <label className="mb-1 block text-sm font-medium">
                {tr("sOAPTemplate")}
              </label>
              <select
                value={selectedTemplateId}
                onChange={(event) => setSelectedTemplateId(event.target.value)}
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
              >
                {SOAP_NOTE_TEMPLATES.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </div>
            {canSave && (
              <label className="flex min-h-10 items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm">
                <Checkbox
                  checked={replaceTemplateContent}
                  onChange={(event) =>
                    setReplaceTemplateContent(event.target.checked)
                  }
                />
                {tr("replaceExistingContent")}
              </label>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={handleApplyTemplate}
              disabled={!selectedTemplate}
            >
              <ClipboardList className="mr-2 h-4 w-4" />
              {tr("applyTemplate")}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("templatesAddDraftingPromptsNotAssumedFindings")}
          </p>
        </div>

        {scribeUsable && appointmentId && canCreateSoapNote && !finalizedElsewhere && (
          <VisitReview review={review} />
        )}
        {needsClarification && <p role="alert" className="text-sm text-destructive">{reviewText("resolveMarkers")}</p>}
        {hasTemplatePrompts ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          >
            {tr("thisDraftStillContainsTemplatePromptsReplace")}
          </div>
        ) : hasReviewMarkers ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
          >
            Scribe marked what it could not confirm. Fill in each [add], check
            each [confirm] against the visit, and replace each [inaudible],
            then remove the marker.
          </div>
        ) : null}

        <div
          id="soap-note-sections"
          className="scroll-mt-20 rounded-lg border border-border bg-card p-6 space-y-6"
        >
          {/* Subjective */}
          <div>
            <label className="block text-sm font-medium mb-1.5">
              {tr("subjective")}
            </label>
            <p className="text-xs text-muted-foreground mb-2">
              {tr("ownersComplaintHistoryAndSymptomsReported")}
            </p>
            <SoapNoteEditor
              value={subjective}
              onChange={setSubjective}
              placeholder={tr("whatTheOwnerReports")}
            />
          </div>

          {/* Objective */}
          <div>
            <label className="block text-sm font-medium mb-1.5">
              {tr("objective")}
            </label>
            <p className="text-xs text-muted-foreground mb-2">
              {tr("physicalExaminationFindingsVitalsAndTestResults")}
            </p>
            <SoapNoteEditor
              value={objective}
              onChange={setObjective}
              placeholder={tr("physicalExamFindingsVitalsLabResults")}
            />
          </div>

          {/* Assessment */}
          <div>
            <label className="block text-sm font-medium mb-1.5">
              {tr("assessment")}
            </label>
            <p className="text-xs text-muted-foreground mb-2">
              {tr("diagnosisOrDifferentialDiagnoses")}
            </p>
            <SoapNoteEditor
              value={assessment}
              onChange={setAssessment}
              placeholder={tr("diagnosisDifferentialDiagnoses")}
            />
          </div>

          {/* Plan */}
          <div>
            <label className="block text-sm font-medium mb-1.5">{tr("plan")}</label>
            <p className="text-xs text-muted-foreground mb-2">
              {tr("treatmentPlanMedicationsFollowUpInstructions")}
            </p>
            <SoapNoteEditor
              value={plan}
              onChange={setPlan}
              placeholder={tr("treatmentPlanMedicationsFollowUp")}
            />
          </div>
        </div>

        {scribeUsable && appointmentId && session?.user.id && canCreateSoapNote && !finalizedElsewhere && (
          <VisitSummary userId={session.user.id} patientId={params.patientId} appointmentId={appointmentId}
            saved={saveState === "saved" && !conflictDraft}
            unresolved={review.pending || pendingCorrection || capturePending || !canSubmit || !!conflictDraft}
            review={review} />
        )}

        {/* Actions */}
        <div className="flex items-center gap-3">
          <Button
            onClick={() => void handleFinalize()}
            disabled={
              finalizeMutation.isPending ||
              !isOnline ||
              saveState === "saving" ||
              saveState === "error" ||
              saveState === "conflict" ||
              !canSubmit || pendingCorrection || capturePending || review.pending
            }
          >
            <Save className="mr-2 h-4 w-4" />
            {finalizeMutation.isPending
              ? tr("finalizing")
              : tr("finalizeSOAPNote")}
          </Button>
          {!canSave ? (
            <p className="text-sm text-muted-foreground">
              {tr("addAtLeastOneSectionBeforeFinalizing")}
            </p>
          ) : hasTemplatePrompts ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {tr("replaceOrDeleteEveryDraftPromptBefore2")}
            </p>
          ) : hasReviewMarkers ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {SCRIBE_REVIEW_MARKER_MESSAGE}
            </p>
          ) : tooLong ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {tooLong}
            </p>
          ) : null}
          <Button
            variant="outline"
            onClick={() => void leaveEditorSafely(returnPath)}
          >
            {tr("cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}
