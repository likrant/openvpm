"use client";
import { useChatStatus, useVisitSummary } from "./use-visit-summary";

type Props = Parameters<typeof useVisitSummary>[0];

function ChatStatus(props: Props) {
  const items = useChatStatus(props);
  if (!items) return null;
  return (
    <ul>
      {items.map((item) => (
        <li key={item.key} className="break-words">
          {item.name} · {item.status}
        </li>
      ))}
    </ul>
  );
}

export function VisitSummary(props: Props) {
  const {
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
    medications,
    procedures,
  } = useVisitSummary(props);
  if (!appointment || review.wrongVisit || !review.draft.trim()) return null;
  return (
    <details
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="space-y-2 rounded-lg border p-3 text-sm print:hidden"
    >
      <summary className="cursor-pointer font-semibold">
        {t("visitSummary")} · {appointment.patientName} ·{" "}
        {new Date(appointment.startTime).toLocaleString(locale)}
      </summary>
      <p>
        {appointment.clientFirstName} {appointment.clientLastName}
      </p>
      <p>SOAP · {saved ? a("actionSaved") : a("uncertainAction")}</p>
      {unresolved && <p role="status">{t("checkBeforeSign")}</p>}
      {review.documentPending && <p role="status">{a("docPendingNotice")}</p>}
      <p className="whitespace-pre-wrap break-words">{review.draft}</p>
      <h3 className="font-semibold">{t("visitSaved")}</h3>
      {(medications.isFetching || procedures.isFetching) && <p>{a("regLoading")}</p>}
      {(medications.isError || procedures.isError || review.unavailable) && (
        <p role="alert">{a("visitLoadError")}</p>
      )}
      <ul>
        {review.labs.map((lab) => (
          <li key={lab.id}>
            {lab.testName} · {lab.resultValue} {lab.unit}
          </li>
        ))}
        {medications.data
          ?.filter((item) => item.appointmentId === appointmentId)
          .map((item) => (
            <li key={item.id}>
              {a("prescription")} · {item.medicationName} · {item.dosage} {item.frequency} ·{" "}
              {item.effectiveStatus}
            </li>
          ))}
        {procedures.data
          ?.filter((item) => item.appointmentId === appointmentId)
          .map((item) => (
            <li key={item.id}>
              {a("procedure")} · {item.name}
            </li>
          ))}
      </ul>
      <p className="font-semibold">{t("visitChat")}</p>
      <p>{a("reviewOnly")}</p>
      {expanded && <ChatStatus {...props} />}
    </details>
  );
}
