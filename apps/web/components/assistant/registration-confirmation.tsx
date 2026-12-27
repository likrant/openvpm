import type { useRegistrationReview } from "./use-registration-review";

export function RegistrationConfirmation({ model }: { model: ReturnType<typeof useRegistrationReview> }) {
  const {
    inputBusy,
    t,
    speciesLabel,
    ack,
    setAck,
    busy,
    review,
    clearDraft,
    approve,
    pending,
    statusLabels,
    sexLabels,
  } = model;

  return (
    <>
      {pending && (
        <div className="space-y-2">
          <p className="font-semibold">{t("regReview")}</p>
          <p>
            {pending.plan.client.kind === "new"
              ? `${t("regCreateClient")}: ${pending.plan.client.firstName} ${pending.plan.client.lastName}${pending.plan.client.phone ? ` · ${pending.plan.client.phone}` : ""}`
              : `${t("regUseClient")}: ${pending.selectedClient?.firstName ?? ""} ${pending.selectedClient?.lastName ?? ""}${pending.selectedClient?.phone ? ` · ${pending.selectedClient.phone}` : ""}`}
          </p>
          <p>
            {pending.plan.patient.kind === "new"
              ? `${t("regCreatePatient")}: ${pending.plan.patient.name} · ${speciesLabel(pending.plan.patient.species)}${pending.plan.patient.breed ? ` · ${pending.plan.patient.breed}` : ""}${pending.plan.patient.sex ? ` · ${sexLabels[pending.plan.patient.sex]}` : ""}`
              : pending.plan.patient.kind === "existing"
                ? `${t("regUsePatient")}: ${pending.selectedPatient?.name ?? ""}${pending.selectedPatient?.species && speciesLabel.has(pending.selectedPatient.species as never) ? ` · ${speciesLabel(pending.selectedPatient.species as never)}` : ""}${pending.selectedPatient?.dob ? ` · ${pending.selectedPatient.dob}` : ""}${pending.selectedPatient?.status && pending.selectedPatient.status in statusLabels ? ` · ${statusLabels[pending.selectedPatient.status as keyof typeof statusLabels]}` : ""}`
                : t("regNoPatient")}
          </p>
          {(pending.clientMatches.length > 0 || pending.patientMatches.length > 0) && (
            <div className="space-y-1 rounded-md border border-amber-500 p-2">
              <p className="font-medium">{t("regDuplicates")}</p>
              {pending.clientMatches.map((c) => (
                <p key={c.id}>
                  {t("regClient")}: {c.firstName} {c.lastName} {c.phone && `· ${c.phone}`}
                </p>
              ))}
              {pending.patientMatches.map((p) => (
                <p key={p.id}>
                  {t("regPatient")}: {p.name} · {p.firstName} {p.lastName} · {speciesLabel(p.species)}{" "}
                  {p.breed && `· ${p.breed}`} {p.sex && `· ${sexLabels[p.sex]}`} {p.dob && `· ${p.dob}`} ·{" "}
                  {statusLabels[p.status]}
                </p>
              ))}
              <label className="flex gap-2">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                {t("regAcknowledge")}
              </label>
            </div>
          )}
          {pending.changed && (
            <p role="alert" className="text-destructive">
              {t("regChanged")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
              disabled={
                busy ||
                inputBusy ||
                pending.changed ||
                ((pending.clientMatches.length > 0 || pending.patientMatches.length > 0) && !ack)
              }
              onClick={() => void approve()}
            >
              {t("regConfirm")}
            </button>
            <button
              type="button"
              className="rounded border px-3 py-2"
              disabled={busy}
              onClick={() => void clearDraft()}
            >
              {t("regEdit")}
            </button>
            {pending.changed && (
              <button
                type="button"
                className="rounded border px-3 py-2"
                disabled={busy}
                onClick={() => void review(pending.plan)}
              >
                {t("regReviewAgain")}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
