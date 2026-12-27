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

export function useChatStatus({ userId, patientId, appointmentId }: Props) {
  const t = useTranslations("floatingAssistant");
  const [id, setId] = useState("");
  const [, update] = useState(0);
  useEffect(() => {
    function refresh() {
      try {
        const chat = sessionStorage.getItem("assistant-chat:" + userId);
        const selected = sessionStorage.getItem(JSON.stringify(["assistant-visit", userId, chat, patientId]));
        setId(selected === appointmentId && chat ? chat : "");
      } catch {
        setId("");
      }
      update((n) => n + 1);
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
  return chat.data.turns.flatMap((turn, index) => {
    const items = turn.proposal.clinical;
    if (
      !items?.length ||
      turn.hadAttachments ||
      turn.identityReviewRequired ||
      turn.patientContextId !== patientId
    )
      return [];
    const scope = JSON.stringify([userId, id, (index + 1) * 2, patientId]);
    return reviewActions(items, turn.text ?? "")
      .slice(0, items.length)
      .map((card, i) => {
        const key = scope + "/" + i;
        const progress = actionProgress(key);
        const status =
          progress === "saved"
            ? "actionSaved"
            : progress === "opened"
              ? "openedForReview"
              : progress === "failed"
                ? "actionFailed"
                : card.status === "cancelled"
                  ? "cancelled"
                  : "uncertainAction";
        return { key, name: card.name, status: t(status) };
      });
  });
}

export function useVisitSummary(props: Props) {
  const { review, appointmentId, patientId, saved, unresolved } = props;
  const locale = useLocale();
  const t = useTranslations("scribeVisitScribePanel");
  const a = useTranslations("floatingAssistant");
  const [expanded, setExpanded] = useState(false);
  const appointment = review.appointment;
  const options = { enabled: expanded && !!appointment && !review.wrongVisit, retry: false };
  const medications = trpc.records.listPrescriptions.useQuery({ patientId }, options);
  const procedures = trpc.records.listProcedures.useQuery({ patientId }, options);
  return {
    review,
    appointmentId,
    patientId,
    saved,
    unresolved,
    locale,
    t,
    a,
    expanded,
    setExpanded,
    appointment,
    medications: { data: medications.data, isError: medications.isError, isFetching: medications.isFetching },
    procedures: { data: procedures.data, isError: procedures.isError, isFetching: procedures.isFetching },
  };
}
