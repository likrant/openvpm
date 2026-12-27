"use client";
import { assistantRoutes } from "@/lib/assistant/navigation";
import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { canResume } from "@/lib/assistant/resume";

export function useResumeVisit({
  user,
  disabled,
  canLeave,
}: {
  user: string;
  disabled: boolean;
  canLeave: () => boolean;
}) {
  const ref = trpc.assistantChats.resumeVisit.useQuery(undefined, { retry: false, gcTime: 0 }).data;
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = useTranslations("scribeVisitScribePanel");
  const router = useRouter();
  const utils = trpc.useUtils();
  const visit = trpc.appointments.getById.useQuery(ref ? { id: ref.appointmentId } : skipToken, {
    retry: false,
  });

  async function resume() {
    if (!ref) return;
    const { appointmentId, patientId } = ref;
    if (!canLeave()) return;
    setBusy(true);
    try {
      const latest = await utils.appointments.getById.fetch({ id: appointmentId }, { staleTime: 0 });
      const draft = await utils.records.getSoapDraft.fetch({ appointmentId, patientId }, { staleTime: 0 });
      if (!canResume(ref, latest, Date.now()) || !draft || draft.authorId !== user) {
        setFailed(true);
        return;
      }
      router.push(assistantRoutes.soap(patientId, appointmentId));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return { disabled, ref, failed, busy, t, visit: { data: visit.data }, resume };
}
