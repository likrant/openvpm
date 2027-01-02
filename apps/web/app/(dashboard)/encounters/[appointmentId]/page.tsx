"use client";

import { useParams } from "next/navigation";
import { EncounterWorkspace } from "@/components/encounters/encounter-workspace";

export default function EncounterWorkspacePage() {
  const { appointmentId } = useParams<{ appointmentId: string }>();
  return <EncounterWorkspace appointmentId={appointmentId} />;
}
