import { Paperclip, Mic, Square, Send, FileText } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  ASSISTANT_FILE_TYPES,
  ASSISTANT_TEXT_MAX,
} from "@/lib/assistant/proposal";
import {
  anchor,
  changeSet,
  fields,
  type Attachment,
  type Conversation,
} from "./model";
import { useComposer, type Workspace } from "./use-workspace";
import { primary, secondary, input, jump } from "./styles";

function FilePreview({ file, m }: { file: Attachment; m: Workspace }) {
  const preview = trpc.assistantArtifacts.preview.useMutation();
  const data = preview.data;
  const source = data
    ? "data:" + data.mimeType + ";base64," + data.bytes
    : undefined;
  return (
    <div
      id={"file-" + file.id}
      tabIndex={-1}
      className="my-2 rounded-lg border border-border bg-background p-2"
    >
      <button
        className={jump}
        disabled={file.storageStatus !== "available" || preview.isPending}
        onClick={() =>
          data
            ? preview.reset()
            : preview.mutate({ threadId: m.threadId, id: file.id })
        }
      >
        <FileText className="mr-1 inline size-4" />
        {m.t("documentSent")} {file.ordinal} · {file.mimeType.split("/")[1]} ·{" "}
        {Math.ceil(file.sizeBytes / 1024)} KB
      </button>
      {preview.error && <p role="alert">{m.t("requestError")}</p>}
      {source &&
        (data?.mimeType === "application/pdf" ? (
          <iframe
            sandbox=""
            title={m.t("documentSent")}
            className="mt-2 h-80 w-full"
            src={source}
          />
        ) : (
          <img
            className="mt-2 max-h-80 max-w-full rounded object-contain"
            src={source}
            alt={m.t("documentSent")}
          />
        ))}
    </div>
  );
}

function Diff({
  m,
  data,
  event,
}: {
  m: Workspace;
  data: Conversation;
  event: Conversation["timeline"][number];
}) {
  const changes = changeSet.safeParse(event.payload).data?.changes ?? [];
  return (
    <>
      {changes.map((change, i) => {
        if (!change.target) return null;
        const old = data.cards.find((c) => c.id === change.target?.id);
        if (!old || old.revision !== change.target.revision) return null;
        return (
          <div
            key={i}
            className="mt-3 space-y-2 rounded-lg border border-border p-3"
          >
            <button className={jump} onClick={() => anchor("task-" + old.id)}>
              {old.title}
            </button>
            <del className="block">
              {fields(old.input)
                .map((s) => s.quote)
                .join(" · ")}
            </del>
            {change.action === "correct" && (
              <ins className="block">
                {change.title} ·{" "}
                {change.evidence.map((s) => s.quote).join(" · ")}
              </ins>
            )}
            {change.uncertainty.map((u, j) => (
              <p key={j}>
                {m.t("uncertain")} · {u}
              </p>
            ))}
            {change.invalidated.length > 0 && (
              <p>
                {m.w("affected")} ·{" "}
                {change.invalidated
                  .map((id) => data.cards.find((c) => c.id === id)?.title)
                  .join(", ")}
              </p>
            )}
            <button
              className={secondary}
              disabled={m.busy}
              onClick={() => m.amend(event.id, i)}
            >
              {change.action === "withdraw" ? m.w("reject") : m.w("apply")}
            </button>
          </div>
        );
      })}
    </>
  );
}

