import type { VoiceCommand } from "./voice-command";

export const assistantRoutes = {
  patient: (id: string) => "/patients/" + encodeURIComponent(id),
  encounter: (id: string) => "/encounters/" + encodeURIComponent(id),
  soap: (patientId: string, appointmentId: string) =>
    "/records/new-soap/" + encodeURIComponent(patientId) + "?" + new URLSearchParams({ appointmentId }),
  schedule: (patientId: string, token?: string) => {
    const params = new URLSearchParams({ assistantPatientId: patientId });
    if (token) params.set("assistantAction", token);
    return "/schedule?" + params;
  },
  record: (patientId: string, tab: string, appointmentId?: string, token?: string) => {
    const params = new URLSearchParams({ patientId, tab, new: "1" });
    if (appointmentId) params.set("appointmentId", appointmentId);
    if (token) params.set("assistantAction", token);
    return "/records?" + params;
  },
};

export function commandRoute(command: VoiceCommand, patientId: string | null, current: string, appointmentId?: string) {
  switch (command.kind) {
    case "client_search":
      return "/clients";
    case "patient_search":
      return "/patients";
    case "schedule":
      return "/schedule";
    case "client_new":
    case "fill_client":
      return "/clients/new";
    case "patient_new":
    case "fill_patient":
      return "/patients/new";
    case "record_fill":
      return "/records";
    case "record_new": {
      const tab =
        command.record?.type === "prescription"
          ? "prescriptions"
          : command.record?.type === "vaccination"
            ? "vaccinations"
            : "procedures";
      return patientId ? assistantRoutes.record(patientId, tab, appointmentId) : "/records";
    }
    default:
      return current;
  }
}
