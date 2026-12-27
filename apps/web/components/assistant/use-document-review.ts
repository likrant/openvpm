"use client";
import { useReviewDraft } from "./use-review-draft";
import { skipToken } from "@tanstack/react-query";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { scribeDocumentLanguage } from "@/lib/scribe/language";
import { replacementValue } from "@/lib/assistant/document-import";
import { useCallback, useRef, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { notifyAssistantPatientSelected } from "@/lib/assistant/voice-handoff";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import { fileBase64, fileFingerprint } from "./document-source";
import { documentImportPlanSchema, type DocumentImportPlan } from "@/lib/assistant/document-import";
import { ASSISTANT_FILE_MAX, documentDestination, type AssistantProposal } from "@/lib/assistant/proposal";
import { documentReviewNeedsAttention } from "@/lib/assistant/document-session";

export type EditablePlan = Omit<DocumentImportPlan, "destination"> & {
  destination: DocumentImportPlan["destination"] | "";
};

export function useDocumentReview({
  digests,
  sources,
  proposal,
  userId,
  onDraftActive,
  inputBusy,
}: {
  digests: string[];
  sources: File[];
  proposal: AssistantProposal | null;
  userId: string;
  onDraftActive: (value: boolean) => void;
  inputBusy: boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const locale = useLocale();
  const active = trpc.assistantDocuments.active.useQuery(undefined, {
    retry: false,
  });
  const { draftId, remember } = useReviewDraft(`assistant-document-draft:${userId}`, active.data?.id);
  const [plan, setPlan] = useState<EditablePlan | null>(null);
  const [sourceIndex, setSourceIndex] = useState<number | null>(null);
  const [source, setSource] = useState<File | null>(null);
  const [page, setPage] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const reserve = trpc.assistantDocuments.reserve.useMutation();
  const visits = trpc.appointments.listByPatient.useQuery(
    plan?.patientId ? { patientId: plan.patientId, limit: 20 } : skipToken,
    { enabled: !draftId, retry: false },
  );
  const [row, setRow] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
  const transcribe = trpc.scribe.transcribeSegment.useMutation();
  const transcribeRef = useRef(transcribe.mutateAsync);
  transcribeRef.current = transcribe.mutateAsync;
  const recorder = useScribeRecorder({
    transcribe: useCallback(async ({ clientKey: _key, ...input }) => {
      try {
        return await transcribeRef.current({
          ...input,
          language: scribeDocumentLanguage(),
        });
      } catch (problem) {
        rethrowForRecorder(problem);
      }
    }, []),
    onText: useCallback((part: string) => setSpoken((previous) => (previous + " " + part).trim()), []),
  });
  const replacement = replacementValue(spoken);
  const [query, setQuery] = useState("");
  const warnings = useTranslations("scribeVisitScribePanel");
  const [patientLabel, setPatientLabel] = useState("");
  const [error, setError] = useState("");

  const draft = trpc.assistantDocuments.get.useQuery(draftId ? { id: draftId } : skipToken, { retry: false });
  const search = trpc.assistantRegistration.search.useMutation();
  const stage = trpc.assistantDocuments.preview.useMutation();
  const confirm = trpc.assistantDocuments.confirm.useMutation();
  const discard = trpc.assistantDocuments.discard.useMutation();
  const utils = trpc.useUtils();

  const editablePending = Boolean(plan) && !draftId;
  useEffect(() => {
    onDraftActive(documentReviewNeedsAttention(Boolean(plan), draftId, draft.data?.status));
  }, [plan, draftId, draft.data?.status, onDraftActive]);
  useUnsavedChangesGuard(editablePending, t("docLeave"));

  function chooseDocument(doc: AssistantProposal["documents"][number]) {
    if (plan && !window.confirm(t("docDiscardConfirm"))) return;
    setSourceIndex(doc.fileNumber - 1);
    setSource(sources[doc.fileNumber - 1] ?? null);
    setPage(doc.findings[0]?.page ?? null);
    const destination = documentDestination(doc.type);
    setPlan({
      patientId: "",
      language: (["uk", "ro", "it", "es-419"].includes(locale)
        ? locale
        : "en") as DocumentImportPlan["language"],
      destination: destination === "unclassified" ? "" : destination,
      title: doc.title,
      sourceDate: doc.sourceDate ?? "",
      findings: doc.findings.map((f) => ({
        label: f.label,
        value: f.value,
        unit: f.unit ?? "",
        reference: f.reference ?? "",
        page: f.page,
      })),
      uncertainty: doc.uncertainty.join("\n"),
    });
    setPatientLabel("");
    setQuery(doc.patientName ?? "");
    setError("");
  }
  async function review() {
    if (!source || !plan || sending) {
      setError(t("selectOriginal"));
      return;
    }
    setSending(true);
    try {
      const digest = await fileFingerprint(source);
      if (digest !== (plan.original?.sha256 ?? (sourceIndex === null ? undefined : digests[sourceIndex]))) {
        setError(t("selectOriginal"));
        setSource(null);
        return;
      }
      setError("");
      const parsed = documentImportPlanSchema.safeParse({
        ...plan,
        original: { sha256: digest, mimeType: source.type, size: source.size },
      });
      if (!parsed.success) {
        setError(t("docInvalid"));
        return;
      }
      const result = await stage.mutateAsync(parsed.data);
      remember(result.id);
      await utils.assistantDocuments.active.invalidate();
    } catch {
      setError(t("docFailed"));
    } finally {
      setSending(false);
    }
  }
  async function finish() {
    if (!draftId || !pending || sending) return;
    setSending(true);
    setError("");
    try {
      let bytes: string | undefined;
      if (pending.plan.original) {
        if (
          !source ||
          source.size !== pending.plan.original.size ||
          (await fileFingerprint(source)) !== pending.plan.original.sha256
        ) {
          setError(t("selectOriginal"));
          return;
        }
        let status = await reserve.mutateAsync({
          id: draftId,
          acknowledgeRepeat: false,
        });
        if (status === "repeat" && window.confirm(t("repeatReport"))) {
          status = await reserve.mutateAsync({
            id: draftId,
            acknowledgeRepeat: true,
          });
        }
        if (status === "repeat") return;
        if (status === "duplicate") {
          setError(t("duplicateReport"));
          return;
        }
        if (status === "reserved") bytes = await fileBase64(source);
      }
      const result = await confirm.mutateAsync({ id: draftId, bytes });
      notifyAssistantPatientSelected(result.patientId);
      await draft.refetch();
      await Promise.all([
        utils.assistantDocuments.active.invalidate(),
        utils.assistantDocuments.reports.invalidate(),
      ]);
    } catch {
      setError(t("docFailed"));
      await draft.refetch();
    } finally {
      setSending(false);
    }
  }
  async function discardReview(keepChanges: boolean) {
    if (!draftId || !pending) return;
    if (!keepChanges && !window.confirm(t("docDiscardConfirm"))) return;
    setError("");
    try {
      const result = await discard.mutateAsync({ id: draftId });
      if (result.status === "completed") {
        await draft.refetch();
        return;
      }
      const { patient } = pending;
      setPlan(keepChanges ? pending.plan : null);
      setPatientLabel(keepChanges ? [patient.name, "·", patient.firstName, patient.lastName].join(" ") : "");
      await utils.assistantDocuments.active.invalidate();
      remember(null);
    } catch {
      setError(t("docFailed"));
    }
  }
  const pending = draft.data?.status === "pending" ? draft.data : null;
  const done = draft.data?.status === "completed" ? draft.data : null;
  const busy = row !== null || sending || stage.isPending || confirm.isPending || discard.isPending;

  async function selectOriginal(picked?: File) {
    const expected =
      pending?.plan.original?.sha256 ??
      plan?.original?.sha256 ??
      (sourceIndex === null ? undefined : digests[sourceIndex]);
    if (
      !picked ||
      picked.size > ASSISTANT_FILE_MAX ||
      !expected ||
      (await fileFingerprint(picked)) !== expected
    ) {
      setError(t("selectOriginal"));
      return;
    }
    setSource(picked);
    setError("");
  }
  return {
    digests,
    proposal,
    inputBusy,
    t,
    locale,
    draftId,
    remember,
    plan,
    setPlan,
    sourceIndex,
    source,
    page,
    setPage,
    visits: { data: visits.data },
    row,
    setRow,
    spoken,
    setSpoken,
    recorder,
    replacement,
    query,
    setQuery,
    warnings,
    patientLabel,
    setPatientLabel,
    error,
    setError,
    draft: { data: draft.data, error: draft.error, isLoading: draft.isLoading },
    search: { data: search.data, isPending: search.isPending, variables: search.variables },
    runSearch: () => search.mutate({ query: query.trim() }),
    chooseDocument,
    review,
    finish,
    discardReview,
    pending,
    done,
    busy,
    selectOriginal,
  };
}
