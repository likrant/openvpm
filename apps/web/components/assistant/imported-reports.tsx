"use client";
import { useLocale, useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";

export function ImportedReports({ patientId, appointmentId }: { patientId: string; appointmentId?: string }) {
  const t = useTranslations("floatingAssistant");
  const locale = useLocale();
  const reports = trpc.assistantDocuments.reports.useQuery({ patientId, appointmentId }, { enabled: !!patientId, retry: false });
  if (!reports.data?.length) return null;
  return <section className="mb-3 space-y-2 text-sm">
    {reports.data.filter(report => appointmentId || report.labIds.length).map(report =>
      <details className="rounded border p-2" key={report.fileId}>
        <summary>{report.title} · {t("documentSourceDate")} {report.sourceDate || "—"} · {new Date(report.enteredAt).toLocaleString(locale)}</summary>
        <a className="underline" target="_blank" rel="noopener noreferrer" href={report.url}>{t("sourcePreviewTitle")}</a>
        {report.references.map((finding, i) => <p key={i}>
          {report.labIds[i] ? <a className="underline" href={"/records?patientId=" + patientId + "&tab=labResults#lab-result-" + report.labIds[i]}>{finding.label}</a> : finding.label}
          {finding.reference && " · " + t("docReference") + " " + finding.reference}
        </p>)}
      </details>)}
  </section>;
}
