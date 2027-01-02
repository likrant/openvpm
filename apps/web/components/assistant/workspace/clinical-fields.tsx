import { changedSpan } from "./model";
import { useTranslations } from "next-intl";
import { isClinical, sections } from "@/lib/assistant/clinical";
import type { Workspace } from "./use-workspace";
import type { useReview } from "./use-review";
import { input, secondary } from "./styles";
type Props = { m: Workspace; r: ReturnType<typeof useReview> };
const rxFields = [
  "medicationName",
  "dosage",
  "frequency",
  "startDate",
  "endDate",
  "instructions",
] as const;
export function ClinicalFields({ m, r }: Props) {
  const t = useTranslations("records"),
    d = r.clinical;
  return (
    <div className="space-y-2">
      <label>
        {m.w("visit")}
        <select
          className={input}
          disabled={d.fixedVisit}
          value={d.appointmentId ?? ""}
          onChange={(e) => d.select(e.target.value)}
        >
          <option value="">{m.t("regNotChosen")}</option>
          {d.options?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.startTime.toLocaleString()} · {v.doctorName}
            </option>
          ))}
        </select>
      </label>
      {d.failed && <p role="alert">{m.w("conflict")}</p>}
      {d.appointmentId &&
        (d.prescribing ? (
          <>
            <p>{m.w("externalRx")}</p>
            <a
              className="underline"
              target="_blank"
              rel="noopener noreferrer"
              href={"/records?tab=prescriptions&patientId=" + r.selection}
            >
              {m.w("prescription")}
            </a>
            {rxFields.map((k) => (
              <label className="block" key={k}>
                {t(k === "medicationName" ? "medication" : k)}
                <input
                  type={k.endsWith("Date") ? "date" : "text"}
                  className={input}
                  value={d.rx[k]}
                  onChange={(e) => d.set(k, e.target.value)}
                />
              </label>
            ))}
          </>
        ) : (
          d.loaded && (
            <>
              <p>{m.w("draftOnly")}</p>
              <label className="block">
                {m.w("reviewSources")}
                <textarea
                  className={input}
                  rows={7}
                  disabled={d.pending}
                  value={d.transcript}
                  onChange={(e) => d.correct(e.target.value)}
                />
              </label>
              <label className="block">
                <input
                  type="checkbox"
                  disabled={d.pending}
                  checked={d.checked}
                  onChange={(e) => {
                    d.check(e.target.checked);
                  }}
                />{" "}
                {m.t("docVerifyOriginal")}
              </label>
              <button
                className={secondary}
                disabled={d.pending || !d.checked || !d.transcript.trim()}
                onClick={d.propose}
              >
                Scribe · {d.correcting ? m.w("editNote") : t("draft")}
              </button>
              {d.checked && d.correction && (
                <div>
                  {d.correction.question}
                  {d.correction.changes.map(({ section, text }) => (
                    <ChangedText
                      key={section}
                      before={d.note[section]}
                      after={text}
                    />
                  ))}
                  {!!d.correction.changes.length && (
                    <button className={secondary} onClick={d.applyCorrection}>
                      {m.t("applyEdit")}
                    </button>
                  )}
                </div>
              )}
              {d.checked && d.proposal && (
                <div>
                  {sections.map((k) => (
                    <p key={k}>
                      {t(k)} · {d.proposal?.[k]}
                    </p>
                  ))}
                  <button className={secondary} onClick={d.apply}>
                    {m.w("appendProposal")}
                  </button>
                </div>
              )}
              {sections.map((k) => (
                <label className="block" key={k}>
                  {t(k)}
                  <textarea
                    className={input}
                    disabled={d.pending || !!d.correction?.changes.length}
                    value={d.note[k]}
                    onChange={(e) => d.change(k, e.target.value)}
                  />
                </label>
              ))}
            </>
          )
        ))}
    </div>
  );
}
function ChangedText({ before, after }: { before: string; after: string }) {
  const { prefix, removed, added, suffix } = changedSpan(before, after);
  return (
    <p className="whitespace-pre-wrap">
      {prefix}
      {removed && (
        <del className="bg-destructive/10 text-destructive">{removed}</del>
      )}
      {removed && added && " "}
      {added && <ins className="bg-primary/10 font-medium">{added}</ins>}
      {suffix}
    </p>
  );
}
export function ClinicalPreview({ m, r }: Props) {
  const t = useTranslations("records"),
    p = r.preview;
  if (!p?.clinical || !isClinical(p.command)) return null;
  const c = p.command,
    info = p.clinical;
  return (
    <div className="space-y-2 whitespace-pre-wrap break-words">
      <p>
        {m.w("visit")} · {p.domain.visit?.start.toLocaleString()}
      </p>
      {c.kind === "prescription.create" ? (
        <>
          <strong>{m.w("externalRx")}</strong>
          {rxFields.map(
            (k) =>
              c[k] && (
                <p key={k}>
                  {t(k === "medicationName" ? "medication" : k)} · {c[k]}
                </p>
              ),
          )}
          {info.warnings.map((w, i) => (
            <p role="alert" key={i}>
              {w.severity} · {w.title} · {w.message}
            </p>
          ))}
          {!!info.warnings.length && (
            <label>
              <input
                type="checkbox"
                checked={r.ack}
                onChange={(e) => r.setAck(e.target.checked)}
              />{" "}
              {t("clinicianReviewedAndAcceptsThesePrescriptionSafety")}
            </label>
          )}
        </>
      ) : (
        <>
          <strong>
            {m.w("draftOnly")} · v{c.expectedRevision}
          </strong>
          {sections.map((k) => (
            <div key={k}>
              <strong>{t(k)}</strong>
              {info.previous?.[k] && info.previous[k] !== c[k] ? (
                <ChangedText before={info.previous[k]} after={c[k]} />
              ) : (
                <p>{c[k] || "—"}</p>
              )}
            </div>
          ))}
        </>
      )}
      <p>
        {m.w("blockers")} · {info.blockers.length}
      </p>
      {info.blockers.map((b) => (
        <p key={b.id}>{b.label}</p>
      ))}
      <a
        className="underline"
        target="_blank"
        rel="noopener noreferrer"
        href={"/encounters/" + c.appointmentId}
      >
        {m.w("visit")}
      </a>
    </div>
  );
}
