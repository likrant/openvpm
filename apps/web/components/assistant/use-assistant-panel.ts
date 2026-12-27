"use client";
import { chatKey, readPointer, savePointer } from "./chat-session";
import { skipToken } from "@tanstack/react-query";
import { assistantRoutes, commandRoute } from "@/lib/assistant/navigation";
import { startAction } from "@/lib/assistant/action-progress";
import {
  actionTarget,
  recordCommand,
  type ClinicalAction,
  reviewActions,
} from "@/lib/assistant/clinical-actions";
import { visitGuide, wantsVisitReview } from "@/lib/assistant/visit-guide";
import { scribeDocumentLanguage } from "@/lib/scribe/language";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  clearVoiceCommand,
  dispatchVoiceCommand,
  hasUnsavedVoiceForm,
  setAssistantDocumentPending,
} from "@/lib/assistant/voice-handoff";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { fileBase64 } from "./document-source";
import { shouldSeparateDocumentIdentities } from "@/lib/assistant/document-session";
import { useTurnFormatter } from "./use-turn-formatter";
import {
  ASSISTANT_TEXT_MAX,
  ASSISTANT_FILES_MAX,
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILE_TYPES,
  type AssistantProposal,
} from "@/lib/assistant/proposal";
import { scribeLanguageForTag } from "@/lib/scribe/language";

type Message = { role: "user" | "assistant"; content: string };

