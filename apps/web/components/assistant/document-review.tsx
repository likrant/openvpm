"use client";
import { differentPatient } from "@/lib/assistant/visit-review";
import Link from "next/link";
import { DocumentSourcePreview } from "./document-source";
import { documentChartText } from "@/lib/assistant/document-import";
import { ASSISTANT_FILE_TYPES } from "@/lib/assistant/proposal";
import { useDocumentReview, type EditablePlan } from "./use-document-review";
export function DocumentReview(props: Parameters<typeof useDocumentReview>[0]) {
  const {
    digests,
    proposal,
    inputBusy,
    t,
    locale,
    draftId,
    remember,
    plan,
    setPlan,
    sourceIndex,
    source,
    page,
    setPage,
    visits,
    row,
    setRow,
    spoken,
    setSpoken,
    recorder,
    replacement,
    query,
    setQuery,
    warnings,
    patientLabel,
    setPatientLabel,
    error,
    setError,
    draft,
    search,
    runSearch,
    chooseDocument,
    review,
    finish,
    discardReview,
    pending,
    done,
    busy,
    selectOriginal,
  } = useDocumentReview(props);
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
                onChange={(event) => void selectOriginal(event.target.files?.[0])}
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
                onClick={runSearch}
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
