"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";

import { useState } from "react";
import { useVoiceCommand } from "@/lib/assistant/voice-handoff";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Search, Plus, PawPrint, GitMerge } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/common/empty-state";
import { TableSkeleton } from "@/components/common/loading";
import { PATIENT_SEARCH_MAX_LENGTH } from "@/lib/patients/policy";
import {
  PATIENT_SPECIES_EMOJI,
  PATIENT_SPECIES_OPTIONS,
  type PatientSpecies,
} from "@/lib/patients/species";

const speciesEmoji: Record<string, string> = PATIENT_SPECIES_EMOJI;

type SpeciesFilter = "" | PatientSpecies;

function getSpeciesOptionsLabels(tr: ReturnType<typeof useTranslations<"patients">>) {
  const speciesOptions: Array<{ value: SpeciesFilter; label: string }> = [
    { value: "", label: tr("labelAllSpecies") },
    ...PATIENT_SPECIES_OPTIONS,
  ];
  return speciesOptions;
}

function canManagePatientsRole(role?: string | null): boolean {
  return (
    role === "admin" ||
    role === "veterinarian" ||
    role === "technician" ||
    role === "front_desk"
  );
}

export default function PatientsPage() {
  const sexLabel = useTranslations("patientSex");
  const formatSex = (sex: string | null) => {
    if (!sex) return "—";
    const key = sex as Parameters<typeof sexLabel>[0];
    return sexLabel.has(key) ? sexLabel(key) : sex;
  };
  const speciesLabel = useTranslations("species");
  const tr = useTranslations("patients");
  const speciesOptions = getSpeciesOptionsLabels(tr);
  const router = useRouter();
  const { data: session } = useSession();
  const [search, setSearch] = useState("");
  const [species, setSpecies] = useState<SpeciesFilter>("");
  const [sexGroup, setSexGroup] = useState<"" | "male" | "female">("");
  useVoiceCommand(["patient_search"], command => {
    setSearch(command.query ?? ""); setSpecies(command.species ?? "");
    setSexGroup(command.sex?.startsWith("male") ? "male" : command.sex?.startsWith("female") ? "female" : "");
  });
  const trimmedSearch = search.trim();
  const hasSearch = trimmedSearch.length > 0;
  const hasFilters = hasSearch || Boolean(species) || Boolean(sexGroup);
  const canManagePatients = canManagePatientsRole(session?.user?.role);
  const canReviewDuplicates = session?.user?.role === "admin";

  const { data, isLoading, error } = trpc.patients.list.useQuery({
    search: hasSearch ? trimmedSearch : undefined,
    species: species || undefined,
    sexGroup: sexGroup || undefined,
    limit: 25,
    offset: 0,
  });
  const patientsMissing = !isLoading && !error && !data;

  return (
    <div>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-semibold">{tr("patients")}</h2>
          <p className="text-sm text-muted-foreground">
            {tr("managePatientRecords")}
          </p>
        </div>
        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
          {canReviewDuplicates ? (
            <Button
              variant="outline"
              onClick={() => router.push("/patients/duplicates")}
              className="h-11 w-full sm:h-10 sm:w-auto"
            >
              <GitMerge className="mr-2 h-4 w-4" />
              {tr("reviewDuplicates")}
            </Button>
          ) : null}
          {canManagePatients && (
            <Button
              onClick={() => router.push("/patients/new")}
              className="h-11 w-full sm:h-10 sm:w-auto"
            >
              <Plus className="mr-2 h-4 w-4" />
              {tr("newPatient")}
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="relative w-full min-w-0 sm:max-w-sm sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={tr("searchPatientsOrOwners")}
            value={search}
            maxLength={PATIENT_SEARCH_MAX_LENGTH}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 pl-9 sm:h-10"
          />
        </div>
        <select
          value={species}
          onChange={(e) => setSpecies(e.target.value as SpeciesFilter)}
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10 sm:w-auto"
        >
          {speciesOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.value ? speciesLabel(opt.value) : opt.label}
            </option>
          ))}
        </select>
        <select aria-label={tr("voiceSexFilter")} value={sexGroup} onChange={event => setSexGroup(event.target.value as typeof sexGroup)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:h-10 sm:w-auto">
          <option value="">{tr("voiceAllSexes")}</option><option value="male">{tr("voiceMale")}</option><option value="female">{tr("voiceFemale")}</option>
        </select>
        {data && (
          <p className="text-sm text-muted-foreground sm:shrink-0">
            {tr("totalCount", { count: data.total })}
          </p>
        )}
      </div>

      {error || patientsMissing ? (
        <div className="mt-6 rounded-lg border border-destructive bg-destructive/10 p-4 text-sm text-destructive">
          {error?.message ?? tr("unableToLoadPatientsPleaseRetry")}
        </div>
      ) : isLoading ? (
        <TableSkeleton rows={8} cols={5} />
      ) : data && data.items.length > 0 ? (
        <>
          <div className="mt-6 space-y-3 sm:hidden">
            {data.items.map((patient) => {
              const ownerName =
                patient.clientFirstName && patient.clientLastName
                  ? `${patient.clientFirstName} ${patient.clientLastName}`
                  : "Owner not listed";

              return (
                <button
                  key={patient.id}
                  type="button"
                  onClick={() => router.push(`/patients/${patient.id}`)}
                  aria-label={tr("openPatient", { name: String(patient.name) })}
                  className="min-h-11 w-full min-w-0 overflow-hidden rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-muted/30 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                >
                  <span className="flex min-w-0 items-start justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-semibold text-foreground">
                      <span className="mr-1.5" aria-hidden="true">
                        {speciesEmoji[patient.species ?? "other"] ?? "🐾"}
                      </span>
                      {patient.name}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2 py-1 text-xs font-medium ${
                        patient.status === "active"
                          ? "bg-emerald-100 text-emerald-700"
                          : patient.status === "deceased"
                            ? "bg-gray-100 text-gray-600"
                            : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {patient.status === "deceased" ? tr("statusDeceased") : patient.status === "inactive" ? tr("statusInactive") : patient.status && patient.status !== "active" ? patient.status : tr("statusActive")}
                    </span>
                  </span>
                  <span className="mt-2 block min-w-0 space-y-1 text-sm text-muted-foreground">
                    <span className="block truncate">
                      {[patient.breed, patient.species && speciesLabel.has(patient.species) ? speciesLabel(patient.species as PatientSpecies) : patient.species]
                        .filter(Boolean)
                        .join(" · ") || tr("breedAndSpeciesNotListed")}
                    </span>
                    <span className="block truncate">{tr("owner")} {ownerName}</span>
                    <span className="block text-xs">
                      {tr("sex")} {formatSex(patient.sex)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-6 hidden overflow-x-auto rounded-lg border border-border sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    {tr("name")}
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    {tr("breed")}
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    {tr("owner2")}
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    {tr("sex2")}
                  </th>
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                    {tr("status")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((patient) => (
                  <tr
                    key={patient.id}
                    onClick={() => router.push(`/patients/${patient.id}`)}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-4 py-3 font-medium">
                      <span className="mr-1.5">
                        {speciesEmoji[patient.species ?? "other"] ??
                          "\uD83D\uDC3E"}
                      </span>
                      <Link
                        href={`/patients/${patient.id}`}
                        onClick={(event) => event.stopPropagation()}
                        className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        {patient.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {patient.breed || "\u2014"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {patient.clientFirstName && patient.clientLastName
                        ? `${patient.clientFirstName} ${patient.clientLastName}`
                        : "\u2014"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {formatSex(patient.sex)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                          patient.status === "active"
                            ? "bg-emerald-100 text-emerald-700"
                            : patient.status === "deceased"
                              ? "bg-gray-100 text-gray-600"
                              : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {patient.status === "deceased" ? tr("statusDeceased") : patient.status === "inactive" ? tr("statusInactive") : patient.status && patient.status !== "active" ? patient.status : tr("statusActive")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <EmptyState
          className="mt-6"
          icon={PawPrint}
          title={
            hasFilters ? tr("noPatientsMatchYourFilters") : tr("noPatientsYet")
          }
          description={
            hasFilters
              ? tr("clearTheSearchOrSpeciesFilterTo")
              : tr("createAPatientRecordOnceTheOwner")
          }
          action={
            !hasFilters && canManagePatients
              ? {
                  label: tr("addYourFirstPatient"),
                  onClick: () => router.push("/patients/new"),
                  icon: Plus,
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
