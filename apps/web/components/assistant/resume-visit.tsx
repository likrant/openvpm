"use client";
import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { canResume } from "@/lib/assistant/resume";

export function ResumeVisit({ practice, user, disabled, canLeave }: {
  practice: string; user: string; disabled: boolean; canLeave: () => boolean;
}) {
  const ref = trpc.assistantChats.resumeVisit.useQuery(undefined, { retry: false, gcTime: 0 }).data;
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = useTranslations("scribeVisitScribePanel");
  const router = useRouter();
  const utils = trpc.useUtils();
  const visit = trpc.appointments.getById.useQuery(ref ? { id: ref.appointmentId } : skipToken, { retry: false });
  if (!ref || !visit.data || !canResume(ref, visit.data, Date.now())) return null;
  const { appointmentId, patientId } = ref;
  return <div className="px-3 py-1 text-sm">
    <button type="button" className="underline" disabled={disabled || busy} onClick={async () => {
      if (!canLeave()) return;
      setBusy(true);
      try {
        const latest = await utils.appointments.getById.fetch({ id: appointmentId }, { staleTime: 0 });
        const draft = await utils.records.getSoapDraft.fetch({ appointmentId, patientId }, { staleTime: 0 });
        if (!canResume(ref, latest, Date.now()) || !draft || draft.authorId !== user) { setFailed(true); return; }
        router.push("/records/new-soap/" + patientId + "?appointmentId=" + appointmentId);
      } catch { setFailed(true); } finally { setBusy(false); }
    }}>{t("resumeDraft")} · {visit.data.patientName} · {visit.data.clientLastName}</button>
    {failed && <p role="alert">{t("resumeFailed")}</p>}
  </div>;
}
