import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { skipToken } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { soapSectionText } from "@/lib/records/soap-content";
import { primary, secondary } from "./styles";

const Encounter = dynamic(() =>
  import("@/components/encounters/encounter-workspace").then(
    (x) => x.EncounterWorkspace,
  ),
);
type Visit = { appointmentId: string; patientId: string };

function useVisitReview(visit: Visit) {
  const { data: session } = useSession();
  const role = session?.user.role;
  const canSign = role === "admin" || role === "veterinarian";
  const utils = trpc.useUtils();
  const appointment = trpc.appointments.getById.useQuery(
    { id: visit.appointmentId },
    { refetchOnMount: "always" },
  );
  const linked = appointment.data?.patientId === visit.patientId;
  const draft = trpc.records.getSoapDraft.useQuery(
    canSign && linked && appointment.data?.status === "in_exam"
      ? visit
      : skipToken,
    { refetchOnMount: "always" },
  );
  const close = trpc.encounters.getCloseout.useQuery(
    linked ? { appointmentId: visit.appointmentId } : skipToken,
  );
  const finalize = trpc.records.finalizeSoapNote.useMutation({
    retry: false,
    onSettled: async () => {
      await Promise.all([
        draft.refetch(),
        close.refetch(),
        utils.records.listSoapNotes.invalidate({ patientId: visit.patientId }),
      ]);
    },
  });
  const t = useTranslations("recordsNewSoapPatientId");
  function sign() {
    const note = draft.data;
    if (
      !linked ||
      !note ||
      draft.isFetching ||
      draft.error ||
      finalize.isPending ||
      !window.confirm(t("finalizeThisSOAPNoteTheSignedNote"))
    )
      return;
    finalize.mutate({
      ...visit,
      noteId: note.id,
      expectedRevision: note.revision,
    });
  }
  return { linked, appointment, draft, close, finalize, sign, t, canSign };
}

function VisitReview(visit: Visit) {
  const { linked, appointment, draft, close, finalize, sign, t, canSign } =
    useVisitReview(visit);
  const tr = useTranslations("encountersAppointmentId");
  const ui = useTranslations("floatingAssistant");
  if (appointment.isLoading || close.isLoading || draft.isLoading)
    return <p>{tr("checkingVisit")}</p>;
  if (!linked || appointment.error || close.error || draft.error)
    return <p role="alert">{tr("unableToLoadThisVisit")}</p>;
  const current = appointment.data;
  const note = draft.data;
  return (
    <>
      <p className="mb-3 text-sm">
        {current?.patientName} · {current?.clientFirstName}{" "}
        {current?.clientLastName} · {current?.startTime.toLocaleString()}
      </p>
      {note && current?.status === "in_exam" ? (
        <div className="space-y-3 rounded-xl border p-3">
          {(["subjective", "objective", "assessment", "plan"] as const).map(
            (field) => (
              <div key={field}>
                <strong>{t(field)}</strong>
                <p className="whitespace-pre-wrap">
                  {soapSectionText(note[field])}
                </p>
              </div>
            ),
          )}
          {finalize.error && <p role="alert">{ui("requestError")}</p>}
          <button
            type="button"
            className={primary}
            disabled={draft.isFetching || finalize.isPending}
            onClick={sign}
          >
            {t("finalizeSOAPNote")}
          </button>
        </div>
      ) : !canSign && close.data?.soapDraft ? (
        <p>{tr("finish.vetInfo")}</p>
      ) : (
        <Encounter
          appointmentId={visit.appointmentId}
          forPatient={visit.patientId}
        />
      )}
    </>
  );
}
const History = dynamic(() =>
  import("@/components/patients/patient-history-search").then(
    (x) => x.PatientHistorySearch,
  ),
);
function PatientChart({ patientId }: { patientId: string }) {
  const patient = trpc.patients.getById.useQuery({ id: patientId });
  const visits = trpc.appointments.listByPatient.useQuery(
    { patientId, limit: 100 },
    { refetchOnMount: "always" },
  );
  const tr = useTranslations("encountersAppointmentId");
  if (patient.error || visits.error)
    return <p role="alert">{tr("unableToLoadThisVisit")}</p>;
  if (!patient.data || !visits.data) return <p>{tr("checkingVisit")}</p>;
  const p = patient.data;
  return (
    <div className="space-y-3">
      <strong>
        {p.name} · {p.clientFirstName} {p.clientLastName}
      </strong>
      {visits.data
        .filter((a) => a.status === "in_exam")
        .map((a) => (
          <div key={a.id}>
            <p>
              {a.startTime.toLocaleString()} · {a.doctorName}
            </p>
            <VisitPanel patientId={patientId} appointmentId={a.id} />
          </div>
        ))}
      <History patientId={patientId} onSearchModeChange={() => {}} />
    </div>
  );
}
export function VisitPanel({
  appointmentId,
  patientId,
}: {
  patientId: string;
  appointmentId?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const tr = useTranslations("encountersAppointmentId");
  const t = useTranslations("floatingAssistant");
  const history = useTranslations("patientsPatientHistorySearch");
  const title = appointmentId ? tr("visitCloseout") : history("findInHistory");
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  return (
    <>
      <button
        className={appointmentId ? primary + " w-full" : secondary}
        type="button"
        onClick={() => setOpen(true)}
      >
        {title}
      </button>
      {open && (
        <dialog
          ref={ref}
          aria-label={title}
          onClose={() => setOpen(false)}
          className="m-auto max-h-[96dvh] w-full max-w-3xl overflow-auto overscroll-contain rounded-xl bg-background px-3 pb-5 text-foreground backdrop:bg-black/50"
        >
          <div className="sticky top-0 z-10 mb-3 flex items-center justify-between border-b bg-background py-2">
            <strong>{title}</strong>
            <button className={secondary} onClick={() => ref.current?.close()}>
              {t("close")}
            </button>
          </div>
          {appointmentId ? (
            <VisitReview appointmentId={appointmentId} patientId={patientId} />
          ) : (
            <PatientChart patientId={patientId} />
          )}
        </dialog>
      )}
    </>
  );
}
