"use client";
import { skipToken } from "@tanstack/react-query";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { actionProgress, progressEvent } from "@/lib/assistant/action-progress";
import { reviewActions } from "@/lib/assistant/clinical-actions";
import type { useVisitReview } from "./visit-review";

type Props = {
  userId: string;
  patientId: string;
  appointmentId: string;
  review: ReturnType<typeof useVisitReview>;
  unresolved: boolean;
  saved: boolean;
};

function ChatStatus({ userId, patientId, appointmentId }: Props) {
  const t = useTranslations("floatingAssistant");
  const [id, setId] = useState("");
  const [, update] = useState(0);
  useEffect(() => {
    function refresh() {
      try {
        const chat = sessionStorage.getItem("assistant-chat:" + userId);
        const selected = sessionStorage.getItem(JSON.stringify(["assistant-visit", userId, chat, patientId]));
        setId(selected === appointmentId && chat ? chat : "");
      } catch { setId(""); }
      update(n => n + 1);
    }
    refresh();
    window.addEventListener(progressEvent, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(progressEvent, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [userId, patientId, appointmentId]);
  const chat = trpc.assistantChats.get.useQuery(id ? { id } : skipToken, { retry: false });
  if (!id || !chat.data) return null;
  return <ul>{chat.data.turns.flatMap((turn, index) => {
    const items = turn.proposal.clinical;
    if (!items?.length || turn.hadAttachments || turn.identityReviewRequired || turn.patientContextId !== patientId) return [];
    const scope = JSON.stringify([userId, id, (index + 1) * 2, patientId]);
    return reviewActions(items, turn.text ?? "").slice(0, items.length).map((card, i) => {
      const key = scope + "/" + i;
      const progress = actionProgress(key);
      const status = progress === "saved" ? "actionSaved" : progress === "opened" ? "openedForReview" :
        progress === "failed" ? "actionFailed" : card.status === "cancelled" ? "cancelled" : "uncertainAction";
      return <li key={key} className="break-words">{card.name} · {t(status)}</li>;
    });
  })}</ul>;
}

export function VisitSummary(props: Props) {
  const { review, appointmentId, patientId, saved, unresolved } = props;
  const locale = useLocale();
  const t = useTranslations("scribeVisitScribePanel");
  const a = useTranslations("floatingAssistant");
  const [expanded, setExpanded] = useState(false);
  const appointment = review.appointment;
  const options = { enabled: expanded && !!appointment && !review.wrongVisit, retry: false };
  const medications = trpc.records.listPrescriptions.useQuery({ patientId }, options);
  const procedures = trpc.records.listProcedures.useQuery({ patientId }, options);
  if (!appointment || review.wrongVisit || !review.draft.trim()) return null;
  return <details onToggle={event => setExpanded(event.currentTarget.open)}
    className="space-y-2 rounded-lg border p-3 text-sm print:hidden">
    <summary className="cursor-pointer font-semibold">{t("visitSummary")} · {appointment.patientName} · {new Date(appointment.startTime).toLocaleString(locale)}</summary>
    <p>{appointment.clientFirstName} {appointment.clientLastName}</p>
    <p>SOAP · {saved ? a("actionSaved") : a("uncertainAction")}</p>
    {unresolved && <p role="status">{t("checkBeforeSign")}</p>}
    {review.documentPending && <p role="status">{a("docPendingNotice")}</p>}
    <p className="whitespace-pre-wrap break-words">{review.draft}</p>
    <h3 className="font-semibold">{t("visitSaved")}</h3>
    {(medications.isFetching || procedures.isFetching) && <p>{a("regLoading")}</p>}
    {(medications.isError || procedures.isError || review.unavailable) && <p role="alert">{a("visitLoadError")}</p>}
    <ul>
      {review.labs.map(lab => <li key={lab.id}>{lab.testName} · {lab.resultValue} {lab.unit}</li>)}
      {medications.data?.filter(item => item.appointmentId === appointmentId).map(item =>
        <li key={item.id}>{a("prescription")} · {item.medicationName} · {item.dosage} {item.frequency} · {item.effectiveStatus}</li>)}
      {procedures.data?.filter(item => item.appointmentId === appointmentId).map(item =>
        <li key={item.id}>{a("procedure")} · {item.name}</li>)}
    </ul>
    <p className="font-semibold">{t("visitChat")}</p>
    <p>{a("reviewOnly")}</p>
    {expanded && <ChatStatus {...props} />}
  </details>;
}
