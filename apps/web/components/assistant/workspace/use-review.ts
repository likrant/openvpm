import { useClinical } from "./use-clinical";
import { clinicalKind, isClinical } from "@/lib/assistant/clinical";
import { isImport, isImportKind } from "@/lib/assistant/import-command";
import { useImportReview } from "./use-import-review";
import { useState, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { PATIENT_SPECIES } from "@/lib/patients/species";
import type { Command } from "@/server/assistant-action-handlers";
import {
  canConfirm,
  suggestions,
  searchQueries,
  type Card,
  type Preview,
} from "./model";
import type { Workspace } from "./use-workspace";
import { useSchedule } from "./use-schedule";

export function useReview(m: Workspace, card: Card, expanded = false) {
  const lookup = card.kind === "client.find" || card.kind === "patient.find";
  const [open, setOpen] = useState(lookup || expanded),
    [ack, setAck] = useState(false);
  const patientSearch =
    clinicalKind(card.kind) ||
    isImportKind(card) ||
    card.kind === "patient.find" ||
    card.kind === "patient.update" ||
    card.kind.startsWith("appointment.");
  const boundOwner =
    card.kind === "patient.create" || card.kind === "client.update"
      ? card.clientId
      : null;
  const boundPatient = patientSearch ? card.patientId : null;
  const [variants] = useState(() => (lookup ? searchQueries(card.input) : []));
  const [chosen, setSelection] = useState(""),
    [query, setQuery] = useState(variants[0] ?? "");
  const selection = boundOwner ?? boundPatient ?? chosen;
  const defaults = m.query.data?.defaults;
  const ownerId =
    card.kind === "patient.find" && !defaults?.patientId
      ? (defaults?.clientId ?? undefined)
      : undefined;
  const suggestion = patientSearch ? defaults?.patientId : defaults?.clientId;
  const schedule = useSchedule(card, selection, open);
  const clinical = useClinical(card, selection, open, m.query.data);
  const document = useImportReview(m, card, selection, open);
  const reserve = trpc.assistantActions.reserveImport.useMutation(),
    utils = trpc.useUtils();
  const [preview, setPreview] = useState<Preview>();
  useEffect(() => {
    if (!preview) return;
    const timeout = setTimeout(
      () => {
        setAck(false);
        setPreview(undefined);
      },
      Math.max(0, preview.until - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [preview]);
  const [values, setValues] = useState(() => ({
    firstName: "",
    lastName: "",
    phone: "",
    name: "",
    species: "",
    breed: "",
    ...suggestions(card.input)?.registration,
  }));
  const search = trpc.assistantRegistration.search.useMutation();
  const { mutate } = search;
  useEffect(() => {
    if (variants.length) mutate({ queries: variants, ownerId });
  }, [variants, mutate, ownerId]);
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
      case "soap.prepare":
      case "soap.update":
      case "prescription.create":
        return clinical.command;
      case "document.attach":
      case "laboratory.import":
        return document.command;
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
      const approval = {
        ...preview.ticket,
        reviewed: true as const,
        acknowledgeMatches: ack,
      };
      if (
        isImport(preview.command) &&
        preview.command.use.disposition === "attach"
      )
        await reserve.mutateAsync(approval);
      await confirm.mutateAsync(approval);
      setPreview(undefined);
      setOpen(false);
      setAck(false);
      if (
        preview.command.kind === "appointment.create" ||
        preview.command.kind === "appointment.start"
      )
        await utils.appointments.invalidate();
      if (isClinical(preview.command))
        await Promise.all([
          utils.records.invalidate(),
          utils.encounters.invalidate(),
        ]);
      if (isImport(preview.command))
        await Promise.all([
          utils.assistantDocuments.reports.invalidate(),
          utils.assistantDocuments.originals.invalidate(),
        ]);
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
    clinical,
    document,
    setSelection: (id: string) => {
      clinical.select("");
      document.reset();
      schedule.choose("");
      setSelection(id);
    },
    query,
    changeQuery: (q: string) => {
      clinical.select("");
      document.reset();
      setQuery(q);
      schedule.choose("");
      setSelection("");
      search.reset();
    },
    lookup,
    choose: (id: string) => {
      const command: Command = patientSearch
        ? { kind: "patient.find", patientId: id }
        : { kind: "client.find", clientId: id };
      void m.run(async () => {
        const check = await stage.mutateAsync({
          ...ref,
          command,
          expectedStatus: card.status,
          threadRevision: m.query.data?.revision,
        });
        await confirm.mutateAsync({
          ...check.ticket,
          reviewed: true,
          acknowledgeMatches: false,
        });
      });
    },
    ownerId,
    search: () => mutate({ query, ownerId }),
    results: search.variables?.ownerId === ownerId ? search.data : undefined,
    searching: search.isPending,
    failed: search.isError,
  };
}
