import { languageChoices } from "@/lib/assistant/spoken-language";
import { useMemo, useCallback, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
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
  function amend(proposalId: string, index: number) {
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
    else if (window.confirm(m.t("consent"))) void recorder.start();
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
  const disabled =
    m.busy ||
    recorder.busy ||
    !!recorder.failed ||
    text.length > ASSISTANT_TEXT_MAX ||
    (!text.trim() && (!files.length || !!m.target));
  // Retain the same event for a retry of the same input after a failed upload.
  const retry = useRef<{
    text: string;
    files: File[];
    eventId: string;
    target: Selection;
  } | null>(null);
  function send() {
    if (disabled) return;
    const { threadId, target } = m;
    void m.run(async () => {
      const selection = correctionTarget(m.query.data?.cards ?? [], target);
      const prev = retry.current;
      const eventId =
        prev &&
        prev.text === text &&
        prev.files === files &&
        prev.target === target
          ? prev.eventId
          : (
              await receive.mutateAsync({
                threadId,
                text,
                mode: voice ? "voice" : files.length ? "file" : "text",
              })
            ).id;
      retry.current = { text, files, eventId, target };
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
      await propose.mutateAsync({ threadId, eventId, ...selection });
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
    send,
    disabled,
  };
}
