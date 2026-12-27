import { useTranslations } from "next-intl";
import { displaySexKey, displaySpeciesKey, missingFieldParts } from "@/lib/assistant/display";
import { documentDestination, proposedActions } from "@/lib/assistant/proposal";
import type { AssistantChatTurn } from "@/lib/assistant/chat-history";

export function useTurnFormatter() {
  const t = useTranslations("floatingAssistant");
  const speciesLabel = useTranslations("species");
  function formatTurn(turn: AssistantChatTurn): string {
    const p = turn.proposal;
    const speciesKey = p.patient.species ? displaySpeciesKey(p.patient.species) : null;
    const sexKey = p.patient.sex ? displaySexKey(p.patient.sex) : null;
    const species =
      speciesKey && speciesLabel.has(speciesKey as never)
        ? speciesLabel(speciesKey as never)
        : p.patient.species;
    const sex = sexKey ? t(sexKey) : p.patient.sex;
    const fieldLabels = {
      name: t("displayName"),
      firstName: t("displayFirstName"),
      lastName: t("displayLastName"),
      phone: t("phone"),
      email: t("displayEmail"),
      address: t("displayAddress"),
      city: t("displayCity"),
      species: t("species"),
      breed: t("breed"),
      sex: t("sex"),
      age: t("age"),
      dob: t("displayDob"),
      color: t("displayColor"),
      microchip: t("displayMicrochip"),
    };
    const missingLabel = (value: string) => {
      const parts = missingFieldParts(value);
      return parts
        ? `${parts.entity === "client" ? t("ownerName") : t("patientName")} — ${fieldLabels[parts.field]}`
        : value;
    };
    const entries = [
      [t("ownerName"), p.owner.name],
      [t("phone"), p.owner.phone],
      [t("patientName"), p.patient.name],
      [t("species"), species],
      [t("breed"), p.patient.breed],
      [t("sex"), sex],
      [t("age"), p.patient.age],
    ].filter((entry): entry is [string, string] => Boolean(entry[1]));
    const actionLabels = {
      "client.find": t("actionFindClient"),
      "patient.find": t("actionFindPatient"),
      "client.create": t("actionClient"),
      "patient.create": t("actionPatient"),
      "visit.note": t("actionNote"),
    };
    const actions = proposedActions(p.requestedActions).map(
      (action) => `${t("proposedAction")}: ${actionLabels[action.id]}`,
    );
    const destinationLabels = {
      lab_results: t("labResults"),
      medical_record: t("medicalRecord"),
      unclassified: t("unclassified"),
    };
    const documents = p.documents
      .map((document) => ({
        ...document,
        destination: documentDestination(document.type),
      }))
      .flatMap((d) => [
        `${t("documentNumber")} ${d.fileNumber}: ${d.title} — ${t("destination")}: ${destinationLabels[d.destination]}`,
        ...(d.ownerName ? [`${t("ownerName")}: ${d.ownerName}`] : []),
        ...(d.patientName ? [`${t("patientName")}: ${d.patientName}`] : []),
        ...(d.sourceDate ? [`${t("documentSourceDate")}: ${d.sourceDate}`] : []),
        ...d.findings.map((f) =>
          [f.label, f.value, f.unit, f.reference, f.page ? `${t("docPage")} ${f.page}` : null]
            .filter(Boolean)
            .join(" · "),
        ),
        ...d.uncertainty.map((v) => `${t("uncertain")}: ${v}`),
      ]);
    const summary = [
      p.navigation && p.navigation.kind !== "none" ? t("voiceCommandRecognized") : p.reply,
      ...(turn.identityReviewRequired ? [t("multipleDocumentsWarning")] : []),
      ...(turn.documentCoverageIncomplete ? [t("documentCoverageWarning")] : []),
      ...actions,
      ...documents,
      ...entries.map(([key, value]) => `${key}: ${value}`),
      ...p.missing.map((v) => `${t("missing")}: ${missingLabel(v)}`),
      ...p.uncertainty.map((v) => `${t("uncertain")}: ${v}`),
    ].join("\n");
    return summary;
  }
  return formatTurn;
}
