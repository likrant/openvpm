import { useTranslations } from "next-intl";
import { Fragment } from "react";
import { editableCards } from "@/lib/assistant/plan";
import { VisitPanel } from "./visit-panel";
import { TaskCard } from "./task-card";
import { Sparkles, Paperclip, Mic, Square, Send, FileText } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ASSISTANT_FILE_TYPES } from "@/lib/assistant/proposal";
import {
  anchor,
  correctionOrder,
  changeSet,
  inlineTasks,
  fields,
  type Attachment,
  type Conversation,
} from "./model";
import { useLatestMessage, useComposer, type Workspace } from "./use-workspace";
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
      className="my-2 rounded-lg border border-border bg-background p-2 text-foreground"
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
  const batch = correctionOrder(changes, data.cards);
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
      {batch.length > 1 && batch.length === changes.length && (
        <button
          className={primary + " mt-3"}
          disabled={m.busy}
          onClick={() => m.amend(event.id, batch)}
        >
          {m.w("apply")} · {batch.length}
        </button>
      )}
    </>
  );
}

export function Timeline({
  m,
  data,
  mobile,
  locked,
}: {
  m: Workspace;
  data: Conversation;
  mobile: boolean;
  locked: boolean;
}) {
  const events = data.timeline.filter(
    (e) =>
      e.eventType === "message.received" || e.eventType === "plan.proposed",
  );
  const list = useLatestMessage(mobile, events.at(-1)?.id);
  const inline = mobile ? inlineTasks(events, data.cards) : undefined;
  return (
    <div
      ref={list}
      className="min-h-32 space-y-3 py-3 lg:space-y-4 lg:p-4 text-sm"
    >
      {!events.length && (
        <div className="text-muted-foreground max-lg:mx-auto max-lg:mt-[15dvh] max-lg:max-w-64 max-lg:text-center">
          <Sparkles className="mx-auto mb-4 size-14 rounded-2xl bg-primary/10 p-3 text-primary lg:hidden" />
          <strong className="mb-2 block text-lg text-foreground lg:hidden">
            {m.t("title")}
          </strong>
          {m.t("intro")}
        </div>
      )}
      {events.map((e) => {
        const assistant = e.eventType === "plan.proposed";
        const edits = assistant
          ? changeSet.safeParse(e.payload).data?.changes.filter((c) => c.target)
              .length
          : 0;
        const actions = assistant
          ? data.cards.filter(
              (card) =>
                card.originEventId === e.parentEventId &&
                !card.kind.endsWith(".find"),
            )
          : [];
        const drafts = editableCards(actions).map(
          ({ position }) => actions[position - 1]!,
        );
        const visitPlan =
          actions.length > 0 &&
          events.some(
            (source) =>
              source.id === e.parentEventId && source.inputType === "visit",
          );
        const patientId =
          visitPlan && actions.find((a) => a.patientId)?.patientId;
        const longMessage = !assistant && (e.content?.length ?? 0) > 400;
        return (
          <Fragment key={e.id}>
            <article
              id={"event-" + e.id}
              tabIndex={-1}
              className={
                "max-w-[95%] rounded-2xl p-3 [overflow-wrap:anywhere] " +
                (assistant
                  ? "mr-auto rounded-tl-sm border border-border bg-card"
                  : "ml-auto rounded-tr-sm lg:bg-primary/10 max-lg:bg-primary max-lg:text-primary-foreground")
              }
            >
              <div
                className={
                  "mb-1 text-xs " +
                  (assistant ? "text-muted-foreground" : "opacity-80")
                }
              >
                {assistant ? m.t("title") : m.w("you")} ·{" "}
                {new Date(e.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                {!mobile && assistant && e.parentEventId && (
                  <button
                    className={jump + " ml-2"}
                    onClick={() => anchor("event-" + e.parentEventId)}
                  >
                    {m.w("source")}
                  </button>
                )}
              </div>
              {patientId ? (
                <VisitHeading
                  m={m}
                  patientId={patientId}
                  appointmentId={
                    actions.find(
                      (a) => a.patientId === patientId && a.appointmentId,
                    )?.appointmentId
                  }
                  done={actions.filter((a) => a.status === "completed").length}
                  count={actions.length}
                />
              ) : actions.length || edits ? (
                <p>
                  {m.t("taskOverview", {
                    count: actions.length + (edits ?? 0),
                  })}
                </p>
              ) : longMessage ? (
                <details>
                  <summary className="cursor-pointer">
                    {e.content?.slice(0, 100)}…
                  </summary>
                  <p className="whitespace-pre-wrap">{e.content}</p>
                </details>
              ) : (
                <p className="whitespace-pre-wrap">{e.content}</p>
              )}
              {drafts.length > 1 && (
                <button
                  type="button"
                  className={jump}
                  disabled={m.busy}
                  onClick={() =>
                    m.select({
                      group: drafts,
                      title: m.t("taskOverview", { count: drafts.length }),
                    })
                  }
                >
                  {m.w("correct")} · {drafts.length}
                </button>
              )}
              {m.files
                .filter((f) => f.eventId === e.id)
                .map((file) => (
                  <FilePreview key={file.id} file={file} m={m} />
                ))}
              {!mobile &&
                data.cards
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
            {inline?.get(e.id)?.map((index) => {
              const card = data.cards[index]!;
              return (
                <TaskCard
                  key={card.id + card.revision}
                  card={card}
                  index={index}
                  data={data}
                  m={m}
                  locked={locked}
                  mobile
                  compact={visitPlan}
                />
              );
            })}
          </Fragment>
        );
      })}
    </div>
  );
}
function VisitHeading({
  appointmentId,
  patientId,
  done,
  count,
  m,
}: {
  appointmentId?: string | null;
  patientId: string;
  done: number;
  count: number;
  m: Workspace;
}) {
  const { data } = trpc.patients.getById.useQuery({ id: patientId });
  return (
    <div className="space-y-1">
      {data && (
        <strong>
          {data.name} · {data.clientFirstName} {data.clientLastName}
        </strong>
      )}
      <p>{m.t("visitProgress", { done, count })}</p>
      <progress
        className="block h-1 w-full accent-primary"
        value={done}
        max={count}
      />
      {appointmentId && (
        <VisitPanel
          treatmentPlans={m.query.data?.treatmentPlansEnabled}
          appointmentId={appointmentId}
          patientId={patientId}
        />
      )}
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
  const schedule = useTranslations("schedule");
  return (
    <fieldset
      disabled={m.busy}
      className="relative min-w-0 shrink-0 space-y-2 border-border text-sm lg:border-t lg:p-3 max-lg:rounded-2xl max-lg:border max-lg:bg-card max-lg:p-2 max-lg:shadow-sm max-lg:max-h-[44dvh] max-lg:overflow-y-auto"
    >
      {c.patientId && (
        <VisitPanel
          key={c.patientId}
          treatmentPlans={m.query.data?.treatmentPlansEnabled}
          patientId={c.patientId}
          question={
            !c.recording &&
            !m.target &&
            !c.files.length &&
            c.text.trim() &&
            c.text.length <= 2000
              ? { threadId: m.threadId, text: c.text }
              : undefined
          }
        />
      )}
      {c.pendingVisit && (
        <div role="status" className="rounded-lg bg-primary/10 p-2">
          {c.visitReady ? (
            <div className="space-y-1">
              <strong>{c.visitName}</strong>
              {c.loadingVisits ? (
                <p>{schedule("loadingSchedule")}</p>
              ) : (
                <>
                  {!!c.options.length && (
                    <select
                      aria-label={schedule("appointment")}
                      className={input}
                      value={c.current?.id ?? ""}
                      onChange={(e) => c.pick(e.target.value)}
                    >
                      <option value="">{t("regNotChosen")}</option>
                      {c.options.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.startTime.toLocaleString()} · {v.doctorName} ·{" "}
                          {schedule(`status.${v.status}`)}
                        </option>
                      ))}
                    </select>
                  )}
                  {c.current && (
                    <button
                      className={primary}
                      onClick={c.processVisit}
                      disabled={
                        c.recorder.busy ||
                        !c.visitName ||
                        !!c.text.trim() ||
                        !!c.files.length
                      }
                    >
                      {t(
                        c.current.status === "in_exam"
                          ? "visitPlan"
                          : c.current.status === "checked_in"
                            ? "examBegin"
                            : "examArrival",
                      )}
                    </button>
                  )}
                  {!c.current && <p>{t("chooseExam")}</p>}
                  <div className="flex justify-between">
                    <a
                      className={jump}
                      target="_blank"
                      rel="noopener noreferrer"
                      href={"/schedule?assistantPatientId=" + c.patientId}
                    >
                      {schedule("newAppointment")}
                    </a>
                    <button className={jump} onClick={c.refreshVisits}>
                      {m.w("check")}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            t(c.visitPrompt)
          )}
        </div>
      )}
      {c.canStage && (
        <button className={jump} onClick={c.stageVisit}>
          {t("visitStage")}
        </button>
      )}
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
        className={
          input +
          " resize-y max-lg:h-16 max-lg:resize-none max-lg:border-none max-lg:bg-transparent"
        }
        rows={3}
        value={c.text}
        maxLength={c.limit}
        onChange={(e) => c.setText(e.target.value)}
        aria-label={t("placeholder")}
        placeholder={t("placeholder")}
      />
      {c.text.length > c.limit && (
        <p role="alert">
          {c.text.length} / {c.limit}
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
        <label
          className={
            secondary +
            " max-lg:rounded-full max-lg:border-none cursor-pointer focus-within:ring-2"
          }
        >
          <Paperclip className="size-4" />
          <span className="max-lg:sr-only">{t("attach")}</span>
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
          className="min-w-0 max-w-40 rounded border bg-background p-2 text-sm max-lg:flex-1 max-lg:border-none max-lg:text-xs"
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
          className={
            secondary +
            " max-lg:rounded-full max-lg:border-none max-lg:bg-primary/10 max-lg:text-primary"
          }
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
          className={primary + " ml-auto max-lg:rounded-full"}
          onClick={c.send}
          disabled={c.disabled}
        >
          <Send className="size-4" />
          <span className="max-lg:sr-only">{t("send")}</span>
        </button>
      </div>
    </fieldset>
  );
}
