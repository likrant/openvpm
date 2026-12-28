import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { PATIENT_SPECIES } from "@/lib/patients/species";
import type { Command } from "@/server/assistant-action-handlers";
import { canConfirm, type Card, type Preview } from "./model";
import type { Workspace } from "./use-workspace";
import { useSchedule } from "./use-schedule";

export function useReview(m: Workspace, card: Card) {
  const [open, setOpen] = useState(false),
    [ack, setAck] = useState(false);
  const patientSearch =
    card.kind === "patient.find" ||
    card.kind === "patient.update" ||
    card.kind.startsWith("appointment.");
  const boundOwner =
    card.kind === "patient.create" || card.kind === "client.update"
      ? card.clientId
      : null;
  const boundPatient = patientSearch ? card.patientId : null;
  const [chosen, setSelection] = useState(""),
    [query, setQuery] = useState("");
  const selection = boundOwner ?? boundPatient ?? chosen;
  const defaults = m.query.data?.defaults;
  const suggestion = patientSearch ? defaults?.patientId : defaults?.clientId;
  const schedule = useSchedule(card, selection, open);
  const [preview, setPreview] = useState<Preview>();
  const [values, setValues] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    name: "",
    species: "",
    breed: "",
  });
  const search = trpc.assistantRegistration.search.useMutation();
  const stage = trpc.assistantActions.preview.useMutation(),
    confirm = trpc.assistantActions.confirm.useMutation();
  const ref = {
    threadId: m.threadId,
    taskId: card.id,
    revision: card.revision,
  };
  const set = (key: keyof typeof values, value: string) =>
    setValues({ ...values, [key]: value });
  function build(): Command | undefined {
    switch (card.kind) {
      case "appointment.create":
      case "appointment.start":
        return schedule.command;
      case "client.update": {
        const { firstName, lastName, phone } = values;
        if (!selection || ![firstName, lastName, phone].some((v) => v.trim()))
          return;
        return {
          kind: card.kind,
          clientId: selection,
          values: {
            ...(firstName.trim() ? { firstName } : {}),
            ...(lastName.trim() ? { lastName } : {}),
            ...(phone.trim() ? { phone } : {}),
          },
        };
      }
      case "patient.update": {
        const { name, breed } = values;
        const species = PATIENT_SPECIES.find((s) => s === values.species);
        if (!selection || (!name.trim() && !breed.trim() && !species)) return;
        return {
          kind: card.kind,
          patientId: selection,
          values: {
            ...(name.trim() ? { name } : {}),
            ...(breed.trim() ? { breed } : {}),
            ...(species ? { species } : {}),
          },
        };
      }
      case "client.find":
        return selection ? { kind: card.kind, clientId: selection } : undefined;
      case "patient.find":
        return selection
          ? { kind: card.kind, patientId: selection }
          : undefined;
      case "client.create":
        return values.firstName.trim() && values.lastName.trim()
          ? {
              kind: card.kind,
              values: {
                firstName: values.firstName,
                lastName: values.lastName,
                phone: values.phone || undefined,
              },
            }
          : undefined;
      case "patient.create": {
        const species = PATIENT_SPECIES.find((s) => s === values.species);
        return selection && species && values.name.trim()
          ? {
              kind: card.kind,
              values: {
                clientId: selection,
                species,
                name: values.name,
                breed: values.breed || undefined,
              },
            }
          : undefined;
      }
    }
  }
  const command = build();
  function review() {
    if (!command) return;
    void m.run(async () => {
      setAck(false);
      setPreview(
        await stage.mutateAsync({
          ...ref,
          command,
          expectedStatus: card.status,
          threadRevision: m.query.data?.revision,
        }),
      );
    });
  }
  const ready = canConfirm(card, preview, ack);
  function approve() {
    if (!ready || !preview) return;
    void m.run(async () => {
      try {
        await confirm.mutateAsync({
          ...preview.ticket,
          reviewed: true,
          acknowledgeMatches: ack,
        });
      } finally {
        setPreview(undefined);
        setOpen(false);
        setAck(false);
      }
    });
  }
  return {
    values,
    set,
    open,
    setOpen,
    ack,
    setAck,
    preview,
    edit: () => {
      setPreview(undefined);
      setAck(false);
    },
    ready,
    approve,
    review,
    valid: !!command,
    selection,
    suggestion,
    boundOwner,
    boundPatient,
    patientSearch,
    schedule,
    setSelection: (id: string) => {
      schedule.choose("");
      setSelection(id);
    },
    query,
    changeQuery: (q: string) => {
      setQuery(q);
      schedule.choose("");
      setSelection("");
      search.reset();
    },
    search: () => search.mutate({ query }),
    results: search.data,
    searching: search.isPending,
    failed: search.isError,
  };
}
