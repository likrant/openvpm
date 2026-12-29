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
import { fields, type Card } from "./model";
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
  const [title, setTitle] = useState(card.title),
    [sourceDate, setDate] = useState(""),
    [uncertainty, setUncertainty] = useState("");
  const [findings, setRows] = useState<Finding[]>(() =>
    active
      ? fields(card.input)
          .filter((f) => f.file !== null)
          .map((f) => ({
            ...empty,
            label: f.name,
            value: lab ? "" : f.quote,
            page: f.page,
          }))
      : [],
  );
  const [mode, setMode] = useState("undecided"),
    [fileId, setFile] = useState(""),
    [visit, setVisit] = useState("");
  const visits = trpc.appointments.listByPatient.useQuery(
    enabled ? { patientId, limit: 100 } : skipToken,
  );
  const options = visits.data?.filter(
    (v) =>
      v.status === "in_exam" &&
      (!card.appointmentId || card.appointmentId === v.id),
  );
  const originals = trpc.assistantDocuments.originals.useQuery(
    enabled && mode === "reference" ? { patientId } : skipToken,
  );
  const appointmentId = card.appointmentId || visit || undefined;
  const selected = originals.data?.find((f) => f.id === fileId);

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
            destination: lab ? "lab_results" : "medical_record",
            title,
            sourceDate,
            findings,
            uncertainty,
          },
          use:
            mode === "reference"
              ? { disposition: mode, fileId: selected?.id }
              : { disposition: mode, artifactId },
        })
      : undefined;
  return {
    active,
    lab,
    file,
    mode,
    setMode,
    fileId,
    setFile,
    selected,
    originals: originals.data,
    options,
    visit: appointmentId ?? "",
    setVisit,
    title,
    setTitle,
    sourceDate,
    setDate,
    uncertainty,
    setUncertainty,
    findings,
    change: (i: number, patch: Partial<Finding>) =>
      setRows(findings.map((row, j) => (i === j ? { ...row, ...patch } : row))),
    add: () => setRows([...findings, empty]),
    remove: (i: number) => setRows(findings.filter((_, j) => i !== j)),
    reset: () => {
      setVisit("");
      setFile("");
      setMode("undecided");
    },
    command: parsed?.success ? parsed.data : undefined,
  };
}
