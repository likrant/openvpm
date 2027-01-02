import { z } from "zod";
import { skipToken } from "@tanstack/react-query";
import { languageChoices } from "@/lib/assistant/spoken-language";
import {
  useSyncExternalStore,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  useState,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { SCRIBE_TRANSCRIPT_MAX_LENGTH } from "@/lib/scribe/policy";
import { bytesToBase64 } from "@/lib/scribe/audio";
import { scribeLanguageForTag } from "@/lib/scribe/language";
import {
  useScribeRecorder,
  rethrowForRecorder,
} from "@/lib/scribe/use-scribe-recorder";
import {
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILES_MAX,
  ASSISTANT_FILE_TYPES,
  ASSISTANT_TEXT_MAX,
} from "@/lib/assistant/proposal";
import { anchor, correctionTarget, type Selection, type Card } from "./model";

export function useThreads() {
  const router = useRouter(),
    locale = useLocale();
  const list = trpc.assistantPlanner.list.useQuery();
  const create = trpc.assistantPlanner.start.useMutation({
    onSuccess: async ({ id }) => {
      await list.refetch();
      router.push("/assistant/" + id);
    },
  });
  return {
    list: { data: list.data, error: list.isError },
    create: { isPending: create.isPending, error: create.isError },
    start: () => create.mutate({ language: scribeLanguageForTag(locale) }),
    navigate: (id: string) => router.push("/assistant/" + id),
  };
}
export function useWorkspace(threadId: string) {
  const t = useTranslations("floatingAssistant"),
    w = useTranslations("workspace");
  const utils = trpc.useUtils();
  const query = trpc.assistantPlanner.get.useQuery(
    { threadId },
    {
      refetchOnWindowFocus: true,
      retry: false,
      refetchInterval: (query) =>
        query.state.data?.operations.some((o) => o.status === "executing")
          ? 5000
          : false,
    },
  );
  const attachments = trpc.assistantArtifacts.list.useQuery(
    { threadId },
    { retry: false },
  );
  const [error, setError] = useState("");
  const [target, setTarget] = useState<Selection>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const decide = trpc.assistantPlanner.decide.useMutation();
  const apply = trpc.assistantPlanner.applyChange.useMutation();
  const reconcile = trpc.assistantActions.reconcile.useMutation();
  async function run(work: () => Promise<unknown>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch {
      setError(w("conflict"));
    } finally {
      await Promise.allSettled([
        query.refetch(),
        attachments.refetch(),
        utils.assistantPlanner.list.invalidate(),
      ]);
      pending.current = false;
      setBusy(false);
    }
  }
  function decision(
    card: Card,
    decision: "defer" | "resume" | "withdraw" | "switchRegistration",
  ) {
    if (
      !query.data ||
      (decision === "withdraw" &&
        !window.confirm(w("rejectPrompt", { title: card.title })))
    )
      return;
    const threadRevision = query.data.revision;
    void run(() =>
      decide.mutateAsync({
        threadId,
        taskId: card.id,
        status: card.status,
        revision: card.revision,
        threadRevision,
        decision,
      }),
    );
  }
  function select(card: Selection) {
    setTarget(card);
    anchor("assistant-message");
  }
  function amend(proposalId: string, index: number | number[]) {
    const revision = query.data?.revision;
    if (revision)
      void run(() =>
        apply.mutateAsync({ threadId, proposalId, index, revision }),
      );
  }
  return {
    threadId,
    query: { data: query.data, error: query.isError },
    files: attachments.data ?? [],
    error: attachments.error ? t("requestError") : error,
    run,
    decision,
    select,
    target,
    amend,
    busy,
    reconcile: { mutateAsync: reconcile.mutateAsync },
    t,
    w,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;

export function useComposer(m: Workspace) {
  const [text, setText] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [warning, setWarning] = useState("");
  const locale = useLocale();
  const languages = useMemo(() => languageChoices(locale), [locale]);
  const [spokenLanguage, setSpokenLanguage] = useState("");
  const [voice, setVoice] = useState(false);
  const receive = trpc.assistantPlanner.receive.useMutation(),
    propose = trpc.assistantPlanner.propose.useMutation();
  const reserve = trpc.assistantArtifacts.reserve.useMutation(),
    upload = trpc.assistantArtifacts.upload.useMutation();
  const availability = trpc.scribe.availability.useQuery();
  const transcription = trpc.scribe.transcribeSegment.useMutation();
  const transcribe = useRef(transcription.mutateAsync);
  transcribe.current = transcription.mutateAsync;
  const recorder = useScribeRecorder({
    transcribe: useCallback(
      async ({ clientKey: _key, ...input }) => {
        try {
          return await transcribe.current({
            ...input,
            spokenLanguage: spokenLanguage || undefined,
          });
        } catch (e) {
          rethrowForRecorder(e);
        }
      },
      [spokenLanguage],
    ),
    onText: useCallback((part: string) => {
      setVoice(true);
      setText((old) => [old, part].filter(Boolean).join(" "));
    }, []),
  });
  const recording = ["recording", "starting", "paused"].includes(
    recorder.status,
  );
  function mic() {
    if (recording) recorder.stop();
    else void recorder.start();
  }
  function add(list: FileList | null) {
    const next = [...files, ...Array.from(list ?? [])];
    if (
      next.length > ASSISTANT_FILES_MAX ||
      next.some(
        (f) =>
          !f.size ||
          f.size > ASSISTANT_FILE_MAX ||
          !ASSISTANT_FILE_TYPES.some((t) => t === f.type),
      )
    )
      return setWarning(m.t("fileError"));
    setWarning("");
    setFiles(next);
  }
  const timeline = m.query.data?.timeline ?? [];
  const planned = new Set(
    timeline
      .filter((e) => e.eventType === "plan.proposed")
      .map((e) => e.parentEventId),
  );
  const pendingVisit = timeline.find((e) => {
    if (e.inputType !== "visit" || planned.has(e.id)) return false;
    const expected = z
      .object({ expectedFiles: z.number() })
      .safeParse(e.payload);
    return (
      !expected.success ||
      expected.data.expectedFiles ===
        m.files.filter(
          (f) => f.eventId === e.id && f.storageStatus === "available",
        ).length
    );
  });
  const { clientId, patientId } = m.query.data?.defaults ?? {};
  const canStage = !pendingVisit && !m.target;
  const limit = canStage ? SCRIBE_TRANSCRIPT_MAX_LENGTH : ASSISTANT_TEXT_MAX;
  const blocked = m.busy || recorder.busy || !!recorder.failed;
  const patient = trpc.patients.getById.useQuery(
    pendingVisit && patientId ? { id: patientId } : skipToken,
  );
  const visits = trpc.appointments.listByPatient.useQuery(
    pendingVisit && patientId ? { patientId, limit: 100 } : skipToken,
    { refetchOnWindowFocus: "always" },
  );
  const options =
    visits.data?.filter((v) =>
      ["scheduled", "confirmed", "checked_in", "in_exam"].includes(v.status),
    ) ?? [];
  const [picked, pick] = useState("");
  const exams = options.filter((v) => v.status === "in_exam");
  const current =
    options.find((v) => v.id === picked) ??
    (exams.length === 1 ? exams[0] : undefined);
  const transition = trpc.appointments.updateStatus.useMutation();
  const identity =
    patient.data?.id === patientId && patient.data?.clientId === clientId
      ? patient.data
      : undefined;
  const visitName =
    identity &&
    [
      identity.name,
      [identity.clientFirstName, identity.clientLastName].join(" "),
    ].join(" · ");
  function processVisit() {
    if (
      !pendingVisit ||
      !patientId ||
      !clientId ||
      !identity ||
      blocked ||
      !current
    )
      return;
    if (current.status !== "in_exam") {
      const status = current.status === "checked_in" ? "in_exam" : "checked_in";
      if (
        !window.confirm(
          [
            visitName,
            current.startTime.toLocaleString(),
            m.t(status === "in_exam" ? "examBegin" : "examArrival"),
          ].join("\n"),
        )
      )
        return;
      void m.run(async () => {
        await transition.mutateAsync({ id: current.id, status });
        await visits.refetch();
      });
      return;
    }
    void m.run(() =>
      propose.mutateAsync({
        threadId: m.threadId,
        eventId: pendingVisit.id,
        visitIdentity: { patientId, clientId, appointmentId: current.id },
        language: scribeLanguageForTag(locale),
      }),
    );
  }
  const disabled =
    blocked ||
    text.length > ASSISTANT_TEXT_MAX ||
    (!text.trim() && (!files.length || !!m.target));
  // Retain the same event for a retry of the same input after a failed upload.
  const retry = useRef<{
    text: string;
    files: File[];
    eventId: string;
    target: Selection;
    visit: boolean;
  } | null>(null);
  function submit(visit: boolean) {
    if (
      visit
        ? !canStage || blocked || !text.trim() || text.length > limit
        : disabled
    )
      return;
    const { threadId, target } = m;
    void m.run(async () => {
      const selection = correctionTarget(m.query.data?.cards ?? [], target);
      const prev = retry.current;
      const eventId =
        prev &&
        prev.visit === visit &&
        prev.text === text &&
        prev.files === files &&
        prev.target === target
          ? prev.eventId
          : (
              await receive.mutateAsync({
                threadId,
                text,
                expectedFiles: visit ? files.length : undefined,
                mode: visit
                  ? "visit"
                  : voice
                    ? "voice"
                    : files.length
                      ? "file"
                      : "text",
              })
            ).id;
      retry.current = { text, files, eventId, target, visit };
      for (const [i, file] of files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const checksumSha256 = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (n) => n.toString(16).padStart(2, "0"),
        ).join("");
        const item = await reserve.mutateAsync({
          threadId,
          eventId,
          ordinal: i + 1,
          sizeBytes: file.size,
          mimeType: ASSISTANT_FILE_TYPES.find((t) => t === file.type)!,
          checksumSha256,
        });
        if (item.storageStatus !== "available")
          await upload.mutateAsync({
            threadId,
            id: item.id,
            bytes: bytesToBase64(bytes),
          });
      }
      if (!visit)
        await propose.mutateAsync({
          threadId,
          eventId,
          language: scribeLanguageForTag(locale),
          ...selection,
          identifyingVisit: !!pendingVisit && !m.target,
        });
      retry.current = null;
      setText("");
      setFiles([]);
      setVoice(false);
      setWarning("");
      m.select(null);
    });
  }
  return {
    text,
    setText,
    files,
    warning,
    recorder,
    recording,
    languages,
    spokenLanguage,
    setSpokenLanguage,
    canRecord: availability.data?.enabled && availability.data.canRecord,
    mic,
    add,
    remove: (i: number) => setFiles(files.filter((_, j) => i !== j)),
    send: () => submit(false),
    disabled,
    limit,
    stageVisit: () => submit(true),
    visitName,
    patientId,
    options,
    current,
    pick,
    loadingVisits: visits.isLoading || patient.isLoading,
    refreshVisits: () => visits.refetch(),
    processVisit,
    visitReady: !!clientId && !!patientId,
    visitPrompt: clientId ? ("visitPet" as const) : ("visitOwner" as const),
    pendingVisit,
    canStage: canStage && !!text.trim() && !blocked && text.length <= limit,
  };
}

const compact = "(width < 64rem)";
function subscribeLayout(change: () => void) {
  const media = window.matchMedia(compact);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export function useMobileChat() {
  return useSyncExternalStore<boolean | null>(
    subscribeLayout,
    () => window.matchMedia(compact).matches,
    () => null,
  );
}

export function useLatestMessage(mobile: boolean, lastId?: string) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = list.current?.parentElement;
    if (mobile && viewport && lastId)
      viewport.scrollTop = viewport.scrollHeight;
  }, [mobile, lastId]);
  return list;
}
