import type { useAssistantPanel } from "./use-assistant-panel";
import { Camera, FilePlus2, Mic, Send, Square } from "lucide-react";
import Link from "next/link";
import { ASSISTANT_TEXT_MAX, ASSISTANT_FILE_TYPES } from "@/lib/assistant/proposal";

export function MessageInput({ model }: { model: ReturnType<typeof useAssistantPanel> }) {
  const {
    t,
    setOpen,
    text,
    setText,
    setAutoSend,
    reviewActive,
    chatId,
    chat,
    files,
    setFiles,
    error,
    fileInput,
    cameraInput,
    availability,
    prepare,
    recorder,
    recording,
    addFiles,
    send,
  } = model;

  return (
    <>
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
              {recorder.hearingNothing && <p className="text-xs text-muted-foreground">{t("micNoSound")}</p>}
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
              (!recording && (!availability.data?.enabled || !availability.data?.canRecord || recorder.busy))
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
    </>
  );
}
