"use client";
import Link from "next/link";
import { PATIENT_SPECIES_OPTIONS } from "@/lib/patients/species";
import { useRegistrationReview } from "./use-registration-review";
export function RegistrationReview(props: Parameters<typeof useRegistrationReview>[0]) {
  const {
    proposal,
    onStartNew,
    inputBusy,
    recoveryOnly,
    t,
    speciesLabel,
    open,
    setOpen,
    active,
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
    draft,
    clientPatients,
    search,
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
  } = useRegistrationReview(props);
  if (recoveryOnly && !draftId && !active.data?.id) return null;
  return (
    <section
      className="space-y-3 rounded-lg border border-border bg-card p-3 text-sm"
      aria-label={t("regTitle")}
    >
      <button
        type="button"
        className="font-semibold text-primary underline"
        onClick={() => setOpen((value) => !value)}
      >
        {t("regTitle")}
      </button>
      {(open || !!draftId) && (
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {draftId && draft.isLoading && <p>{t("regLoading")}</p>}
          {draftId && (draft.error || draft.data?.status === "expired") && (
            <div>
              <p>{t("regExpired")}</p>
              <button className="underline" type="button" onClick={() => remember(null)}>
                {t("regClear")}
              </button>
            </div>
          )}
          {done && (
            <div className="space-y-2">
              <p className="font-medium">{t("regDone")}</p>
              <Link className="block underline" href={`/clients/${done.clientId}`}>
                {t("regOpenClient")}
              </Link>
              {done.patientId && (
                <Link className="block underline" href={`/patients/${done.patientId}`}>
                  {t("regOpenPatient")}
                </Link>
              )}
              <button
                type="button"
                className="underline"
                onClick={() => {
                  remember(null);
                  setClient(null);
                  setPatient(null);
                  setFirstName("");
                  setLastName("");
                  setPhone("");
                  setPetName("");
                  setSpecies("");
                  setBreed("");
                  setSex("");
                  setQuery("");
                  previousSuggestions.current = {
                    firstName: "",
                    lastName: "",
                    phone: "",
                    petName: "",
                    breed: "",
                  };
                  onStartNew();
                  setOpen(true);
                }}
              >
                {t("regStartAgain")}
              </button>
            </div>
          )}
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
          {noDraft && (
            <div className="space-y-3">
              <p className="text-muted-foreground">{t("regIntro")}</p>
              {proposal?.owner.name && (
                <p>
                  {t("regSuggestedOwner")}: {proposal.owner.name}
                </p>
              )}
              {proposal && (
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setFirstName(proposal.owner.firstName ?? "");
                    setLastName(proposal.owner.lastName ?? "");
                    setPhone(proposal.owner.phone ?? "");
                    setPetName(proposal.patient.name ?? "");
                    setBreed(proposal.patient.breed ?? "");
                  }}
                >
                  {t("regApplySuggestions")}
                </button>
              )}
              <label className="block">
                {t("regSearch")}
                <input
                  className="mt-1 w-full rounded border bg-background p-2"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {search.isPending && <p>{t("regSearching")}</p>}
              {search.error && (
                <p role="alert" className="text-destructive">
                  {search.error.message}
                </p>
              )}
              {searchResults && (
                <div className="space-y-2">
                  <p>{t("regSearchResults")}</p>
                  {searchResults.clientMatches.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="block w-full rounded border p-2 text-left"
                      onClick={() => {
                        setClient({
                          kind: "existing",
                          id: c.id,
                          label: `${c.firstName} ${c.lastName}`,
                        });
                        setPatient((current) =>
                          current?.kind === "existing" && current.clientId !== c.id ? null : current,
                        );
                      }}
                    >
                      {t("regUseClient")}: {c.firstName} {c.lastName} {c.phone && `· ${c.phone}`}
                    </button>
                  ))}
                  {searchResults.patientMatches.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="block w-full rounded border p-2 text-left"
                      onClick={() => {
                        setClient({
                          kind: "existing",
                          id: p.clientId,
                          label: `${p.firstName} ${p.lastName}`,
                        });
                        setPatient({
                          kind: "existing",
                          id: p.id,
                          clientId: p.clientId,
                          label: p.name,
                        });
                      }}
                    >
                      {t("regUsePatient")}: {p.name} · {p.firstName} {p.lastName} · {speciesLabel(p.species)}{" "}
                      {p.breed && `· ${p.breed}`} {p.sex && `· ${sexLabels[p.sex]}`} {p.dob && `· ${p.dob}`} ·{" "}
                      {statusLabels[p.status]}
                    </button>
                  ))}
                </div>
              )}
              <div className="space-y-1 rounded border p-2">
                <p>
                  {t("regClient")}:{" "}
                  {client?.kind === "existing"
                    ? client.label
                    : client?.kind === "new"
                      ? t("regNew")
                      : t("regNotChosen")}
                </p>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setClient({ kind: "new" });
                    setPatient((current) => (current?.kind === "existing" ? null : current));
                  }}
                >
                  {t("regCreateClient")}
                </button>
                {client?.kind === "new" && (
                  <div className="space-y-2">
                    <label className="block">
                      {t("regFirstName")}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        maxLength={128}
                      />
                    </label>
                    <label className="block">
                      {t("regLastName")}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        maxLength={128}
                      />
                    </label>
                    <label className="block">
                      {t("phone")}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        maxLength={32}
                      />
                    </label>
                  </div>
                )}
              </div>
              {client?.kind === "existing" && clientPatients.data && (
                <div className="space-y-1 rounded border p-2">
                  <p>{t("regOwnersPatients")}</p>
                  {clientPatients.data.length === 0 && (
                    <p className="text-muted-foreground">{t("regNoPatientsFound")}</p>
                  )}
                  {clientPatients.data.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="block w-full rounded border p-2 text-left"
                      onClick={() =>
                        setPatient({
                          kind: "existing",
                          id: p.id,
                          clientId: client.id,
                          label: p.name,
                        })
                      }
                    >
                      {t("regUsePatient")}: {p.name} · {speciesLabel(p.species)}
                    </button>
                  ))}
                </div>
              )}
              <div className="space-y-1 rounded border p-2">
                <p>
                  {t("regPatient")}:{" "}
                  {patient?.kind === "existing"
                    ? patient.label
                    : patient?.kind === "new"
                      ? t("regNew")
                      : patient?.kind === "none"
                        ? t("regNoPatient")
                        : t("regNotChosen")}
                </p>
                <div className="flex gap-3">
                  <button type="button" className="underline" onClick={() => setPatient({ kind: "new" })}>
                    {t("regCreatePatient")}
                  </button>
                  <button type="button" className="underline" onClick={() => setPatient({ kind: "none" })}>
                    {t("regNoPatient")}
                  </button>
                </div>
                {patient?.kind === "new" && (
                  <div className="space-y-2">
                    <label className="block">
                      {t("patientName")}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={petName}
                        onChange={(e) => setPetName(e.target.value)}
                        maxLength={128}
                      />
                    </label>
                    <label className="block">
                      {t("species")}
                      <select
                        aria-label={t("species")}
                        className="w-full rounded border bg-background p-1"
                        value={species}
                        onChange={(e) => setSpecies(e.target.value)}
                      >
                        <option value="">{t("regChooseSpecies")}</option>
                        {PATIENT_SPECIES_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {speciesLabel(option.value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      {t("breed")}
                      <input
                        className="w-full rounded border bg-background p-1"
                        value={breed}
                        onChange={(e) => setBreed(e.target.value)}
                        maxLength={128}
                      />
                    </label>
                    <label className="block">
                      {t("sex")}
                      <select
                        aria-label={t("sex")}
                        className="w-full rounded border bg-background p-1"
                        value={sex}
                        onChange={(e) => setSex(e.target.value)}
                      >
                        <option value="">—</option>
                        <option value="male">{t("regMale")}</option>
                        <option value="female">{t("regFemale")}</option>
                        <option value="male_neutered">{t("regMaleNeutered")}</option>
                        <option value="female_spayed">{t("regFemaleSpayed")}</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t("regAgeNotice")}</p>
              {inputBusy && <p className="text-xs text-muted-foreground">{t("regSendFirst")}</p>}
              <button
                type="button"
                className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
                disabled={busy || inputBusy}
                onClick={() => void review()}
              >
                {t("regPreview")}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
