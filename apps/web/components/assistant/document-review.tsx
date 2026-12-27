"use client";

import { useReviewDraft } from "./use-review-draft";
import { skipToken } from "@tanstack/react-query";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { scribeDocumentLanguage } from "@/lib/scribe/language";
import { differentPatient } from "@/lib/assistant/visit-review";
import { replacementValue } from "@/lib/assistant/document-import";
import { useCallback, useRef, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { notifyAssistantPatientSelected } from "@/lib/assistant/voice-handoff";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes-guard";
import { fileBase64, fileFingerprint, DocumentSourcePreview } from "./document-source";
import {
  documentChartText,
  documentImportPlanSchema,
  type DocumentImportPlan,
} from "@/lib/assistant/document-import";
import {
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILE_TYPES,
  documentDestination,
  type AssistantProposal,
} from "@/lib/assistant/proposal";
import { documentReviewNeedsAttention } from "@/lib/assistant/document-session";

type EditablePlan = Omit<DocumentImportPlan, "destination"> & {
  destination: DocumentImportPlan["destination"] | "";
};

export function DocumentReview({
  digests,
  sources,
  proposal,
  userId,
  onDraftActive,
  inputBusy,
}: {
  digests: string[];
  sources: File[];
  proposal: AssistantProposal | null;
  userId: string;
  onDraftActive: (value: boolean) => void;
  inputBusy: boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const locale = useLocale();
  const active = trpc.assistantDocuments.active.useQuery(undefined, {
    retry: false,
  });
  const { draftId, remember } = useReviewDraft(`assistant-document-draft:${userId}`, active.data?.id);
  const [plan, setPlan] = useState<EditablePlan | null>(null);
  const [sourceIndex, setSourceIndex] = useState<number | null>(null);
  const [source, setSource] = useState<File | null>(null);
  const [page, setPage] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const reserve = trpc.assistantDocuments.reserve.useMutation();
  const visits = trpc.appointments.listByPatient.useQuery(
    plan?.patientId ? { patientId: plan.patientId, limit: 20 } : skipToken,
    { enabled: !draftId, retry: false },
  );
  const [row, setRow] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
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
    onText: useCallback((part: string) => setSpoken((previous) => (previous + " " + part).trim()), []),
  });
  const replacement = replacementValue(spoken);
  const [query, setQuery] = useState("");
  const warnings = useTranslations("scribeVisitScribePanel");
  const [patientLabel, setPatientLabel] = useState("");
  const [error, setError] = useState("");

  const draft = trpc.assistantDocuments.get.useQuery(draftId ? { id: draftId } : skipToken, { retry: false });
  const search = trpc.assistantRegistration.search.useMutation();
  const stage = trpc.assistantDocuments.preview.useMutation();
  const confirm = trpc.assistantDocuments.confirm.useMutation();
  const discard = trpc.assistantDocuments.discard.useMutation();
  const utils = trpc.useUtils();

  const editablePending = Boolean(plan) && !draftId;
  useEffect(() => {
    onDraftActive(documentReviewNeedsAttention(Boolean(plan), draftId, draft.data?.status));
  }, [plan, draftId, draft.data?.status, onDraftActive]);
  useUnsavedChangesGuard(editablePending, t("docLeave"));

  function chooseDocument(doc: AssistantProposal["documents"][number]) {
    if (plan && !window.confirm(t("docDiscardConfirm"))) return;
    setSourceIndex(doc.fileNumber - 1);
    setSource(sources[doc.fileNumber - 1] ?? null);
    setPage(doc.findings[0]?.page ?? null);
    const destination = documentDestination(doc.type);
    setPlan({
      patientId: "",
      language: (["uk", "ro", "it", "es-419"].includes(locale)
        ? locale
        : "en") as DocumentImportPlan["language"],
      destination: destination === "unclassified" ? "" : destination,
      title: doc.title,
      sourceDate: doc.sourceDate ?? "",
      findings: doc.findings.map((f) => ({
        label: f.label,
        value: f.value,
        unit: f.unit ?? "",
        reference: f.reference ?? "",
        page: f.page,
      })),
      uncertainty: doc.uncertainty.join("\n"),
    });
    setPatientLabel("");
    setQuery(doc.patientName ?? "");
    setError("");
  }
  async function review() {
    if (!source || !plan || sending) {
      setError(t("selectOriginal"));
      return;
    }
    setSending(true);
    try {
      const digest = await fileFingerprint(source);
      if (digest !== (plan.original?.sha256 ?? (sourceIndex === null ? undefined : digests[sourceIndex]))) {
        setError(t("selectOriginal"));
        setSource(null);
        return;
      }
      setError("");
      const parsed = documentImportPlanSchema.safeParse({
        ...plan,
        original: { sha256: digest, mimeType: source.type, size: source.size },
      });
      if (!parsed.success) {
        setError(t("docInvalid"));
        return;
      }
      const result = await stage.mutateAsync(parsed.data);
      remember(result.id);
      await utils.assistantDocuments.active.invalidate();
    } catch {
      setError(t("docFailed"));
    } finally {
      setSending(false);
    }
  }
  async function finish() {
    if (!draftId || !pending || sending) return;
    setSending(true);
    setError("");
    try {
      let bytes: string | undefined;
      if (pending.plan.original) {
        if (
          !source ||
          source.size !== pending.plan.original.size ||
          (await fileFingerprint(source)) !== pending.plan.original.sha256
        ) {
          setError(t("selectOriginal"));
          return;
        }
        let status = await reserve.mutateAsync({
          id: draftId,
          acknowledgeRepeat: false,
        });
        if (status === "repeat" && window.confirm(t("repeatReport"))) {
          status = await reserve.mutateAsync({
            id: draftId,
            acknowledgeRepeat: true,
          });
        }
        if (status === "repeat") return;
        if (status === "duplicate") {
          setError(t("duplicateReport"));
          return;
        }
        if (status === "reserved") bytes = await fileBase64(source);
      }
      const result = await confirm.mutateAsync({ id: draftId, bytes });
      notifyAssistantPatientSelected(result.patientId);
      await draft.refetch();
      await Promise.all([
        utils.assistantDocuments.active.invalidate(),
        utils.assistantDocuments.reports.invalidate(),
      ]);
    } catch {
      setError(t("docFailed"));
      await draft.refetch();
    } finally {
      setSending(false);
    }
  }
  async function discardReview(keepChanges: boolean) {
    if (!draftId || !pending) return;
    if (!keepChanges && !window.confirm(t("docDiscardConfirm"))) return;
    setError("");
    try {
      const result = await discard.mutateAsync({ id: draftId });
      if (result.status === "completed") {
        await draft.refetch();
        return;
      }
      const { patient } = pending;
      setPlan(keepChanges ? pending.plan : null);
      setPatientLabel(keepChanges ? [patient.name, "·", patient.firstName, patient.lastName].join(" ") : "");
      await utils.assistantDocuments.active.invalidate();
      remember(null);
    } catch {
      setError(t("docFailed"));
    }
  }
  const pending = draft.data?.status === "pending" ? draft.data : null;
  const done = draft.data?.status === "completed" ? draft.data : null;
  const busy = row !== null || sending || stage.isPending || confirm.isPending || discard.isPending;
  if (!proposal?.documents.length && !draftId && !plan) return null;
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={t("docImportTitle")}>
      <h3 className="font-semibold">{t("docImportTitle")}</h3>
      {(pending?.plan.original || (plan && !draftId)) && (
        <>
          {source && <DocumentSourcePreview files={[source]} page={page} />}
          {!source && (
            <label>
              {t("selectOriginal")}
              <input
                type="file"
                accept={ASSISTANT_FILE_TYPES.join(",")}
                onChange={async (event) => {
                  const picked = event.target.files?.[0];
                  const expected =
                    pending?.plan.original?.sha256 ??
                    plan?.original?.sha256 ??
                    (sourceIndex === null ? undefined : digests[sourceIndex]);
                  if (
                    !picked ||
                    picked.size > ASSISTANT_FILE_MAX ||
                    !expected ||
                    (await fileFingerprint(picked)) !== expected
                  ) {
                    setError(t("selectOriginal"));
                    return;
                  }
                  setSource(picked);
                  setError("");
                }}
              />
            </label>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {draftId && draft.isLoading && <p>{t("regLoading")}</p>}
      {draftId && (draft.error || draft.data?.status === "expired") && (
        <button type="button" className="underline" onClick={() => remember(null)}>
          {t("regClear")}
        </button>
      )}
      {done && (
        <div>
          <p>{t("docSaved")}</p>
          <Link className="underline" href={`/patients/${done.result.patientId}`}>
            {t("regOpenPatient")}
          </Link>
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => {
              remember(null);
              setPlan(null);
            }}
          >
            {t("docNext")}
          </button>
        </div>
      )}
      {pending && (
        <div className="space-y-2">
          <p className="font-semibold">{t("regReview")}</p>
          <p>
            {t("regPatient")}: {pending.patient.name} · {pending.patient.firstName} {pending.patient.lastName}{" "}
            · {pending.patient.species} {pending.patient.breed} {pending.patient.dob} ·{" "}
            {pending.patient.status}
          </p>
          <p>
            {t("destination")}:{" "}
            {pending.plan.destination === "lab_results" ? t("labResults") : t("medicalRecord")}
          </p>
          <p>{t("docCurrentDate")}</p>
          <p>{pending.plan.original ? t("attachOriginal") : t("docOriginalNotSaved")}</p>
          {pending.plan.appointmentId && (
            <a
              className="underline"
              target="_blank"
              rel="noopener noreferrer"
              href={"/encounters/" + pending.plan.appointmentId}
            >
              {t("visitDefault")}
            </a>
          )}
          <pre className="whitespace-pre-wrap break-words">{documentChartText(pending.plan)}</pre>
          <p className="font-medium">{t("docNoteAction")}</p>
          {pending.plan.destination === "lab_results" && (
            <>
              <p className="font-medium">{t("docLabActions")}</p>
              <ul className="list-inside list-disc">
                {pending.plan.findings
                  .filter((f) => f.value)
                  .map((f, index) => (
                    <li key={index}>
                      {pending.plan.title}: {f.label} — {f.value} {f.unit}
                    </li>
                  ))}
              </ul>
              <p>{t("docLabNote")}</p>
            </>
          )}
          {pending.changed && (
            <p role="alert" className="text-destructive">
              {t("regChanged")}
            </p>
          )}
          <button
            type="button"
            className="rounded bg-primary px-3 py-2 text-primary-foreground"
            disabled={busy || inputBusy || pending.changed}
            onClick={() => void finish()}
          >
            {t("regConfirm")}
          </button>
          <button
            type="button"
            className="ml-2 underline"
            disabled={busy}
            onClick={() => void discardReview(true)}
          >
            {t("regEdit")}
          </button>
          <button
            type="button"
            className="ml-2 underline"
            disabled={busy}
            onClick={() => void discardReview(false)}
          >
            {t("docDiscard")}
          </button>
        </div>
      )}
      {!draftId && (
        <div className="space-y-2">
          <p>{t("docPickOne")}</p>
          {proposal?.documents.map((doc, i) => (
            <button
              key={i}
              type="button"
              className="block w-full rounded border p-2 text-left"
              disabled={
                busy ||
                !digests[doc.fileNumber - 1] ||
                proposal.documents.filter((d) => d.fileNumber === doc.fileNumber).length !== 1
              }
              onClick={() => chooseDocument(doc)}
            >
              {t("documentNumber")} {doc.fileNumber}: {doc.title}
              {doc.patientName ? ` · ${doc.patientName}` : ""}
            </button>
          ))}
          {plan && (
            <div className="space-y-2">
              <p>{t("docVerifyOriginal")}</p>
              <label className="block">
                {t("uncertain")}
                <textarea
                  className="block w-full rounded border bg-background p-1"
                  value={plan.uncertainty}
                  onChange={(e) => setPlan({ ...plan, uncertainty: e.target.value })}
                />
              </label>
              <label className="block">
                {t("regSearch")}
                <input
                  className="w-full rounded border bg-background p-1"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPatientLabel("");
                    setPlan({
                      ...plan,
                      patientId: "",
                      appointmentId: undefined,
                    });
                  }}
                />
              </label>
              <button
                type="button"
                className="underline"
                disabled={query.trim().length < 2 || search.isPending}
                onClick={() => search.mutate({ query: query.trim() })}
              >
                {t("regSearch")}
              </button>
              {search.variables?.query === query.trim() &&
                search.data?.patientMatches.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="block w-full rounded border p-1 text-left"
                    onClick={() => {
                      const reported = proposal?.documents.find(
                        (doc) => doc.fileNumber - 1 === sourceIndex,
                      )?.patientName;
                      if (
                        differentPatient(reported, p.name) &&
                        !window.confirm(warnings("identityMismatch") + "\n" + reported + " ↔ " + p.name)
                      )
                        return;
                      setPlan({
                        ...plan,
                        patientId: p.id,
                        appointmentId: undefined,
                      });
                      setPatientLabel(`${p.name} · ${p.firstName} ${p.lastName}`);
                    }}
                  >
                    {p.name} · {p.firstName} {p.lastName} · {p.species} {p.breed} {p.dob}
                  </button>
                ))}
              <p>
                {t("regPatient")}: {patientLabel || t("regNotChosen")}
              </p>
              {plan.patientId && (
                <label className="block">
                  {t("visitDefault")}
                  <select
                    className="w-full rounded border bg-background p-1"
                    value={plan.appointmentId ?? ""}
                    onChange={(e) =>
                      setPlan({
                        ...plan,
                        appointmentId: e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">—</option>
                    {visits.data
                      ?.filter((v) => v.status === "in_exam")
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {new Date(v.startTime).toLocaleString(locale)} · {v.doctorName}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label className="block">
                {t("destination")}
                <select
                  className="w-full rounded border bg-background p-1"
                  value={plan.destination}
                  onChange={(e) =>
                    setPlan({
                      ...plan,
                      destination: e.target.value as EditablePlan["destination"],
                    })
                  }
                >
                  <option value="">{t("regNotChosen")}</option>
                  <option value="lab_results">{t("labResults")}</option>
                  <option value="medical_record">{t("medicalRecord")}</option>
                </select>
              </label>
              <label className="block">
                {t("docTitle")}
                <input
                  className="w-full rounded border bg-background p-1"
                  value={plan.title}
                  onChange={(e) => setPlan({ ...plan, title: e.target.value })}
                />
              </label>
              <label className="block">
                {t("documentSourceDate")}
                <input
                  className="w-full rounded border bg-background p-1"
                  value={plan.sourceDate}
                  onChange={(e) => setPlan({ ...plan, sourceDate: e.target.value })}
                />
              </label>
              {plan.findings.map((f, index) => (
                <fieldset
                  onFocus={() => setPage(f.page)}
                  key={index}
                  className="space-y-1 rounded border p-2"
                >
                  <legend>
                    {index + 1}
                    {f.page ? ` · ${t("docPage")} ${f.page}` : ""}
                  </legend>
                  {row === null ? (
                    <button
                      type="button"
                      className="underline"
                      disabled={busy || inputBusy}
                      onClick={() => {
                        if (!window.confirm(t("consent"))) return;
                        setRow(index);
                        setSpoken("");
                        void recorder.start();
                      }}
                    >
                      {t("dictateValue")}
                    </button>
                  ) : (
                    row === index && (
                      <div>
                        {recorder.busy && (
                          <button type="button" onClick={recorder.stop}>
                            {t("stop")}
                          </button>
                        )}
                        {recorder.failed && (
                          <button type="button" onClick={recorder.retry}>
                            {t("retry")}
                          </button>
                        )}
                        <p>{recorder.error || spoken}</p>
                        {replacement && (
                          <button
                            type="button"
                            disabled={recorder.busy || !!recorder.failed}
                            onClick={() => {
                              setPlan({
                                ...plan,
                                findings: plan.findings.map((item, i) =>
                                  i === index ? { ...item, value: replacement } : item,
                                ),
                              });
                              setRow(null);
                              setSpoken("");
                            }}
                          >
                            {t("applyValue")} · {replacement}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            recorder.reset();
                            setRow(null);
                            setSpoken("");
                          }}
                        >
                          {t("docDiscard")}
                        </button>
                      </div>
                    )
                  )}
                  {(["label", "value", "unit", "reference"] as const).map((field) => (
                    <label key={field} className="block">
                      {t(
                        field === "label"
                          ? "docLabel"
                          : field === "value"
                            ? "docValue"
                            : field === "unit"
                              ? "docUnit"
                              : "docReference",
                      )}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={f[field]}
                        onChange={(e) =>
                          setPlan({
                            ...plan,
                            findings: plan.findings.map((item, i) =>
                              i === index ? { ...item, [field]: e.target.value } : item,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    className="underline"
                    disabled={busy}
                    onClick={() =>
                      setPlan({
                        ...plan,
                        findings: plan.findings.filter((_, i) => i !== index),
                      })
                    }
                  >
                    {t("remove")}
                  </button>
                </fieldset>
              ))}
              <button
                type="button"
                className="underline"
                disabled={busy}
                onClick={() =>
                  setPlan({
                    ...plan,
                    findings: [
                      ...plan.findings,
                      {
                        label: "",
                        value: "",
                        unit: "",
                        reference: "",
                        page: null,
                      },
                    ],
                  })
                }
              >
                {t("docAddFinding")}
              </button>
              <button
                type="button"
                className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
                disabled={busy || inputBusy || !plan.patientId}
                onClick={() => void review()}
              >
                {t("regPreview")}
              </button>
              <button
                type="button"
                className="ml-2 underline"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("docDiscardConfirm"))) {
                    setPlan(null);
                    setPatientLabel("");
                    setQuery("");
                    setError("");
                  }
                }}
              >
                {t("docDiscard")}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