export function useAssistantPanel({ userId, practice }: { userId: string; practice: string }) {
  const t = useTranslations("floatingAssistant");
  const appointmentStatus = useTranslations("schedule.status");
  const speciesLabel = useTranslations("species");
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [autoSend, setAutoSend] = useState(false);
  const [proposal, setProposal] = useState<AssistantProposal | null>(null);
  const [registrationActive, setRegistrationActive] = useState(false);
  const [documentActive, setDocumentActive] = useState(false);
  const attach = trpc.assistantChats.selectPatient.useMutation();
  const reviewActive = registrationActive || documentActive || attach.isPending;
  useEffect(() => {
    setAssistantDocumentPending(documentActive);
    return () => setAssistantDocumentPending(false);
  }, [documentActive]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [patientContextId, setPatientContextId] = useState<string | null>(null);
  const contextEpoch = useRef(0);
  const selectedPatient = trpc.patients.getById.useQuery(
    patientContextId ? { id: patientContextId } : skipToken,
    { retry: false },
  );
  const [showVisits, setShowVisits] = useState(false);
  const patientVisits = trpc.appointments.listByPatient.useQuery(
    patientContextId ? { patientId: patientContextId, limit: 20 } : skipToken,
    { enabled: open && (showVisits || !!proposal?.clinical?.length) && !!selectedPatient.data, retry: false },
  );
  const [visitId, setVisitId] = useState<string | null>(null);
  function rememberVisit(id: string | null) {
    setVisitId(id);
    savePointer(chatStorageKey, "visit", id);
  }
  const guide = visitGuide(patientVisits.data, visitId, patientVisits.isFetching || patientVisits.isError);
  const [visitSearchOpen, setVisitSearchOpen] = useState(false);
  const [visitSearchText, setVisitSearchText] = useState("");
  const visitSearch = trpc.assistantRegistration.search.useMutation();
  const [showHistory, setShowHistory] = useState(false);
  const restoringChat = useRef(false);
  const loadedChat = useRef<string | null>(null);
  const chatStorageKey = chatKey(userId);
  const chatList = trpc.assistantChats.list.useQuery(undefined, {
    enabled: open && showHistory,
    retry: false,
  });
  const chat = trpc.assistantChats.get.useQuery(chatId ? { id: chatId } : skipToken, { retry: false });
  const deleteChat = trpc.assistantChats.delete.useMutation();
  const chatUtils = trpc.useUtils();
  useEffect(() => {
    const restored = readPointer(chatStorageKey, "chat");
    restoringChat.current = !!restored;
    setChatId(restored);
    if (!restored) {
      const patient = readPointer(chatStorageKey, "patient");
      if (patient && /^[a-f0-9-]{36}$/i.test(patient)) {
        setPatientContextId(patient);
        setVisitId(readPointer(chatStorageKey, "visit"));
        setShowVisits(true);
      }
    }
  }, [chatStorageKey]);
  function selectChat(id: string | null) {
    contextEpoch.current++;
    setMessages([]);
    setProposal(null);
    setSourceDigests([]);
    setHasDocuments(false);
    setIdentityReviewRequired(false);
    setVisitId(null);
    setDocumentSources([]);
    clearVoiceCommand();
    restoringChat.current = false;
    loadedChat.current = null;
    setPatientContextId(null);
    setChatId(id);
    savePointer(chatStorageKey, "patient", null);
    savePointer(chatStorageKey, "visit", null);
    savePointer(chatStorageKey, "chat", id);
  }
  function canSwitch() {
    return !(text.trim() || files.length || hasUnsavedVoiceForm()) || window.confirm(t("chatDiscardInput"));
  }
  function newChat() {
    if (reviewActive || recorder.busy || prepare.isPending || !canSwitch()) return;
    selectChat(null);
    setText("");
    setFiles([]);
    setError("");
    setShowHistory(false);
  }
  const [hasDocuments, setHasDocuments] = useState(false);
  const [identityReviewRequired, setIdentityReviewRequired] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [sourceDigests, setSourceDigests] = useState<string[]>([]);
  const [documentSources, setDocumentSources] = useState<File[]>([]);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const availability = trpc.scribe.availability.useQuery(undefined, {
    retry: false,
  });
  const prepare = trpc.assistant.prepare.useMutation();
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
    onText: useCallback(
      (part: string) =>
        setText((current) => [current, part].filter(Boolean).join(" ").slice(0, ASSISTANT_TEXT_MAX)),
      [],
    ),
  });
  const recording =
    recorder.status === "recording" || recorder.status === "starting" || recorder.status === "paused";

  function choosePatient(id: string | null) {
    if (id !== patientContextId) {
      if ((chatId || patientContextId) && (reviewActive || recorder.busy || !canSwitch())) return;
      if (chatId || patientContextId) {
        selectChat(null);
        setText("");
        setFiles([]);
      }
      contextEpoch.current++;
      setPatientContextId(id);
      rememberVisit(null);
      savePointer(chatStorageKey, "patient", id);
    }
    setShowVisits(Boolean(id));
  }
  const initialRoute = useRef(true);
  const choosePatientRef = useRef(choosePatient);
  choosePatientRef.current = choosePatient;
  useEffect(() => {
    const match = pathname.match(
      /^\/patients\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    );
    if (initialRoute.current) {
      initialRoute.current = false;
      if (
        match &&
        (readPointer(chatStorageKey, "chat") || readPointer(chatStorageKey, "patient") === match[1])
      )
        return;
    }
    if (match) choosePatientRef.current(match[1]!);
  }, [pathname]);
  useEffect(() => {
    const onPatient = (event: Event) => {
      const id: unknown = (event as CustomEvent<unknown>).detail;
      if (
        id === null ||
        (typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      )
        choosePatientRef.current(id);
    };
    window.addEventListener("openvpm-assistant-patient", onPatient);
    return () => window.removeEventListener("openvpm-assistant-patient", onPatient);
  }, []);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const added = Array.from(list);
    if (
      files.length + added.length > ASSISTANT_FILES_MAX ||
      added.some((f) => f.size > ASSISTANT_FILE_MAX || !ASSISTANT_FILE_TYPES.some((type) => type === f.type))
    ) {
      setError(t("fileError"));
      return;
    }
    setError("");
    setFiles((current) => [...current, ...added]);
  }

  const formatTurn = useTurnFormatter();
  useEffect(() => {
    if (!chatId || !chat.data || loadedChat.current === chatId) return;
    loadedChat.current = chatId;
    const turns = chat.data.turns;
    setMessages(
      turns.flatMap((turn) => [
        {
          role: "user" as const,
          content: turn.text || t("documentSent"),
        },
        {
          role: "assistant" as const,
          content: formatTurn(turn),
        },
      ]),
    );
    setSourceDigests(turns.at(-1)?.sourceDigests ?? []);
    const last = turns.at(-1);
    const routePatient = pathname.match(/^\/patients\/([0-9a-f-]{36})$/i)?.[1];
    if (restoringChat.current && routePatient && routePatient !== last?.patientContextId) {
      choosePatientRef.current(routePatient);
      return;
    }
    restoringChat.current = false;
    setProposal(
      last
        ? {
            ...last.proposal,
            clinical:
              last.proposal.clinical?.length && !last.hadAttachments
                ? reviewActions(last.proposal.clinical, last.text ?? "").slice(
                    0,
                    last.proposal.clinical.length,
                  )
                : [],
          }
        : null,
    );
    setPatientContextId(last?.patientContextId ?? null);
    setVisitId(last?.appointmentId ?? null);
    setShowVisits(Boolean(turns.at(-1)?.patientContextId));
    setHasDocuments(turns.some((turn) => turn.hadAttachments));
    setIdentityReviewRequired(turns.some((turn) => turn.identityReviewRequired));

    // Rehydrate once per selected chat, never replay a navigation action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, chat.data]);

  async function send() {
    if (
      (!text.trim() && !files.length) ||
      prepare.isPending ||
      recorder.busy ||
      reviewActive ||
      (!!chatId && (chat.isLoading || !!chat.error))
    )
      return;
    setError("");
    try {
      const epoch = contextEpoch.current;
      const current = text.trim();
      const attachments = await Promise.all(
        files.map(async (file) => ({
          mimeType: file.type as (typeof ASSISTANT_FILE_TYPES)[number],
          data: await fileBase64(file),
        })),
      );
      const separateIdentities = shouldSeparateDocumentIdentities(
        identityReviewRequired,
        hasDocuments,
        files.length,
      );
      const context =
        pathname === "/clients/new"
          ? "client_new"
          : pathname === "/patients/new"
            ? "patient_new"
            : pathname === "/records"
              ? "records"
              : "other";
      const result = await prepare.mutateAsync({
        text: current,
        context,
        language: scribeLanguageForTag(locale),
        files: attachments,
        patientContextId,
        appointmentId: visitId,
        ...(chatId ? { chatId } : {}),
      });
      if (contextEpoch.current !== epoch) return;
      const p = result.proposal;
      if (files.length > 0) setDocumentSources(files);
      setHasDocuments((value) => value || files.length > 0);
      setIdentityReviewRequired(separateIdentities || result.identityReviewRequired);
      setSourceDigests(result.sourceDigests ?? []);
      setProposal(p);
      const summary = formatTurn({
        text: current,
        hadAttachments: files.length > 0,
        proposal: p,
        navigation: result.navigation,
        identityReviewRequired: result.identityReviewRequired,
        documentCoverageIncomplete: result.documentCoverageIncomplete,
      });
      if (result.chatId && result.chatId !== chatId) {
        loadedChat.current = result.chatId;
        setChatId(result.chatId);
        savePointer(chatStorageKey, "chat", result.chatId);
      }
      void chatUtils.assistantChats.list.invalidate();
      setMessages((previous) => [
        ...previous,
        {
          role: "user",
          content: [current, ...files.map((f) => f.name)].filter(Boolean).join("\n"),
        },
        {
          role: "assistant",
          content: summary,
        },
      ]);
      setText("");
      setFiles([]);
      // Registration and source review share this chat. Keep both reviews
      // visible until the clinician explicitly chooses a destination.
      if (
        p.clinical?.length ||
        files.length ||
        separateIdentities ||
        result.identityReviewRequired ||
        (p.intent === "registration" &&
          context === "other" &&
          p.patient.name &&
          (p.owner.name || p.owner.phone || p.owner.firstName))
      )
        return;
      if (
        result.navigation?.kind === "patient_search" &&
        result.navigation.query &&
        wantsVisitReview(current)
      ) {
        const query = result.navigation.query.trim();
        setVisitSearchText(query);
        setVisitSearchOpen(true);
        if (query.length >= 2) visitSearch.mutate({ query });
        return;
      }
      if (result.navigation) {
        const command = result.navigation;
        if (
          (command.kind === "record_new" && !examId) ||
          (command.kind === "record_fill" &&
            (!examId || new URLSearchParams(window.location.search).get("appointmentId") !== examId))
        ) {
          setError(t("examRequired"));
          return;
        }
        const target = commandRoute(command, result.patientContextId, pathname, examId);
        if (target !== pathname && hasUnsavedVoiceForm() && !window.confirm(t("voiceLeaveForm"))) return;
        dispatchVoiceCommand({
          ...command,
          contextPatientId: result.patientContextId,
        });
        if (target !== pathname || (command.kind === "record_new" && window.location.search))
          router.push(target);
        setOpen(false);
      } else if (p.navigation && p.navigation.kind !== "none" && files.length === 0)
        setError(t("voiceUnavailable"));
    } catch {
      setError(t("requestError"));
    }
  }

  useEffect(() => {
    if (!autoSend || recorder.busy || recorder.failed) return;
    setAutoSend(false);
    if (text.trim() && !recorder.error) void send();
    // Wait for the recorder's final queued transcription before sending.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSend, recorder.busy, recorder.failed, recorder.error, text]);

  async function removeChat(id: string) {
    if (reviewActive || recorder.busy || prepare.isPending || !window.confirm(t("chatDeleteConfirm"))) return;
    try {
      await deleteChat.mutateAsync({ id: id });
      if (chatId === id) {
        selectChat(null);
      }
      await chatList.refetch();
    } catch {
      setError(t("requestError"));
    }
  }
  const examId = guide.selected?.status === "in_exam" ? guide.selected.id : undefined;
  async function attachVisit(id: string) {
    if (!chatId || visitId || !patientContextId || reviewActive || prepare.isPending || recorder.busy) return;
    const epoch = contextEpoch.current;
    try {
      await attach.mutateAsync({
        id: chatId,
        patientId: patientContextId,
        visit: { id, turnCount: messages.length / 2 },
      });
      if (epoch === contextEpoch.current) {
        rememberVisit(id);
        setError("");
      }
      void chatUtils.assistantChats.get.invalidate({ id: chatId });
    } catch {
      setError(t("visitLoadError"));
      void patientVisits.refetch();
    }
  }
  function openAction(action: ClinicalAction, key: string) {
    const target = actionTarget(action);
    if (!target || !patientContextId || selectedPatient.data?.id !== patientContextId) return false;
    if (target !== "schedule" && !examId) return false;
    if (hasUnsavedVoiceForm() && !window.confirm(t("voiceLeaveForm"))) return false;
    const token = startAction(key, patientContextId, target);
    if (!token) return false;
    if (target === "schedule") router.push(assistantRoutes.schedule(patientContextId, token));
    else {
      const command = recordCommand(action);
      if (!command) return false;
      dispatchVoiceCommand({ ...command, contextPatientId: patientContextId });
      router.push(assistantRoutes.record(patientContextId, target, examId, token));
    }
    setOpen(false);
    return true;
  }
  function showChat(id: string) {
    if (reviewActive || recorder.busy || prepare.isPending || !canSwitch()) return;
    setText("");
    setFiles([]);
    selectChat(id);
    setShowHistory(false);
  }
  function openVisit(event: React.MouseEvent, id: string) {
    if (
      (reviewActive || recorder.busy || prepare.isPending || text.trim() || files.length > 0) &&
      !window.confirm(t("visitLeaveConfirm"))
    )
      event.preventDefault();
    if (event.defaultPrevented || id === visitId) return;
    if (attach.isPending) {
      event.preventDefault();
      return;
    }
    contextEpoch.current++;
    if (chatId) {
      selectChat(null);
      setPatientContextId(patientContextId);
      setText("");
      setFiles([]);
      savePointer(chatStorageKey, "patient", patientContextId);
    }
    rememberVisit(id);
  }
  return {
    userId,
    practice,
    t,
    appointmentStatus,
    speciesLabel,
    locale,
    pathname,
    openAction,
    examId,
    attachVisit,
    showChat,
    open,
    setOpen,
    text,
    setText,
    setAutoSend,
    proposal,
    registrationActive,
    setRegistrationActive,
    documentActive,
    setDocumentActive,
    reviewActive,
    messages,
    chatId,
    patientContextId,
    selectedPatient: { data: selectedPatient.data, isLoading: selectedPatient.isLoading },
    showVisits,
    setShowVisits,
    patientVisits: {
      data: patientVisits.data,
      error: patientVisits.error,
      isLoading: patientVisits.isLoading,
    },
    guide,
    visitId,
    visitSearchOpen,
    setVisitSearchOpen,
    visitSearchText,
    setVisitSearchText,
    visitSearch: {
      data: visitSearch.data,
      isError: visitSearch.isError,
      isPending: visitSearch.isPending,
      reset: visitSearch.reset,
      variables: visitSearch.variables,
    },
    runSearch: () => visitSearch.mutate({ query: visitSearchText.trim() }),
    showHistory,
    setShowHistory,
    chatList: { data: chatList.data, error: chatList.error, isLoading: chatList.isLoading },
    chat: { error: chat.error, isLoading: chat.isLoading },
    deleteChat: { isPending: deleteChat.isPending },
    selectChat,
    canSwitch,
    newChat,
    identityReviewRequired,
    files,
    setFiles,
    sourceDigests,
    documentSources,
    error,
    fileInput,
    cameraInput,
    availability: { data: availability.data },
    prepare: { isPending: prepare.isPending },
    recorder,
    recording,
    choosePatient,
    addFiles,
    send,
    removeChat,
    openVisit,
  };
}
