"use client";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { Plus, MessagesSquare, ListChecks, History } from "lucide-react";
import {
  useMobileChat,
  useComposer,
  useThreads,
  useWorkspace,
} from "@/components/assistant/workspace/use-workspace";
import { Composer, Timeline } from "@/components/assistant/workspace/timeline";
import { TaskCard } from "@/components/assistant/workspace/task-card";
import { input, primary } from "@/components/assistant/workspace/styles";

export default function Page() {
  const { data } = useSession();
  const { thread } = useParams<{ thread?: string[] }>();
  if (data?.user.role !== "admin" && data?.user.role !== "veterinarian")
    return null;
  return (
    <WorkspacePage
      key={data.user.practiceId + data.user.id}
      threadId={thread?.[0] ?? ""}
    />
  );
}
function WorkspacePage({ threadId }: { threadId: string }) {
  const { list, start, navigate, create } = useThreads();
  const t = useTranslations("floatingAssistant"),
    w = useTranslations("workspace");
  return (
    <div className="mx-auto max-w-screen-2xl lg:space-y-4 lg:pb-6 max-lg:flex max-lg:h-full max-lg:flex-col">
      <header className="flex items-center gap-3 lg:flex-wrap max-lg:pb-2">
        <h1 className="hidden lg:block mr-auto text-2xl font-semibold tracking-tight">
          {w("title")}
        </h1>
        <label className="flex items-center min-w-0 max-w-full max-lg:flex-1">
          <History className="size-4 shrink-0 text-muted-foreground lg:hidden" />
          <span className="sr-only">{t("chatHistory")}</span>
          <select
            aria-label={t("chatHistory")}
            className={
              input +
              " max-lg:border-none max-lg:bg-transparent max-lg:text-sm max-lg:font-medium"
            }
            value={threadId}
            onChange={(e) => navigate(e.target.value)}
          >
            <option disabled value="">
              {t("chatHistory")}
            </option>
            {list.data?.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title ?? new Date(row.lastActivityAt).toLocaleString()}
              </option>
            ))}
          </select>
        </label>
        <button
          className={primary + " max-lg:rounded-full"}
          onClick={start}
          disabled={create.isPending}
        >
          <Plus className="size-4" />
          {t("chatNew")}
        </button>
      </header>
      {(list.error || create.error) && <p role="alert">{t("chatLoadError")}</p>}
      {threadId ? (
        <Conversation key={threadId} threadId={threadId} />
      ) : (
        <div className="flex min-h-80 flex-col items-center justify-center gap-4 rounded-xl border border-border bg-card p-6 text-center">
          <MessagesSquare className="size-10 text-primary" />
          <p className="max-w-md">{t("intro")}</p>
          <p className="max-w-md text-sm text-muted-foreground">
            {t("previewOnly")}
          </p>
          <button
            className={primary}
            onClick={start}
            disabled={create.isPending}
          >
            {t("chatNew")}
          </button>
        </div>
      )}
    </div>
  );
}
function Conversation({ threadId }: { threadId: string }) {
  const mobile = useMobileChat();
  const m = useWorkspace(threadId),
    c = useComposer(m);
  const {
    t,
    w,
    query: { data, error },
  } = m;
  if (error) return <p role="alert">{t("chatLoadError")}</p>;
  if (!data || mobile === null) return <p role="status">{t("thinking")}</p>;
  return (
    <>
      <div className="empty:hidden text-sm lg:sticky lg:top-0 lg:z-10 lg:bg-surface">
        {m.busy && <span role="status">{t("thinking")}</span>}
        {m.error && (
          <p className="text-destructive" role="alert">
            {m.error}
          </p>
        )}
      </div>
      <div className="min-h-0 flex-1 lg:grid lg:items-start lg:gap-4 lg:grid-cols-2">
        <section
          id="conversation"
          tabIndex={-1}
          className="flex min-w-0 flex-col max-lg:h-full lg:rounded-xl lg:border lg:border-border lg:bg-card lg:max-h-[72dvh]"
        >
          <h2 className="hidden lg:flex items-center gap-2 border-b border-border p-4 font-semibold">
            <MessagesSquare className="size-5 text-primary" />
            {w("conversation")}
          </h2>
          <div className="relative min-w-0 overflow-y-auto max-lg:flex-1 max-lg:overscroll-contain">
            <Timeline
              m={m}
              data={data}
              mobile={mobile}
              locked={m.busy || c.recorder.busy}
            />
          </div>
          <Composer m={m} c={c} />
        </section>
        {!mobile && (
          <section
            id="tasks"
            tabIndex={-1}
            className="min-w-0 scroll-mt-14 space-y-3 lg:max-h-[72dvh] lg:overflow-y-auto lg:px-1"
          >
            <h2 className="flex items-center gap-2 p-2 font-semibold">
              <ListChecks className="size-5 text-primary" />
              {w("tasks")} · {data.cards.length}
            </h2>
            {!data.cards.length && (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {w("empty")}
              </p>
            )}
            {data.cards.map((card, index) => (
              <TaskCard
                key={card.id + card.revision}
                card={card}
                index={index}
                data={data}
                m={m}
                locked={m.busy || c.recorder.busy}
              />
            ))}
          </section>
        )}
      </div>
    </>
  );
}
