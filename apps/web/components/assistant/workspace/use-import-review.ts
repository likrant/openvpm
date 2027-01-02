import { useState } from "react";
import { useLocale } from "next-intl";
import { skipToken } from "@tanstack/react-query";
import { scribeLanguageForTag } from "@/lib/scribe/language";
import { trpc } from "@/lib/trpc";
import {
  importCommand,
  isImportKind,
  type ImportCommand,
} from "@/lib/assistant/import-command";
import { fields, suggestions, type Card } from "./model";
import type { Workspace } from "./use-workspace";

type Finding = ImportCommand["plan"]["findings"][number];
const empty = { label: "", value: "", unit: "", reference: "", page: null };
export function useImportReview(
  m: Workspace,
  card: Card,
  patientId: string,
  open: boolean,
) {
  const language = scribeLanguageForTag(useLocale());
  const lab = card.kind === "laboratory.import";
  const active = isImportKind(card);
  const enabled = active && open && !!patientId;
  const artifactId =
    m.query.data?.sources.find(
      (s) =>
        s.taskId === card.id &&
        s.taskRevision === card.revision &&
        s.artifactId,
    )?.artifactId ?? undefined;
  const file = m.files.find((f) => f.id === artifactId);
  const draft = suggestions(card.input)?.document;
  const [title, setTitle] = useState(draft?.title ?? card.title),
    [summary, setSummary] = useState(draft?.summary ?? ""),
    [sourceDate, setDate] = useState(draft?.sourceDate ?? ""),
    [uncertainty, setUncertainty] = useState("");
  const [findings, setRows] = useState<Finding[]>(
    () =>
      draft?.findings ??
      (active
        ? fields(card.input)
            .filter((f) => f.file !== null)
            .map((f) => ({
              ...empty,
              label: f.name,
              value: lab ? "" : f.quote,
              page: f.page,
            }))
        : []),
  );
  const [clinicVisit, setClinicVisit] = useState<string>();
  const [visit, setVisit] = useState("");
  const visits = trpc.appointments.listByPatient.useQuery(
    enabled ? { patientId, limit: 100 } : skipToken,
  );
  const options = visits.data?.filter(
    (v) =>
      v.status === "in_exam" &&
      (!card.appointmentId || card.appointmentId === v.id),
  );
  const appointmentId = card.appointmentId || visit || undefined;
  const clinic = !!appointmentId && appointmentId === clinicVisit;
  const parsed =
    enabled &&
    (!appointmentId || options?.some((v) => v.id === appointmentId)) &&
    (!artifactId || file)
      ? importCommand.safeParse({
          kind: card.kind,
          plan: {
            patientId,
            appointmentId,
            language,
            ...(lab ? { labOrigin: clinic ? "clinic" : "external" } : {}),
            destination: lab ? "lab_results" : "medical_record",
            title,
            sourceDate,
            summary: summary.trim() || undefined,
            findings,
            uncertainty,
          },
          use: artifactId
            ? { disposition: "attach", artifactId }
            : { disposition: "extract_only" },
        })
      : undefined;
  return {
    active,
    lab,
    file,
    clinic,
    chooseClinic: (value: boolean) =>
      setClinicVisit(value ? appointmentId : undefined),
    fixedVisit: !!card.appointmentId,
    options,
    visit: appointmentId ?? "",
    setVisit: (id: string) => {
      setClinicVisit(undefined);
      setVisit(id);
    },
    title,
    setTitle,
    summary,
    setSummary,
    sourceDate,
    setDate,
    uncertainty,
    setUncertainty,
    findings,
    initialCount: draft?.findings.length ?? 0,
    change: (i: number, patch: Partial<Finding>) =>
      setRows(findings.map((row, j) => (i === j ? { ...row, ...patch } : row))),
    add: () => setRows([...findings, empty]),
    remove: (i: number) => setRows(findings.filter((_, j) => i !== j)),
    reset: () => {
      setClinicVisit(undefined);
      setVisit("");
    },
    command: parsed?.success ? parsed.data : undefined,
  };
}
