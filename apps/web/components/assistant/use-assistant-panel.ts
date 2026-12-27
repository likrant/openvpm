"use client";
import { skipToken } from "@tanstack/react-query";
import { reviewActions } from "@/lib/assistant/clinical-actions";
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
import { displaySexKey, displaySpeciesKey, missingFieldParts } from "@/lib/assistant/display";
import {
  ASSISTANT_TEXT_MAX,
  ASSISTANT_FILES_MAX,
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILE_TYPES,
  documentDestination,
  proposedActions,
  type AssistantProposal,
} from "@/lib/assistant/proposal";
import type { AssistantChatTurn } from "@/lib/assistant/chat-history";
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
  const reviewActive = registrationActive || documentActive;
  useEffect(() => {
    setAssistantDocumentPending(documentActive);
    return () => setAssistantDocumentPending(false);
  }, [documentActive]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [patientContextId, setPatientContextId] = useState<string | null>(null);
  const selectChatPatient = trpc.assistantChats.selectPatient.useMutation();
  const selectedPatient = trpc.patients.getById.useQuery(
    patientContextId ? { id: patientContextId } : skipToken,
    { retry: false },
  );
  const [showVisits, setShowVisits] = useState(false);
  const patientVisits = trpc.appointments.listByPatient.useQuery(
    patientContextId ? { patientId: patientContextId, limit: 20 } : skipToken,
    { enabled: open && showVisits && !!selectedPatient.data, retry: false },
  );
  const [visitId, setVisitId] = useState<string | null>(null);
  const visitKey = JSON.stringify(["assistant-visit", userId, chatId, patientContextId]);
  useEffect(() => {
    try {
      setVisitId(sessionStorage.getItem(visitKey));
    } catch {
      setVisitId(null);
    }
  }, [visitKey]);
  const guide = visitGuide(patientVisits.data, visitId, patientVisits.isFetching || patientVisits.isError);
  const [visitSearchOpen, setVisitSearchOpen] = useState(false);
  const [visitSearchText, setVisitSearchText] = useState("");
  const visitSearch = trpc.assistantRegistration.search.useMutation();
  const [showHistory, setShowHistory] = useState(false);
  const loadedChat = useRef<string | null>(null);
  const chatStorageKey = `assistant-chat:${userId}`;
  const chatList = trpc.assistantChats.list.useQuery(undefined, {
    enabled: open && showHistory,
    retry: false,
  });
  const chat = trpc.assistantChats.get.useQuery(chatId ? { id: chatId } : skipToken, { retry: false });
  const deleteChat = trpc.assistantChats.delete.useMutation();
  const chatUtils = trpc.useUtils();
  useEffect(() => {
    try {
      const restored = sessionStorage.getItem(chatStorageKey);
      setChatId(restored);
      if (!restored) {
        const patient = sessionStorage.getItem(chatStorageKey + "-patient");
        if (patient && /^[a-f0-9-]{36}$/i.test(patient)) {
          setPatientContextId(patient);
          setShowVisits(true);
        }
      }
    } catch {}
  }, [chatStorageKey]);
  function selectChat(id: string | null) {
    setDocumentSources([]);
    clearVoiceCommand();
    loadedChat.current = null;
    setPatientContextId(null);
    setChatId(id);
    try {
      sessionStorage.removeItem(chatStorageKey + "-patient");
      if (id) sessionStorage.setItem(chatStorageKey, id);
      else sessionStorage.removeItem(chatStorageKey);
    } catch {}
  }
  function canSwitch() {
    return !(text.trim() || files.length || hasUnsavedVoiceForm()) || window.confirm(t("chatDiscardInput"));
  }
  function newChat() {
    if (reviewActive || recorder.busy || prepare.isPending || !canSwitch()) return;
    selectChat(null);
    setMessages([]);
    setProposal(null);
    setHasDocuments(false);
    setIdentityReviewRequired(false);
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
    setPatientContextId(id);
    setShowVisits(Boolean(id));
    if (!chatId) {
      try {
        if (id) sessionStorage.setItem(chatStorageKey + "-patient", id);
        else sessionStorage.removeItem(chatStorageKey + "-patient");
      } catch {
        /* No storage available. */
      }
    }
    if (chatId)
      selectChatPatient.mutate(
        { id: chatId, patientId: id },
        { onError: () => setError(t("contextPatientError")) },
      );
  }
  const choosePatientRef = useRef(choosePatient);
  choosePatientRef.current = choosePatient;
  useEffect(() => {
    const match = pathname.match(
      /^\/patients\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    );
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

  function formatTurn(turn: AssistantChatTurn): string {
    const p = turn.proposal;
    const speciesKey = p.patient.species ? displaySpeciesKey(p.patient.species) : null;
    const sexKey = p.patient.sex ? displaySexKey(p.patient.sex) : null;
    const species =
      speciesKey && speciesLabel.has(speciesKey as never)
        ? speciesLabel(speciesKey as never)
        : p.patient.species;
    const sex = sexKey ? t(sexKey) : p.patient.sex;
    const fieldLabels = {
      name: t("displayName"),
      firstName: t("displayFirstName"),
      lastName: t("displayLastName"),
      phone: t("phone"),
      email: t("displayEmail"),
      address: t("displayAddress"),
      city: t("displayCity"),
      species: t("species"),
      breed: t("breed"),
      sex: t("sex"),
      age: t("age"),
      dob: t("displayDob"),
      color: t("displayColor"),
      microchip: t("displayMicrochip"),
    };
    const missingLabel = (value: string) => {
      const parts = missingFieldParts(value);
      return parts
        ? `${parts.entity === "client" ? t("ownerName") : t("patientName")} — ${fieldLabels[parts.field]}`
        : value;
    };
    const entries = [
      [t("ownerName"), p.owner.name],
      [t("phone"), p.owner.phone],
      [t("patientName"), p.patient.name],
      [t("species"), species],
      [t("breed"), p.patient.breed],
      [t("sex"), sex],
      [t("age"), p.patient.age],
    ].filter((entry): entry is [string, string] => Boolean(entry[1]));
    const actionLabels = {
      "client.find": t("actionFindClient"),
      "patient.find": t("actionFindPatient"),
      "client.create": t("actionClient"),
      "patient.create": t("actionPatient"),
      "visit.note": t("actionNote"),
    };
    const actions = proposedActions(p.requestedActions).map(
      (action) => `${t("proposedAction")}: ${actionLabels[action.id]}`,
    );
    const destinationLabels = {
      lab_results: t("labResults"),
      medical_record: t("medicalRecord"),
      unclassified: t("unclassified"),
    };
    const documents = p.documents
      .map((document) => ({
        ...document,
        destination: documentDestination(document.type),
      }))
      .flatMap((d) => [
        `${t("documentNumber")} ${d.fileNumber}: ${d.title} — ${t("destination")}: ${destinationLabels[d.destination]}`,
        ...(d.ownerName ? [`${t("ownerName")}: ${d.ownerName}`] : []),
        ...(d.patientName ? [`${t("patientName")}: ${d.patientName}`] : []),
        ...(d.sourceDate ? [`${t("documentSourceDate")}: ${d.sourceDate}`] : []),
        ...d.findings.map((f) =>
          [f.label, f.value, f.unit, f.reference, f.page ? `${t("docPage")} ${f.page}` : null]
            .filter(Boolean)
            .join(" · "),
        ),
        ...d.uncertainty.map((v) => `${t("uncertain")}: ${v}`),
      ]);
    const summary = [
      p.navigation && p.navigation.kind !== "none" ? t("voiceCommandRecognized") : p.reply,
      ...(turn.identityReviewRequired ? [t("multipleDocumentsWarning")] : []),
      ...(turn.documentCoverageIncomplete ? [t("documentCoverageWarning")] : []),
      ...actions,
      ...documents,
      ...entries.map(([key, value]) => `${key}: ${value}`),
      ...p.missing.map((v) => `${t("missing")}: ${missingLabel(v)}`),
      ...p.uncertainty.map((v) => `${t("uncertain")}: ${v}`),
    ].join("\n");
    return summary;
  }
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
    setPatientContextId(turns.at(-1)?.patientContextId ?? null);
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
        ...(chatId ? { chatId } : {}),
      });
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
        try {
          sessionStorage.setItem(chatStorageKey, result.chatId);
        } catch {}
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
        const recordTab =
          command.record?.type === "prescription"
            ? "prescriptions"
            : command.record?.type === "vaccination"
              ? "vaccinations"
              : "procedures";
        const recordTarget = result.patientContextId
          ? `/records?patientId=${encodeURIComponent(result.patientContextId)}&tab=${recordTab}&new=1`
          : "/records";
        const target =
          command.kind === "client_search"
            ? "/clients"
            : command.kind === "patient_search"
              ? "/patients"
              : command.kind === "schedule"
                ? "/schedule"
                : command.kind === "client_new" || command.kind === "fill_client"
                  ? "/clients/new"
                  : command.kind === "patient_new" || command.kind === "fill_patient"
                    ? "/patients/new"
                    : command.kind === "record_new"
                      ? recordTarget
                      : command.kind === "record_fill"
                        ? "/records"
                        : pathname;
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
        setMessages([]);
        setProposal(null);
        setHasDocuments(false);
        setIdentityReviewRequired(false);
      }
      await chatList.refetch();
    } catch {
      setError(t("requestError"));
    }
  }
  function openVisit(event: React.MouseEvent, id: string) {
    if (
      (reviewActive || recorder.busy || prepare.isPending || text.trim() || files.length > 0) &&
      !window.confirm(t("visitLeaveConfirm"))
    )
      event.preventDefault();
    if (!event.defaultPrevented) {
      setVisitId(id);
      try {
        sessionStorage.setItem(visitKey, id);
      } catch {
        /* Keep in memory. */
      }
    }
  }
  return {
    userId,
    practice,
    t,
    appointmentStatus,
    speciesLabel,
    locale,
    pathname,
    router,
    open,
    setOpen,
    text,
    setText,
    setAutoSend,
    proposal,
    setProposal,
    registrationActive,
    setRegistrationActive,
    documentActive,
    setDocumentActive,
    reviewActive,
    messages,
    setMessages,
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
    setHasDocuments,
    identityReviewRequired,
    setIdentityReviewRequired,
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