export function Timeline({ m, data }: { m: Workspace; data: Conversation }) {
  const events = data.timeline.filter(
    (e) =>
      e.eventType === "message.received" || e.eventType === "plan.proposed",
  );
  return (
    <div className="min-h-32 space-y-4 p-4 text-sm">
      {!events.length && (
        <p className="text-muted-foreground">{m.t("intro")}</p>
      )}
      {events.map((e) => {
        const assistant = e.eventType === "plan.proposed";
        return (
          <article
            id={"event-" + e.id}
            tabIndex={-1}
            key={e.id}
            className={
              "max-w-[95%] rounded-2xl p-3 [overflow-wrap:anywhere] " +
              (assistant
                ? "mr-auto rounded-tl-sm border border-border"
                : "ml-auto rounded-tr-sm bg-primary/10")
            }
          >
            <div className="mb-1 text-xs text-muted-foreground">
              {assistant ? m.t("title") : m.w("you")} ·{" "}
              {new Date(e.createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
              {assistant && e.parentEventId && (
                <button
                  className={jump + " ml-2"}
                  onClick={() => anchor("event-" + e.parentEventId)}
                >
                  {m.w("source")}
                </button>
              )}
            </div>
            <p className="whitespace-pre-wrap">{e.content}</p>
            {m.files
              .filter((f) => f.eventId === e.id)
              .map((file) => (
                <FilePreview key={file.id} file={file} m={m} />
              ))}
            {data.cards
              .filter((c) =>
                data.sources.some(
                  (s) => s.eventId === e.id && s.taskId === c.id,
                ),
              )
              .map((c) => (
                <button
                  key={c.id}
                  className={jump + " mr-2 mt-1 text-left"}
                  onClick={() => anchor("task-" + c.id)}
                >
                  ↗ {c.title}
                </button>
              ))}
            {assistant && <Diff event={e} data={data} m={m} />}
          </article>
        );
      })}
    </div>
  );
}
export function Composer({
  m,
  c,
}: {
  m: Workspace;
  c: ReturnType<typeof useComposer>;
}) {
  const { t } = m;
  return (
    <fieldset
      disabled={m.busy}
      className="min-w-0 space-y-2 border-t border-border p-3 text-sm"
    >
      {m.target && (
        <div className="flex items-center justify-between gap-2">
          <span>
            {m.w("correct")} · {m.target.title}
          </span>
          <button
            className={jump}
            disabled={c.recorder.busy}
            onClick={() => m.select(null)}
          >
            {t("close")}
          </button>
        </div>
      )}
      {c.files.map((file, i) => (
        <div key={i} className="flex gap-2">
          <span className="truncate">{file.name}</span>
          <button className={jump} onClick={() => c.remove(i)}>
            {t("remove")}
          </button>
        </div>
      ))}
      <textarea
        id="assistant-message"
        className={input + " resize-y"}
        rows={3}
        value={c.text}
        maxLength={ASSISTANT_TEXT_MAX}
        onChange={(e) => c.setText(e.target.value)}
        aria-label={t("placeholder")}
        placeholder={t("placeholder")}
      />
      {c.text.length > ASSISTANT_TEXT_MAX && (
        <p role="alert">
          {c.text.length} / {ASSISTANT_TEXT_MAX}
        </p>
      )}
      {c.warning && <p role="alert">{c.warning}</p>}
      {c.recorder.error && <p role="alert">{c.recorder.error}</p>}
      {c.recorder.failed && (
        <button className={jump} onClick={c.recorder.retry}>
          {t("retry")}
        </button>
      )}
      {c.recorder.busy && (
        <p role="status">
          {t(c.recording ? "recording" : "transcribing")}{" "}
          {c.recorder.elapsedSeconds}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className={secondary + " cursor-pointer focus-within:ring-2"}>
          <Paperclip className="size-4" />
          {t("attach")}
          <input
            type="file"
            className="sr-only"
            multiple
            accept={ASSISTANT_FILE_TYPES.join(",")}
            onChange={(e) => {
              c.add(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        <select
          className="max-w-40 rounded border bg-background p-2 text-sm"
          aria-label={t("speechLanguage")}
          value={c.spokenLanguage}
          disabled={c.recorder.busy || !!c.recorder.failed}
          onChange={(e) => c.setSpokenLanguage(e.target.value)}
        >
          <option value="">{t("speechAuto")}</option>
          {c.languages.map(({ code, label }) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <button
          className={secondary}
          aria-label={t(c.recording ? "stop" : "start")}
          disabled={!c.recording && (!c.canRecord || c.recorder.busy)}
          onClick={c.mic}
        >
          {c.recording ? (
            <Square className="size-4 text-red-500" />
          ) : (
            <Mic className="size-4" />
          )}
        </button>
        <button
          className={primary + " ml-auto"}
          onClick={c.send}
          disabled={c.disabled}
        >
          <Send className="size-4" />
          {t("send")}
        </button>
      </div>
    </fieldset>
  );
}
