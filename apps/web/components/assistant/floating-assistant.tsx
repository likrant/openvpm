"use client";
import { PatientVisitPicker } from "./patient-visit-picker";
import { ChatHistory } from "./chat-history";
import { MessageInput } from "./message-input";
import { actionScope } from "@/lib/assistant/chat-history";
import { ClinicalReview } from "./clinical-review";
import { ResumeVisit } from "./resume-visit";
import { MessageSquarePlus, Mic, Sparkles, X } from "lucide-react";
import { DocumentSourcePreview } from "./document-source";
import { DocumentReview } from "@/components/assistant/document-review";
import { RegistrationReview } from "@/components/assistant/registration-review";
import { useAssistantPanel } from "./use-assistant-panel";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import Link from "next/link";
export function FloatingAssistant() {
  const { data: session } = useSession();
  const path = usePathname();
  if (path === "/assistant" || path.startsWith("/assistant/")) return null;
  if (session?.user?.role !== "admin" && session?.user?.role !== "veterinarian") return null;
  return <AssistantPanel userId={session.user.id} practice={session.user.practiceId} />;
}

function AssistantPanel(props: Parameters<typeof useAssistantPanel>[0]) {
  const model = useAssistantPanel(props);
  const workspace = useTranslations("workspace");
  const {
    userId,
    practice,
    t,
    pathname,
    openAction,
    open,
    setOpen,
    text,
    proposal,
    registrationActive,
    setRegistrationActive,
    documentActive,
    setDocumentActive,
    reviewActive,
    messages,
    chatId,
    patientContextId,
    selectedPatient,
    visitId,
    setShowHistory,
    selectChat,
    canSwitch,
    newChat,
    identityReviewRequired,
    files,
    sourceDigests,
    documentSources,
    prepare,
    recorder,
    recording,
  } = model;
  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 print:hidden">
      <section
        hidden={!open}
        aria-label={t("title")}
        className={`${open ? "flex" : "hidden"} h-[min(650px,calc(100dvh-6rem))] w-[min(440px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl`}
      >
        <header className="flex items-center justify-between border-b border-border p-3">
          <strong>{t("title")}</strong>
          {!recording && !recorder.busy && !prepare.isPending && !reviewActive && (
            <Link className="text-sm text-primary underline" href="/assistant" onClick={() => setOpen(false)}>
              {workspace("title")}
            </Link>
          )}
          <button type="button" aria-label={t("close")} onClick={() => setOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </header>
        {open && !pathname.startsWith("/records/new-soap/") && (
          <ResumeVisit
            key={practice + userId}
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
        <PatientVisitPicker model={model} />
        <ChatHistory model={model} />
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
              scope={actionScope(userId, chatId, messages.length, patientContextId, visitId)}
              examReady={!!model.examId}
              items={proposal.clinical}
              patient={selectedPatient.data?.id === patientContextId ? patientContextId : null}
              busy={reviewActive || recorder.busy || prepare.isPending || !!text.trim() || files.length > 0}
              onOpen={openAction}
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
            }}
            inputBusy={
              documentActive || recorder.busy || prepare.isPending || !!text.trim() || files.length > 0
            }
          />
        </div>
        <MessageInput model={model} />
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
