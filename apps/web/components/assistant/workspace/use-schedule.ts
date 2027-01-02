import { useState } from "react";
import { skipToken } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import type { Command } from "@/server/assistant-action-handlers";
import { visitDurations } from "@/lib/assistant/plan";
import { suggestions, type Card } from "./model";

export function useSchedule(card: Card, selection: string, open: boolean) {
  const booking = card.kind === "appointment.create";
  const starting = card.kind === "appointment.start";
  const draft = suggestions(card.input)?.booking;
  const [date, setDate] = useState(draft?.date ?? "");
  const [durationMinutes, setDuration] = useState<number>(
    visitDurations.find((min) => min === draft?.durationMinutes) ?? 30,
  );
  const [locationId, setLocation] = useState("");
  const [choice, choose] = useState("");
  const enabled = open && !!selection;
  const locations = trpc.appointments.listLocations.useQuery(undefined, {
    enabled: enabled && booking,
  });
  const calendar = trpc.appointments.calendarSettings.useQuery(undefined, {
    enabled: enabled && (booking || starting),
  });
  const slots = trpc.appointments.availableSlots.useQuery(
    enabled && booking && date && locationId
      ? { date, durationMinutes, locationId }
      : skipToken,
  );
  const visits = trpc.appointments.listByPatient.useQuery(
    enabled && starting ? { patientId: selection, limit: 100 } : skipToken,
  );
  const options = visits.data?.filter(
    (v) =>
      (!card.appointmentId || card.appointmentId === v.id) &&
      ["scheduled", "confirmed", "checked_in"].includes(v.status),
  );
  const available = slots.data?.filter((s) => s.start.getTime() > Date.now());
  const slot = available?.find((s) => s.start.toISOString() === choice);
  const visit = options?.find((v) => v.id === choice);
  const timezone = calendar.data?.timezone;
  const command: Command | undefined =
    !timezone || !enabled
      ? undefined
      : booking && slot
        ? {
            kind: "appointment.create",
            patientId: selection,
            date,
            locationId,
            durationMinutes,
            startTime: slot.start.toISOString(),
            endTime: slot.end.toISOString(),
          }
        : starting && visit
          ? {
              kind: "appointment.start",
              patientId: selection,
              appointmentId: visit.id,
              status: visit.status === "checked_in" ? "in_exam" : "checked_in",
            }
          : undefined;
  return {
    booking,
    starting,
    locations: locations.data,
    options,
    available,
    timezone,
    choice,
    choose,
    date,
    locationId,
    durationMinutes,
    command,
    changeLocation: (id: string) => {
      choose("");
      setLocation(id);
    },
    changeDate: (day: string) => {
      choose("");
      setDate(day);
    },
    changeDuration: (minutes: number) => {
      choose("");
      setDuration(minutes);
    },
    loading:
      slots.isFetching ||
      visits.isFetching ||
      calendar.isFetching ||
      locations.isFetching,
    failed:
      slots.isError || visits.isError || calendar.isError || locations.isError,
  };
}
export function localTime(date: Date | string, timezone: string) {
  return new Date(date).toLocaleString(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
}
