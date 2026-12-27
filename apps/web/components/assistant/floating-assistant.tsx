"use client";

import { skipToken } from "@tanstack/react-query";

import { startAction } from "@/lib/assistant/action-progress";
import { ClinicalReview } from "./clinical-review";
import { ResumeVisit } from "./resume-visit";
import { OrdinalPicker } from "./ordinal-picker";
import { actionTarget, recordCommand, reviewActions } from "@/lib/assistant/clinical-actions";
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
import { useSession } from "next-auth/react";
import { Camera, FilePlus2, MessageSquarePlus, Mic, Send, Sparkles, Square, X } from "lucide-react";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { fileBase64, DocumentSourcePreview } from "./document-source";
import { DocumentReview } from "@/components/assistant/document-review";
import { RegistrationReview } from "@/components/assistant/registration-review";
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

type Message = { role: "user" | "assistant"; content: string; history: string };

export function FloatingAssistant() {
  const { data: session } = useSession();
  if (session?.user?.role !== "admin" && session?.user?.role !== "veterinarian") return null;
  return <AssistantPanel userId={session.user.id} practice={session.user.practiceId} />;
}

function AssistantPanel({ userId, practice }: { userId: string; practice: string }) {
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
          history: turn.text || t("documentSent"),
        },
        {
          role: "assistant" as const,
          content: formatTurn(turn),
          history: JSON.stringify({
            ...turn.proposal,
            identityReviewRequired: turn.identityReviewRequired,
          }),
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
      const history: { role: "user" | "assistant"; content: string }[] = [];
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
        history,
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
          history: current || t("documentSent"),
        },
        {
          role: "assistant",
          content: summary,
          history: JSON.stringify({
            ...p,
            identityReviewRequired: result.identityReviewRequired,
          }),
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

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 print:hidden">
      <section
        hidden={!open}
        aria-label={t("title")}
        className={`${open ? "flex" : "hidden"} h-[min(650px,calc(100dvh-6rem))] w-[min(440px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl`}
      >
        <header className="flex items-center justify-between border-b border-border p-3">
          <strong>{t("title")}</strong>
          <button type="button" aria-label={t("close")} onClick={() => setOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </header>
        {open && !pathname.startsWith("/records/new-soap/") && (
          <ResumeVisit
            key={practice + userId}
            practice={practice}
            user={userId}
            disabled={reviewActive || recorder.busy || prepare.isPending}
            canLeave={canSwitch}
          />
        )}
        <div className="space-y-1.5 border-b border-border p-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              title={t("chatNewHint")}
              className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5 font-medium text-primary disabled:opacity-50"
              disabled={reviewActive || recorder.busy || prepare.isPending}
              onClick={newChat}
            >
              <MessageSquarePlus aria-hidden="true" className="h-4 w-4" />
              {t("chatNew")}
            </button>
            <button
              type="button"
              className="rounded-md border px-2.5 py-1.5 disabled:opacity-50"
              disabled={reviewActive || recorder.busy || prepare.isPending}
              onClick={() => setShowHistory((value) => !value)}
            >
              {t("chatHistory")}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("chatNewHint")}</p>
        </div>
        {patientContextId && (
          <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs">
            <span>
              {t("contextPatient")}:{" "}
              {selectedPatient.data
                ? [
                    selectedPatient.data.name,
                    selectedPatient.data.clientFirstName,
                    selectedPatient.data.clientLastName,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : selectedPatient.isLoading
                  ? t("regLoading")
                  : t("contextPatientUnavailable")}
            </span>
            <button
              type="button"
              className="underline disabled:opacity-50"
              disabled={reviewActive || recorder.busy || prepare.isPending}
              onClick={() => choosePatient(null)}
            >
              {t("contextPatientClear")}
            </button>
          </div>
        )}
        <div className="border-b px-3 py-2 text-sm">
          <button
            type="button"
            className="underline"
            aria-expanded={visitSearchOpen}
            disabled={reviewActive}
            onClick={() => setVisitSearchOpen((value) => !value)}
          >
            {t("regSearch")}
          </button>
          {visitSearchOpen && (
            <div className="space-y-2 pt-2">
              <label className="block">
                {t("regSearch")}
                <input
                  className="mt-1 w-full rounded border bg-background p-1"
                  value={visitSearchText}
                  maxLength={128}
                  onChange={(event) => setVisitSearchText(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="rounded border px-2 py-1 disabled:opacity-50"
                disabled={
                  reviewActive ||
                  recorder.busy ||
                  prepare.isPending ||
                  visitSearchText.trim().length < 2 ||
                  visitSearch.isPending
                }
                onClick={() => visitSearch.mutate({ query: visitSearchText.trim() })}
              >
                {t("regSearch")}
              </button>
              {visitSearch.isPending && <p role="status">{t("regSearching")}</p>}
              {visitSearch.isError && <p role="alert">{t("requestError")}</p>}
              {open &&
                visitSearch.variables?.query === visitSearchText.trim() &&
                visitSearch.data &&
                !visitSearch.isPending && (
                  <OrdinalPicker
                    type="patient"
                    key={JSON.stringify(visitSearch.data.patientMatches.map((p) => p.id))}
                    disabled={reviewActive || recorder.busy || prepare.isPending}
                    labels={visitSearch.data.patientMatches.map((p) =>
                      [p.name, p.firstName, p.lastName, p.breed, p.dob].filter(Boolean).join(" · "),
                    )}
                    choose={(index) => {
                      const p = visitSearch.data?.patientMatches[index];
                      if (!p) return;
                      choosePatient(p.id);
                      setShowVisits(true);
                      setVisitSearchOpen(false);
                      setVisitSearchText("");
                      visitSearch.reset();
                    }}
                  />
                )}
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {visitSearch.variables?.query === visitSearchText.trim() &&
                  visitSearch.data?.patientMatches.map((patient, index) => (
                    <button
                      type="button"
                      key={patient.id}
                      className="block w-full rounded border p-2 text-left disabled:opacity-50"
                      disabled={reviewActive || recorder.busy || prepare.isPending}
                      onClick={() => {
                        choosePatient(patient.id);
                        setShowVisits(true);
                        setVisitSearchOpen(false);
                        setVisitSearchText("");
                        visitSearch.reset();
                      }}
                    >
                      {index + 1}. {patient.name} · {patient.firstName} {patient.lastName} ·{" "}
                      {speciesLabel(patient.species)} {patient.breed} {patient.dob} · {patient.status}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
        {patientContextId && selectedPatient.data && (
          <div className="border-b px-3 py-2 text-sm">
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="underline"
                aria-expanded={showVisits}
                onClick={() => setShowVisits((value) => !value)}
              >
                {t("visitShow")}
              </button>
              {showVisits && guide.maySchedule && (
                <a
                  className="underline"
                  href={`/schedule?assistantPatientId=${encodeURIComponent(patientContextId)}`}
                  onClick={(event) => {
                    if (
                      (reviewActive ||
                        recorder.busy ||
                        prepare.isPending ||
                        text.trim() ||
                        files.length > 0) &&
                      !window.confirm(t("visitLeaveConfirm"))
                    )
                      event.preventDefault();
                  }}
                >
                  {t("visitNew")}
                </a>
              )}
            </div>
            {showVisits && (
              <div className="max-h-40 space-y-2 overflow-y-auto pt-2">
                {guide.needsChoice && <p role="status">{t("visitChoose")}</p>}
                {guide.selected && (
                  <p className="font-semibold">
                    {t("visitDefault")} · {new Date(guide.selected.startTime).toLocaleString(locale)} ·{" "}
                    {appointmentStatus(guide.selected.status)}
                  </p>
                )}
                {guide.previous && (
                  <Link
                    className="underline"
                    href={"/encounters/" + guide.previous.id}
                    onClick={(event) => {
                      if (
                        (reviewActive ||
                          recorder.busy ||
                          prepare.isPending ||
                          text.trim() ||
                          files.length > 0) &&
                        !window.confirm(t("visitLeaveConfirm"))
                      )
                        event.preventDefault();
                    }}
                  >
                    {t("visitPrevious")}
                  </Link>
                )}
                {patientVisits.isLoading && <p role="status">{t("regLoading")}</p>}
                {patientVisits.error && <p role="alert">{t("visitLoadError")}</p>}
                {patientVisits.data?.length === 0 && <p>{t("visitNone")}</p>}
                {patientVisits.data?.map((visit) => (
                  <a
                    key={visit.id}
                    className="block rounded border p-2 underline"
                    href={`/encounters/${visit.id}`}
                    onClick={(event) => {
                      if (
                        (reviewActive ||
                          recorder.busy ||
                          prepare.isPending ||
                          text.trim() ||
                          files.length > 0) &&
                        !window.confirm(t("visitLeaveConfirm"))
                      )
                        event.preventDefault();
                      if (!event.defaultPrevented) {
                        setVisitId(visit.id);
                        try {
                          sessionStorage.setItem(visitKey, visit.id);
                        } catch {
                          /* Keep in memory. */
                        }
                      }
                    }}
                  >
                    {new Intl.DateTimeFormat(locale, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(visit.startTime))}{" "}
                    · {visit.typeName || t("visitDefault")} · {appointmentStatus(visit.status)}
                  </a>
                ))}
                <p className="text-xs text-muted-foreground">{t("visitLimit")}</p>
              </div>
            )}
          </div>
        )}
        {showHistory && (
          <div className="max-h-44 overflow-y-auto border-b p-2 text-sm">
            <p>{t("chatRetention")}</p>
            {chatList.isLoading && <p>{t("regLoading")}</p>}
            {chatList.error && <p role="alert">{t("requestError")}</p>}
            {chatList.data?.map((item) => (
              <div key={item.id} className="flex gap-2 py-1">
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left underline disabled:opacity-50"
                  disabled={reviewActive || recorder.busy || prepare.isPending}
                  onClick={() => {
                    if (reviewActive || recorder.busy || prepare.isPending || !canSwitch()) return;
                    setText("");
                    setFiles([]);
                    setMessages([]);
                    setProposal(null);
                    selectChat(item.id);
                    setShowHistory(false);
                  }}
                >
                  {item.title || t("documentSent")}
                </button>
                <button
                  type="button"
                  className="underline disabled:opacity-50"
                  disabled={deleteChat.isPending || reviewActive || recorder.busy || prepare.isPending}
                  onClick={async () => {
                    if (
                      reviewActive ||
                      recorder.busy ||
                      prepare.isPending ||
                      !window.confirm(t("chatDeleteConfirm"))
                    )
                      return;
                    try {
                      await deleteChat.mutateAsync({ id: item.id });
                      if (chatId === item.id) {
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
                  }}
                >
                  {t("remove")}
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
          <p className="text-sm text-muted-foreground">{t("intro")}</p>
          {messages.map((m, i) => (
            <div
              key={i}
              className={`whitespace-pre-wrap rounded-lg p-3 text-sm ${m.role === "user" ? "ml-6 bg-primary text-primary-foreground" : "mr-6 bg-muted"}`}
            >
              {m.content}
            </div>
          ))}
          {prepare.isPending && <p className="text-sm">{t("thinking")}</p>}
          {!!proposal?.clinical?.length && !identityReviewRequired && (
            <ClinicalReview
              key={JSON.stringify([chatId, messages.length, patientContextId])}
              scope={JSON.stringify([userId, chatId, messages.length, patientContextId])}
              items={proposal.clinical}
              patient={selectedPatient.data?.id === patientContextId ? patientContextId : null}
              busy={reviewActive || recorder.busy || prepare.isPending || !!text.trim() || files.length > 0}
              onOpen={(action, key) => {
                const target = actionTarget(action);
                if (!target || !patientContextId || selectedPatient.data?.id !== patientContextId)
                  return false;
                if (hasUnsavedVoiceForm() && !window.confirm(t("voiceLeaveForm"))) return false;
                const token = startAction(key, patientContextId, target);
                if (!token) return false;
                const id = encodeURIComponent(patientContextId);
                const tracking = "&assistantAction=" + token;
                if (target === "schedule") router.push("/schedule?assistantPatientId=" + id + tracking);
                else {
                  const command = recordCommand(action);
                  if (!command) return false;
                  dispatchVoiceCommand({
                    ...command,
                    contextPatientId: patientContextId,
                  });
                  const visit =
                    guide.selected?.status === "in_exam" ? "&appointmentId=" + guide.selected.id : "";
                  router.push("/records?patientId=" + id + "&tab=" + target + "&new=1" + visit + tracking);
                }
                setOpen(false);
                return true;
              }}
            />
          )}
          {!documentActive && documentSources.length > 0 && <DocumentSourcePreview files={documentSources} />}
          <DocumentReview
            digests={sourceDigests}
            sources={documentSources}
            proposal={proposal}
            userId={userId}
            onDraftActive={setDocumentActive}
            inputBusy={
              registrationActive || recorder.busy || prepare.isPending || !!text.trim() || files.length > 0
            }
          />
          <RegistrationReview
            key={JSON.stringify([chatId, identityReviewRequired])}
            recoveryOnly={
              identityReviewRequired ||
              !proposal ||
              (proposal.intent !== "registration" && !proposal.documents.length)
            }
            proposal={identityReviewRequired ? null : proposal}
            userId={userId}
            onDraftActive={setRegistrationActive}
            onStartNew={() => {
              selectChat(null);
              setMessages([]);
              setProposal(null);
              setHasDocuments(false);
              setIdentityReviewRequired(false);
            }}
            inputBusy={
              documentActive || recorder.busy || prepare.isPending || !!text.trim() || files.length > 0
            }
          />
        </div>
        <div className="space-y-2 border-t border-border p-3">
          <p className="text-xs text-muted-foreground">
            {reviewActive && `${t("regFinishFirst")} `}
            {t("previewOnly")}{" "}
            <Link href="/forms" className="underline" onClick={() => setOpen(false)}>
              {t("openForms")}
            </Link>
          </p>
          {files.length > 0 && (
            <ul className="space-y-1 text-xs">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex justify-between gap-2">
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    aria-label={`${t("remove")} ${file.name}`}
                    onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                  >
                    {t("remove")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {chatId && chat.error && (
            <p role="alert" className="text-xs text-destructive">
              {t("chatLoadError")}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {recorder.error && (
            <p role="alert" className="text-xs text-destructive">
              {recorder.error}
            </p>
          )}
          {recorder.failed && (
            <div className="text-xs text-destructive">
              {t("audioFailed")}{" "}
              <button type="button" className="underline" onClick={recorder.retry}>
                {t("retry")}
              </button>
            </div>
          )}
          {recording && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 rounded-lg border border-red-500/60 bg-red-500/10 px-3 py-2 text-sm"
            >
              <span
                aria-hidden="true"
                className="h-3 w-3 shrink-0 rounded-full bg-red-500 motion-safe:animate-pulse"
              />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-red-500">
                  {recorder.interrupted
                    ? t("micInterrupted")
                    : recorder.status === "starting"
                      ? t("micStarting")
                      : recorder.status === "paused"
                        ? t("micPaused")
                        : t("micListening")}
                </p>
                {recorder.hearingNothing && (
                  <p className="text-xs text-muted-foreground">{t("micNoSound")}</p>
                )}
              </div>
              <span aria-hidden="true" className="font-mono text-xs tabular-nums">
                {Math.floor(recorder.elapsedSeconds / 60)}:
                {String(recorder.elapsedSeconds % 60).padStart(2, "0")}
              </span>
            </div>
          )}
          {!recording && recorder.busy && (
            <p role="status" className="text-xs text-primary">
              {t("transcribing")}
            </p>
          )}
          <textarea
            disabled={reviewActive || prepare.isPending}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={ASSISTANT_TEXT_MAX}
            rows={3}
            placeholder={t("placeholder")}
            className="w-full resize-none rounded-md border border-input bg-background p-2 text-sm"
          />
          <div className="flex items-center gap-2">
            <input
              ref={fileInput}
              hidden
              type="file"
              accept={ASSISTANT_FILE_TYPES.join(",")}
              multiple
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              ref={cameraInput}
              hidden
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              aria-label={t("attach")}
              title={t("attach")}
              className="rounded-md border p-2 disabled:opacity-50"
              disabled={reviewActive || prepare.isPending}
              onClick={() => fileInput.current?.click()}
            >
              <FilePlus2 className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label={t("camera")}
              title={t("camera")}
              className="rounded-md border p-2 disabled:opacity-50"
              disabled={reviewActive || prepare.isPending}
              onClick={() => cameraInput.current?.click()}
            >
              <Camera className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label={recording ? t("stop") : t("start")}
              title={recording ? t("stop") : t("start")}
              className={`rounded-full p-3 text-primary-foreground disabled:opacity-50 ${recording ? "bg-red-600" : "bg-primary"}`}
              disabled={
                reviewActive ||
                prepare.isPending ||
                (!recording &&
                  (!availability.data?.enabled || !availability.data?.canRecord || recorder.busy))
              }
              onClick={() => {
                if (recording) {
                  setAutoSend(true);
                  recorder.stop();
                } else {
                  setAutoSend(false);
                  void recorder.start();
                }
              }}
            >
              {recording ? <Square className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <button
              type="button"
              aria-label={t("send")}
              className="ml-auto rounded-md bg-primary p-2 text-primary-foreground disabled:opacity-50"
              disabled={
                prepare.isPending ||
                recorder.busy ||
                reviewActive ||
                (!!chatId && (chat.isLoading || !!chat.error)) ||
                (!text.trim() && !files.length)
              }
              onClick={() => void send()}
            >
              <Send className="h-5 w-5" />
            </button>
          </div>
        </div>
      </section>
      <button
        type="button"
        aria-label={t("open")}
        title={t("open")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="relative inline-flex min-h-14 items-center gap-2 rounded-full bg-primary px-4 font-medium text-primary-foreground shadow-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Sparkles aria-hidden="true" className="h-5 w-5" />
        <span>{t("launcherLabel")}</span>
        <Mic aria-hidden="true" className="h-5 w-5" />
        {recording && (
          <span className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full bg-red-500 motion-safe:animate-pulse" />
        )}
      </button>
    </div>
  );
}
