"use client";
import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { sourceReview } from "@/lib/assistant/visit-review";
import type { useVisitReview } from "./use-visit-review";
export { useVisitReview } from "./use-visit-review";

export function VisitReview({ review }: { review: ReturnType<typeof useVisitReview> }) {
  const t = useTranslations("scribeVisitScribePanel");
  const { draft, transcript, conflicts } = review;
  const lines = useMemo(() => sourceReview(transcript, draft), [transcript, draft]);
  const count = lines.filter((line) => line.missing).length;
  if (review.wrongVisit) return <p role="alert">{t("visitMismatch")}</p>;
  if (!draft.trim()) return null;
  return (
    <>
      {review.unavailable && <p role="alert">{t("sourceUnavailable")}</p>}
      {!!conflicts.length && (
        <section className="space-y-2 rounded-lg border p-3 text-sm print:hidden">
          <strong>{t("compareValues")}</strong>
          {conflicts.map((value) => (
            <p key={value}>{value}</p>
          ))}
          <label>
            <input
              type="checkbox"
              checked={review.checked}
              onChange={(event) => review.check(event.target.checked)}
            />{" "}
            {t("checkedValues")}
          </label>
        </section>
      )}
      {!!lines.length && (
        <details className="rounded-lg border p-3 text-sm print:hidden">
          <summary className="cursor-pointer font-medium">
            {t("compareVisit")} · {t("checkLines")} {count}
          </summary>
          <p className="my-2 text-muted-foreground">{t("lexicalHint")}</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="max-h-72 space-y-1 overflow-auto break-words">
              {lines.map(({ line, missing }, index) => (
                <p key={index}>{missing ? <mark>⚠ {line}</mark> : line}</p>
              ))}
            </div>
            <p className="max-h-72 overflow-auto whitespace-pre-wrap break-words">{draft}</p>
          </div>
        </details>
      )}
    </>
  );
}
