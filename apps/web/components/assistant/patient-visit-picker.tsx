import type { useAssistantPanel } from "./use-assistant-panel";
import { assistantRoutes } from "@/lib/assistant/navigation";
import { OrdinalPicker } from "./ordinal-picker";
import Link from "next/link";

export function PatientVisitPicker({ model }: { model: ReturnType<typeof useAssistantPanel> }) {
  const {
    t,
    appointmentStatus,
    speciesLabel,
    locale,
    open,
    text,
    reviewActive,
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
    files,
    prepare,
    recorder,
    choosePatient,
    openVisit,
  } = model;

  return (
    <>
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
                href={assistantRoutes.schedule(patientContextId)}
                onClick={(event) => {
                  if (
                    (reviewActive || recorder.busy || prepare.isPending || text.trim() || files.length > 0) &&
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
              {!model.visitId &&
                !!model.proposal?.clinical?.length &&
                guide.active
                  .filter((v) => v.status === "in_exam")
                  .map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className="block rounded border p-2"
                      disabled={reviewActive || recorder.busy || prepare.isPending}
                      onClick={() => model.attachVisit(v.id)}
                    >
                      {t("attachExam")} · {new Date(v.startTime).toLocaleString(locale)} ·{" "}
                      {v.typeName || t("visitDefault")}
                    </button>
                  ))}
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
                  href={assistantRoutes.encounter(guide.previous.id)}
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
                  href={assistantRoutes.encounter(visit.id)}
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
    </>
  );
}
