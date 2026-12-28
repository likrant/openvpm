import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { PATIENT_SPECIES } from "@/lib/patients/species";
import type { Command } from "@/server/assistant-action-handlers";
import { canConfirm, type Card, type Preview } from "./model";
import type { Workspace } from "./use-workspace";

export function useReview(m: Workspace, card: Card) {
  const [open, setOpen] = useState(false),
    [ack, setAck] = useState(false);
  const [selection, setSelection] = useState(""),
    [query, setQuery] = useState("");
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
    setSelection,
    query,
    changeQuery: (q: string) => {
      setQuery(q);
      setSelection("");
      search.reset();
    },
    search: () => search.mutate({ query }),
    results: search.data,
    searching: search.isPending,
    failed: search.isError,
  };
}
