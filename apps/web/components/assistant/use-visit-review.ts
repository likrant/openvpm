"use client";
import { skipToken } from "@tanstack/react-query";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { conflictingValues } from "@/lib/assistant/visit-review";
import {
  subscribeAssistantDocumentPending,
  getAssistantDocumentPending,
} from "@/lib/assistant/voice-handoff";
import { trpc } from "@/lib/trpc";

export function useVisitReview(
  enabled: boolean,
  appointmentId: string | undefined,
  patientId: string,
  draft: string,
  priorKg: string | null,
) {
  const active = enabled && !!appointmentId && !!patientId;
  const documentPending = useSyncExternalStore(
    subscribeAssistantDocumentPending,
    getAssistantDocumentPending,
    () => false,
  );
  const appointment = trpc.appointments.getById.useQuery(active ? { id: appointmentId } : skipToken, {
    retry: false,
  });
  const wrongVisit = active && !!appointment.data && appointment.data.patientId !== patientId;
  const source = trpc.scribe.visitTranscript.useQuery(active && !wrongVisit ? { appointmentId } : skipToken, {
    retry: false,
  });
  const results = trpc.records.listLabResults.useQuery(
    { patientId },
    { enabled: active && !!draft.trim(), retry: false },
  );
  const transcript = source.data?.segments.map((segment) => segment.text).join("\n") ?? "";
  const labs = useMemo(
    () =>
      results.data?.filter(
        (lab) =>
          lab.appointmentId === appointmentId && lab.status === "completed" && !lab.replacementLabResultId,
      ) ?? [],
    [results.data, appointmentId],
  );
  const conflicts = useMemo(
    () => (active ? conflictingValues(transcript, draft, priorKg, labs) : []),
    [active, draft, transcript, priorKg, labs],
  );
  const version = JSON.stringify([patientId, appointmentId, draft, transcript, conflicts]);
  const [checked, setChecked] = useState("");
  const pending =
    active && (wrongVisit || (conflicts.length > 0 && checked !== version) || !!source.data?.phoneRecording);
  const latest = useRef({ pending, version });
  latest.current = { pending, version };
  return {
    transcript,
    draft,
    conflicts,
    checked: checked === version,
    pending,
    labs,
    appointment: appointment.data,
    wrongVisit,
    documentPending,
    unavailable: appointment.isError || source.isError || results.isError,
    check: (yes: boolean) => setChecked(yes ? version : ""),
    changed: () => latest.current.pending || latest.current.version !== version,
  };
}
