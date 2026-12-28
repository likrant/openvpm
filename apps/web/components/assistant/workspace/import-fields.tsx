import { useTranslations } from "next-intl";
import { documentChartText } from "@/lib/assistant/document-import";
import { isImport } from "@/lib/assistant/import-command";
import type { Workspace } from "./use-workspace";
import type { useReview } from "./use-review";
import { input, secondary } from "./styles";
type Props = { m: Workspace; r: ReturnType<typeof useReview> };
export function ImportFields({ m: { t, w }, r }: Props) {
  const d = r.document;
  const schedule = useTranslations("schedule");
  return (
    <div className="space-y-2">
      <p>{t("docVerifyOriginal")}</p>
      <label className="block">
        {schedule("appointment")}
        <select
          className={input}
          value={d.visit}
          onChange={(e) => d.setVisit(e.target.value)}
        >
          <option value="">{t("regNotChosen")}</option>
          {d.options?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.startTime.toLocaleString()} · {v.doctorName} · {v.id.slice(-8)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {w("source")} {d.file?.ordinal}
        <select
          className={input}
          value={d.mode}
          onChange={(e) => d.setMode(e.target.value)}
        >
          <option value="undecided">{w("undecided")}</option>
          <option value="extract_only">{w("extract")}</option>
          {d.file && <option value="attach">{w("attachFile")}</option>}
          <option value="reference">{w("reference")}</option>
        </select>
      </label>
      {d.mode === "reference" && (
        <label className="block">
          {w("reference")}
          <select
            className={input}
            value={d.fileId}
            onChange={(e) => d.setFile(e.target.value)}
          >
            <option value="">{t("regNotChosen")}</option>
            {d.originals?.map((f) => (
              <option value={f.id} key={f.id}>
                {f.name} · {f.id.slice(-8)}
              </option>
            ))}
          </select>
          {d.selected?.url && (
            <a
              className="underline"
              href={d.selected.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {d.selected.name}
            </a>
          )}
        </label>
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
      {d.findings.map((row, i) => (
        <fieldset key={i} className="grid grid-cols-2 gap-2 rounded border p-2">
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
      {!d.command && d.mode !== "undecided" && <p>{t("docInvalid")}</p>}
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
              ? w("attachFile")
              : t("docOriginalNotSaved")}{" "}
            {r.document.file?.ordinal} · {use.artifactId?.slice(-8)}
          </>
        )}
      </p>
      {p.domain.visit && (
        <p>
          {p.domain.visit.start.toLocaleString()} ·{" "}
          {p.domain.visit.id.slice(-8)}
        </p>
      )}
      <p>
        {plan.destination === "lab_results"
          ? t("docLabNote")
          : t("docNoteAction")}
      </p>
      <p>{t("docCurrentDate")}</p>
      <pre className="whitespace-pre-wrap break-words">
        {documentChartText(plan)}
      </pre>
      {plan.destination === "lab_results" && (
        <>
          <strong>{t("docLabActions")}</strong>
          {plan.findings.map(
            (f, i) =>
              f.value && (
                <p key={i}>
                  {plan.title} · {f.label} · {f.value} {f.unit}
                </p>
              ),
          )}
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
