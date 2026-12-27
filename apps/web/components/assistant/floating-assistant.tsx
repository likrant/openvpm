"use client";
import { startAction } from "@/lib/assistant/action-progress";
import { ClinicalReview } from "./clinical-review";
import { ResumeVisit } from "./resume-visit";
import { OrdinalPicker } from "./ordinal-picker";
import { actionTarget, recordCommand } from "@/lib/assistant/clinical-actions";
import { dispatchVoiceCommand, hasUnsavedVoiceForm } from "@/lib/assistant/voice-handoff";
import { useSession } from "next-auth/react";
import { Camera, FilePlus2, MessageSquarePlus, Mic, Send, Sparkles, Square, X } from "lucide-react";
import Link from "next/link";
import { DocumentSourcePreview } from "./document-source";
import { DocumentReview } from "@/components/assistant/document-review";
import { RegistrationReview } from "@/components/assistant/registration-review";
import { ASSISTANT_TEXT_MAX, ASSISTANT_FILE_TYPES } from "@/lib/assistant/proposal";
import { useAssistantPanel } from "./use-assistant-panel";
export function FloatingAssistant() {
  const { data: session } = useSession();
  if (session?.user?.role !== "admin" && session?.user?.role !== "veterinarian") return null;
  return <AssistantPanel userId={session.user.id} practice={session.user.practiceId} />;
}

function AssistantPanel(props: Parameters<typeof useAssistantPanel>[0]) {
  const {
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
    selectedPatient,
    showVisits,
    setShowVisits,
    patientVisits,
    guide,
    visitSearchOpen,
    setVisitSearchOpen,
    visitSearchText,
    setVisitSearchText,
    visitSearch,
    runSearch,
    showHistory,
    setShowHistory,
    chatList,
    chat,
    deleteChat,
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
    availability,
    prepare,
    recorder,
    recording,
    choosePatient,
    addFiles,
    send,
    removeChat,
    openVisit,
  } = useAssistantPanel(props);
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
                onClick={runSearch}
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
                    onClick={(event) => openVisit(event, visit.id)}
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
                  onClick={() => void removeChat(item.id)}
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
