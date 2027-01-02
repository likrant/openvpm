import { useTranslations } from "next-intl";
import { documentChartText } from "@/lib/assistant/document-import";
import { isImport } from "@/lib/assistant/import-command";
import type { Workspace } from "./use-workspace";
import type { useReview } from "./use-review";
import { input, secondary } from "./styles";
type Props = { m: Workspace; r: ReturnType<typeof useReview> };
export function ImportFields({ m: { t }, r }: Props) {
  const d = r.document;
  const schedule = useTranslations("schedule");
  return (
    <div className="space-y-2">
      <p>{t("docVerifyOriginal")}</p>
      <label className="block">
        {schedule("appointment")}
        <select
          className={input}
          disabled={d.fixedVisit}
          value={d.visit}
          onChange={(e) => d.setVisit(e.target.value)}
        >
          <option value="">{t("regNotChosen")}</option>
          {d.options?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.startTime.toLocaleString()} · {v.doctorName}
            </option>
          ))}
        </select>
      </label>
      {d.lab && (
        <fieldset className="space-y-1 rounded-lg border p-2">
          <legend>{t("labOrigin")}</legend>
          <label className="block">
            <input
              type="radio"
              checked={!d.clinic}
              onChange={() => d.chooseClinic(false)}
            />{" "}
            {t("labExternal")}
          </label>
          <label className="block">
            <input
              type="radio"
              disabled={!d.visit}
              checked={d.clinic}
              onChange={() => d.chooseClinic(true)}
            />{" "}
            {t("labClinic")}
          </label>
          <p className="text-sm" aria-live="polite">
            {t(d.clinic ? "clinicWork" : "externalWork")}
          </p>
          {!d.visit && <p>{t("clinicVisitRequired")}</p>}
        </fieldset>
      )}
      <label className="block">
        {t("docTitle")}
        <input
          className={input}
          value={d.title}
          maxLength={200}
          onChange={(e) => d.setTitle(e.target.value)}
        />
      </label>
      <label className="block">
        {t("documentSourceDate")}
        <input
          className={input}
          value={d.sourceDate}
          maxLength={120}
          onChange={(e) => d.setDate(e.target.value)}
        />
      </label>
      <label className="block">
        {t("reportSummary")}
        <textarea
          className={input}
          rows={3}
          maxLength={600}
          value={d.summary}
          onChange={(e) => d.setSummary(e.target.value)}
        />
      </label>
      {d.findings.map((row, i) => (
        <details
          key={i}
          open={i >= d.initialCount}
          className="rounded border p-2"
        >
          <summary className="cursor-pointer break-words">
            {row.label || t("docLabel")} · {row.value} {row.unit}{" "}
            {row.reference}
          </summary>
          <fieldset className="mt-2 grid min-w-0 grid-cols-2 gap-2">
            {(["label", "value", "unit", "reference"] as const).map((key) => (
              <label key={key}>
                {t(
                  (
                    {
                      label: "docLabel",
                      value: "docValue",
                      unit: "docUnit",
                      reference: "docReference",
                    } as const
                  )[key],
                )}
                <input
                  className={input}
                  value={row[key]}
                  onChange={(e) => d.change(i, { [key]: e.target.value })}
                />
              </label>
            ))}
            <label>
              {t("docPage")}
              <input
                className={input}
                type="number"
                min={1}
                value={row.page ?? ""}
                onChange={(e) =>
                  d.change(i, {
                    page: e.target.value ? Number(e.target.value) : null,
                  })
                }
              />
            </label>
            <button className={secondary} onClick={() => d.remove(i)}>
              {t("remove")}
            </button>
          </fieldset>
        </details>
      ))}
      <button
        className={secondary}
        disabled={d.findings.length >= 40}
        onClick={d.add}
      >
        {t("docAddFinding")}
      </button>
      <label className="block">
        {t("uncertain")}
        <textarea
          className={input}
          value={d.uncertainty}
          maxLength={3000}
          onChange={(e) => d.setUncertainty(e.target.value)}
        />
      </label>
      {!d.command && <p>{t("docInvalid")}</p>}
    </div>
  );
}
export function ImportPreview({ m: { t, w }, r }: Props) {
  const p = r.preview;
  if (!p || !isImport(p.command)) return null;
  const { plan, use } = p.command;
  return (
    <>
      <p>
        {use.disposition === "reference" ? (
          <>
            {w("reference")} · {p.referenceName} · {use.fileId.slice(-8)}
          </>
        ) : (
          <>
            {use.disposition === "attach"
              ? t("docOriginalIncluded")
              : t("docOriginalNotSaved")}{" "}
            {r.document.file?.ordinal}
          </>
        )}
      </p>
      {p.domain.visit && <p>{p.domain.visit.start.toLocaleString()}</p>}
      <p>
        {plan.destination === "lab_results"
          ? t("docLabNote")
          : t("docNoteAction")}
      </p>
      {plan.destination === "lab_results" && (
        <p className="font-medium">
          {t(plan.labOrigin === "clinic" ? "labClinic" : "labExternal")} ·{" "}
          {t(plan.labOrigin === "clinic" ? "clinicWork" : "externalWork")}
        </p>
      )}
      <p>{t("docCurrentDate")}</p>
      <pre className="whitespace-pre-wrap break-words">
        {documentChartText({ ...plan, findings: [] })}
      </pre>
      {plan.findings.length > 0 && (
        <>
          {plan.destination === "lab_results" && (
            <strong>{t("docLabActions")}</strong>
          )}
          <details open>
            <summary className="cursor-pointer">
              {plan.findings.length} · {t("docLabel")}
            </summary>
            {plan.findings.map((f, i) => (
              <p key={i}>
                {f.label} · {f.value} {f.unit}{" "}
                {f.reference && " · " + f.reference}{" "}
                {f.page && " · p. " + f.page}
              </p>
            ))}
          </details>
        </>
      )}
      {p.repeat && (
        <label>
          <input
            type="checkbox"
            checked={r.ack}
            onChange={(e) => r.setAck(e.target.checked)}
          />{" "}
          {t("repeatReport")}
        </label>
      )}
    </>
  );
}
