"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { sourceReview } from "@/lib/assistant/visit-review";
import { trpc } from "@/lib/trpc";

export function VisitReview({ appointmentId, draft }: { appointmentId: string; draft: string }) {
  const t = useTranslations("scribeVisitScribePanel");
  const source = trpc.scribe.visitTranscript.useQuery({ appointmentId }, { retry: false });
  const transcript = source.data?.segments.map(segment => segment.text).join("\n") ?? "";
  const lines = useMemo(() => sourceReview(transcript, draft), [transcript, draft]);
  const count = lines.filter(line => line.missing).length;
  if (source.isError) return <p role="alert">{t("sourceUnavailable")}</p>;
  if (!lines.length || !draft.trim()) return null;
  return <details className="rounded-lg border p-3 text-sm print:hidden">
    <summary className="cursor-pointer font-medium">{t("compareVisit")} · {t("checkLines")} {count}</summary>
    <p className="my-2 text-muted-foreground">{t("lexicalHint")}</p>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="max-h-72 space-y-1 overflow-auto break-words">
        {lines.map(({ line, missing }, index) => <p key={index}>{missing ? <mark>⚠ {line}</mark> : line}</p>)}
      </div>
      <p className="max-h-72 overflow-auto whitespace-pre-wrap break-words">{draft}</p>
    </div>
  </details>;
}
