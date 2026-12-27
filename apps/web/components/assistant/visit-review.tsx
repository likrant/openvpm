"use client";
import { skipToken } from "@tanstack/react-query";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { conflictingValues, sourceReview } from "@/lib/assistant/visit-review";
import { subscribeAssistantDocumentPending, getAssistantDocumentPending } from "@/lib/assistant/voice-handoff";
import { trpc } from "@/lib/trpc";

export function useVisitReview(enabled: boolean, appointmentId: string | undefined, patientId: string, draft: string, priorKg: string | null) {
  const active = enabled && !!appointmentId && !!patientId;
  const documentPending = useSyncExternalStore(subscribeAssistantDocumentPending, getAssistantDocumentPending, () => false);
  const appointment = trpc.appointments.getById.useQuery(active ? { id: appointmentId } : skipToken, { retry: false });
  const wrongVisit = active && !!appointment.data && appointment.data.patientId !== patientId;
  const source = trpc.scribe.visitTranscript.useQuery(active && !wrongVisit ? { appointmentId } : skipToken, { retry: false });
  const results = trpc.records.listLabResults.useQuery({ patientId }, { enabled: active && !!draft.trim(), retry: false });
  const transcript = source.data?.segments.map(segment => segment.text).join("\n") ?? "";
  const labs = useMemo(() => results.data?.filter(lab => lab.appointmentId === appointmentId &&
    lab.status === "completed" && !lab.replacementLabResultId) ?? [], [results.data, appointmentId]);
  const conflicts = useMemo(() => active ? conflictingValues(transcript, draft, priorKg, labs) : [],
    [active, draft, transcript, priorKg, labs]);
  const version = JSON.stringify([patientId, appointmentId, draft, transcript, conflicts]);
  const [checked, setChecked] = useState("");
  const pending = active && (wrongVisit || conflicts.length > 0 && checked !== version || !!source.data?.phoneRecording);
  const latest = useRef({ pending, version });
  latest.current = { pending, version };
  return { transcript, draft, conflicts, checked: checked === version, pending, labs, appointment: appointment.data, wrongVisit, documentPending,
    unavailable: appointment.isError || source.isError || results.isError, check: (yes: boolean) => setChecked(yes ? version : ""),
    changed: () => latest.current.pending || latest.current.version !== version };
}

export function VisitReview({ review }: { review: ReturnType<typeof useVisitReview> }) {
  const t = useTranslations("scribeVisitScribePanel");
  const { draft, transcript, conflicts } = review;
  const lines = useMemo(() => sourceReview(transcript, draft), [transcript, draft]);
  const count = lines.filter(line => line.missing).length;
  if (review.wrongVisit) return <p role="alert">{t("visitMismatch")}</p>;
  if (!draft.trim()) return null;
  return <>
    {review.unavailable && <p role="alert">{t("sourceUnavailable")}</p>}
    {!!conflicts.length && <section className="space-y-2 rounded-lg border p-3 text-sm print:hidden">
      <strong>{t("compareValues")}</strong>
      {conflicts.map(value => <p key={value}>{value}</p>)}
      <label><input type="checkbox" checked={review.checked} onChange={event => review.check(event.target.checked)} /> {t("checkedValues")}</label>
    </section>}
    {!!lines.length && <details className="rounded-lg border p-3 text-sm print:hidden">
    <summary className="cursor-pointer font-medium">{t("compareVisit")} · {t("checkLines")} {count}</summary>
    <p className="my-2 text-muted-foreground">{t("lexicalHint")}</p>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="max-h-72 space-y-1 overflow-auto break-words">
        {lines.map(({ line, missing }, index) => <p key={index}>{missing ? <mark>⚠ {line}</mark> : line}</p>)}
      </div>
      <p className="max-h-72 overflow-auto whitespace-pre-wrap break-words">{draft}</p>
    </div>
  </details>}
  </>;
}
