"use client";
import { canResume } from "@/lib/assistant/resume";
import { useResumeVisit } from "./use-resume-visit";
export function ResumeVisit(props: Parameters<typeof useResumeVisit>[0]) {
  const { disabled, ref, failed, busy, t, visit, resume } = useResumeVisit(props);
  if (!ref || !visit.data || !canResume(ref, visit.data, Date.now())) return null;

  return (
    <div className="px-3 py-1 text-sm">
      <button type="button" className="underline" disabled={disabled || busy} onClick={() => void resume()}>
        {t("resumeDraft")} · {visit.data.patientName} · {visit.data.clientLastName}
      </button>
      {failed && <p role="alert">{t("resumeFailed")}</p>}
    </div>
  );
}
