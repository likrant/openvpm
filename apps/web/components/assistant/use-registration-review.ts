"use client";
import { useReviewDraft } from "./use-review-draft";
import { skipToken } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { notifyAssistantPatientSelected } from "@/lib/assistant/voice-handoff";
import { registrationPlanSchema, mergeSuggestion, type RegistrationPlan } from "@/lib/assistant/registration";
import type { AssistantProposal } from "@/lib/assistant/proposal";

type ClientChoice = { kind: "new" } | { kind: "existing"; id: string; label: string } | null;
type PatientChoice =
  | { kind: "new" }
  | { kind: "none" }
  | { kind: "existing"; id: string; clientId: string; label: string }
  | null;

export function useRegistrationReview({
  proposal,
  userId,
  onDraftActive,
  onStartNew,
  inputBusy,
  recoveryOnly = false,
}: {
  recoveryOnly?: boolean;
  proposal: AssistantProposal | null;
  userId: string;
  onDraftActive: (active: boolean) => void;
  onStartNew: () => void;
  inputBusy: boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const speciesLabel = useTranslations("species");
  const [open, setOpen] = useState(false);
  const active = trpc.assistantRegistration.active.useQuery(undefined, {
    retry: false,
  });
  const { draftId, remember, storageLoaded } = useReviewDraft(
    `assistant-registration-draft:${userId}`,
    active.data?.id,
  );
  const [client, setClient] = useState<ClientChoice>(null);
  const [patient, setPatient] = useState<PatientChoice>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [petName, setPetName] = useState("");
  const [species, setSpecies] = useState("");
  const [breed, setBreed] = useState("");
  const [sex, setSex] = useState("");
  const previousSuggestions = useRef({
    firstName: "",
    lastName: "",
    phone: "",
    petName: "",
    breed: "",
  });
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");

  const utils = trpc.useUtils();

  const stage = trpc.assistantRegistration.preview.useMutation();
  const confirm = trpc.assistantRegistration.confirm.useMutation();
  const discard = trpc.assistantRegistration.discard.useMutation();
  const draft = trpc.assistantRegistration.getDraft.useQuery(draftId ? { id: draftId } : skipToken, {
    retry: false,
  });
  const clientPatients = trpc.forms.clientPatients.useQuery(
    client?.kind === "existing" ? { clientId: client.id } : skipToken,
    { enabled: !draftId, retry: false },
  );
  const search = trpc.assistantRegistration.search.useMutation();
  const searchMutate = search.mutate;
  useEffect(() => {
    if (!recoveryOnly && debounced.length >= 2 && !draftId) searchMutate({ query: debounced });
  }, [debounced, draftId, searchMutate, recoveryOnly]);
  const searchResults =
    search.variables?.query === debounced && debounced.length >= 2 ? search.data : undefined;
  const busy = stage.isPending || confirm.isPending || discard.isPending;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    onDraftActive(Boolean(draftId) && draft.data?.status !== "completed" && draft.data?.status !== "expired");
  }, [draftId, draft.data?.status, onDraftActive]);
  useEffect(() => {
    if (recoveryOnly || !proposal || draftId) return;
    const previous = previousSuggestions.current;
    const next = {
      firstName: proposal.owner.firstName ?? "",
      lastName: proposal.owner.lastName ?? "",
      phone: proposal.owner.phone ?? "",
      petName: proposal.patient.name ?? "",
      breed: proposal.patient.breed ?? "",
    };
    setFirstName((value) => mergeSuggestion(value, previous.firstName, next.firstName));
    setLastName((value) => mergeSuggestion(value, previous.lastName, next.lastName));
    setPhone((value) => mergeSuggestion(value, previous.phone, next.phone));
    setPetName((value) => mergeSuggestion(value, previous.petName, next.petName));
    setBreed((value) => mergeSuggestion(value, previous.breed, next.breed));
    previousSuggestions.current = next;
    setQuery((value) => value || proposal.owner.name || proposal.patient.name || "");
  }, [proposal, draftId, recoveryOnly]);

  async function review(plan?: RegistrationPlan) {
    setError("");
    const raw = plan ?? {
      client:
        client?.kind === "new"
          ? { kind: "new", firstName, lastName, phone }
          : client?.kind === "existing"
            ? { kind: "existing", id: client.id }
            : null,
      patient:
        patient?.kind === "new"
          ? {
              kind: "new",
              name: petName,
              species,
              breed,
              ...(sex ? { sex } : {}),
            }
          : patient?.kind === "existing"
            ? { kind: "existing", id: patient.id }
            : patient?.kind === "none"
              ? { kind: "none" }
              : null,
    };
    const parsed = registrationPlanSchema.safeParse(raw);
    if (!parsed.success) {
      setError(t("regRequired"));
      return;
    }
    try {
      const result = await stage.mutateAsync(parsed.data);
      setAck(false);
      remember(result.id);
      await utils.assistantRegistration.active.invalidate();
      setOpen(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("regError"));
    }
  }
  async function clearDraft() {
    if (!draftId) return;
    setError("");
    try {
      const result = await discard.mutateAsync({ id: draftId });
      if (result.status === "completed") {
        await draft.refetch();
        return;
      }
      await utils.assistantRegistration.active.invalidate();
      remember(null);
      setAck(false);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("regError"));
    }
  }
  async function approve() {
    if (!draftId) return;
    setError("");
    try {
      const result = await confirm.mutateAsync({
        id: draftId,
        acknowledgeMatches: ack,
      });
      if (result.patientId) notifyAssistantPatientSelected(result.patientId);
      await utils.assistantRegistration.active.invalidate();
      await draft.refetch();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("regError"));
      await draft.refetch();
    }
  }
  const pending = draft.data?.status === "pending" ? draft.data : null;
  const done = draft.data?.status === "completed" ? draft.data : null;
  const noDraft = !draftId && storageLoaded;
  const statusLabels = {
    active: t("regActive"),
    inactive: t("regInactive"),
    deceased: t("regDeceased"),
  };
  const sexLabels = {
    male: t("regMale"),
    female: t("regFemale"),
    male_neutered: t("regMaleNeutered"),
    female_spayed: t("regFemaleSpayed"),
  };

  return {
    proposal,
    onStartNew,
    inputBusy,
    recoveryOnly,
    t,
    speciesLabel,
    open,
    setOpen,
    active: { data: active.data },
    draftId,
    remember,
    client,
    setClient,
    patient,
    setPatient,
    firstName,
    setFirstName,
    lastName,
    setLastName,
    phone,
    setPhone,
    petName,
    setPetName,
    species,
    setSpecies,
    breed,
    setBreed,
    sex,
    setSex,
    previousSuggestions,
    query,
    setQuery,
    ack,
    setAck,
    error,
    draft: { data: draft.data, error: draft.error, isLoading: draft.isLoading },
    clientPatients: { data: clientPatients.data },
    search: { error: search.error, isPending: search.isPending },
    searchResults,
    busy,
    review,
    clearDraft,
    approve,
    pending,
    done,
    noDraft,
    statusLabels,
    sexLabels,
  };
}
