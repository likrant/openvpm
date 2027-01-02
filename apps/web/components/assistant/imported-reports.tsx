"use client";

import { useImportedReports } from "./use-imported-reports";
export function ImportedReports(props: Parameters<typeof useImportedReports>[0]) {
  const { patientId, appointmentId, t, locale, reports } = useImportedReports(props);
  if (!reports.data?.length) return null;
  return (
    <section className="mb-3 space-y-2 text-sm">
      {reports.data
        .filter((report) => appointmentId || report.labIds.length)
        .map((report) => (
          <details className="rounded border p-2" key={report.noteId ?? report.fileId}>
            <summary>
              {report.title} · {t("documentSourceDate")} {report.sourceDate || "—"} ·{" "}
              {new Date(report.enteredAt).toLocaleString(locale)}
            </summary>
            {report.url && (
              <a className="underline" target="_blank" rel="noopener noreferrer" href={report.url}>
                {t("sourcePreviewTitle")}
              </a>
            )}
            {report.references.map((finding, i) => (
              <p key={i}>
                {report.labIds[i] ? (
                  <a
                    className="underline"
                    href={
                      "/records?patientId=" + patientId + "&tab=labResults#lab-result-" + report.labIds[i]
                    }
                  >
                    {finding.label}
                  </a>
                ) : (
                  finding.label
                )}
                {finding.reference && " · " + t("docReference") + " " + finding.reference}
              </p>
            ))}
          </details>
        ))}
    </section>
  );
}
