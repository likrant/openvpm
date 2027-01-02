import { useState } from "react";
import { useLocale } from "next-intl";
import { skipToken } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { scribeLanguageForTag } from "@/lib/scribe/language";
import {
  clinicalKind,
  soapCommand,
  prescriptionCommand,
  sections,
} from "@/lib/assistant/clinical";
import { reviewContext, type Conversation, type Card } from "./model";

const blank = { subjective: "", objective: "", assessment: "", plan: "" };
const emptyRx = {
  medicationName: "",
  dosage: "",
  frequency: "",
  startDate: "",
  endDate: "",
  instructions: "",
};
export function useClinical(
  card: Card,
  patientId: string,
  open: boolean,
  data?: Conversation,
) {
  const active = clinicalKind(card.kind);
  const language = scribeLanguageForTag(useLocale());
  const prescribing = card.kind === "prescription.create";
  const [choice, choose] = useState("");
  const [edited, setEdited] = useState<
    typeof blank & { expectedRevision: number; noteId?: string }
  >();
  const [rx, setRx] = useState(emptyRx);
  const visits = trpc.appointments.listByPatient.useQuery(
    active && open && patientId ? { patientId, limit: 100 } : skipToken,
  );
  const options = visits.data?.filter(
    (v) =>
      v.status === "in_exam" &&
      (!card.appointmentId || card.appointmentId === v.id),
  );
  const appointmentId = options?.find(
    (v) => v.id === (card.appointmentId || choice),
  )?.id;
  const current = trpc.records.getSoapDraft.useQuery(
    appointmentId && !prescribing ? { patientId, appointmentId } : skipToken,
  );
  const correcting = card.kind === "soap.update";
  const correction = trpc.scribe.proposeVisitCorrection.useMutation();
  const scribe = trpc.scribe.draftFromTranscript.useMutation();
  const [source, setSource] = useState<string>();
  const transcript = source ?? (active ? reviewContext(card, data) : "");
  const [checked, check] = useState(false);
  const base = current.data;
  const note = edited ?? {
    subjective: base?.subjective ?? "",
    objective: base?.objective ?? "",
    assessment: base?.assessment ?? "",
    plan: base?.plan ?? "",
    noteId: base?.id,
    expectedRevision: base?.revision ?? 0,
  };
  const target = { patientId, appointmentId, kind: card.kind };
  const parsed = prescribing
    ? prescriptionCommand.safeParse({
        ...target,
        ...rx,
        endDate: rx.endDate || undefined,
      })
    : current.isSuccess && edited
      ? soapCommand.safeParse({ ...target, ...note })
      : undefined;
  function select(id: string) {
    choose(id);
    setSource(undefined);
    check(false);
    setEdited(undefined);
    setRx(emptyRx);
    correction.reset();
    scribe.reset();
  }
  return {
    active,
    prescribing,
    fixedVisit: !!card.appointmentId,
    options,
    appointmentId,
    select,
    note,
    rx,
    loaded: current.isSuccess,
    failed: current.isError || scribe.isError || correction.isError,
    command: parsed?.success ? parsed.data : undefined,
    change: (k: keyof typeof blank, text: string) =>
      setEdited({ ...note, [k]: text }),
    set: (k: keyof typeof emptyRx, text: string) => setRx({ ...rx, [k]: text }),
    transcript,
    checked,
    check,
    correct: (value: string) => {
      setSource(value);
      check(false);
      correction.reset();
      scribe.reset();
    },
    propose: () => {
      if (!correcting) return scribe.mutate({ transcript, language });
      if (!appointmentId) return;
      const { subjective, objective, assessment, plan } = note;
      correction.mutate({
        appointmentId,
        patientId,
        language,
        instruction: transcript,
        note: { subjective, objective, assessment, plan },
      });
    },
    pending: scribe.isPending || correction.isPending,
    correcting,
    correction: correction.data,
    applyCorrection: () => {
      if (!correction.data?.changes.length) return;
      const next = { ...note };
      for (const change of correction.data.changes)
        next[change.section] = change.text;
      setEdited(next);
      correction.reset();
    },
    proposal: scribe.data,
    apply: () => {
      const p = scribe.data;
      if (!p) return;
      const next = { ...note };
      for (const k of sections)
        if (p[k]) next[k] = [note[k], p[k]].filter(Boolean).join("\n");
      setEdited(next);
      correction.reset();
      scribe.reset();
    },
  };
}
