type VisitReference = { appointmentId: string; patientId: string; expires: number };
export function canResume(ref: VisitReference, appointment: { id: string; patientId: string | null; status: string }, now: number) {
  return ref.expires > now && appointment.id === ref.appointmentId && appointment.patientId === ref.patientId &&
    ["checked_in", "in_exam"].includes(appointment.status);
}
