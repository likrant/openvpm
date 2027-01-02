"use client";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";

export function useImportedReports({
  patientId,
  appointmentId,
}: {
  patientId: string;
  appointmentId?: string;
}) {
  const t = useTranslations("floatingAssistant");
  const locale = useLocale();
  const reports = trpc.assistantDocuments.reports.useQuery(
    { patientId, appointmentId },
    { enabled: !!patientId, retry: false },
  );

  return { patientId, appointmentId, t, locale, reports: { data: reports.data } };
}
