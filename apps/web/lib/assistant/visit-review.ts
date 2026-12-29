import { sourceSentences, numericText, measurements, canonicalUnit } from "./clinical-context";
const normalize = (text: string) => numericText(text.normalize("NFC").toLowerCase());
// A difference marks a line for human review, never a clinical conclusion.
export function sourceReview(transcript: string, draft: string) {
  const note = normalize(draft);
  return sourceSentences(transcript).map((line) => ({ line, missing: !note.includes(normalize(line)) }));
}

export function differentPatient(reported: string | null | undefined, selected: string) {
  return !!reported?.trim() && normalize(reported.trim()) !== normalize(selected.trim());
}

type VisitLab = { testName: string; resultValue: string | null; unit: string | null };
const numeric = (v: string) => Number(numericText(v));
export function conflictingValues(
  transcript: string,
  draft: string,
  priorKg: string | null,
  labs: VisitLab[],
) {
  const spoken = measurements(transcript);
  const written = measurements(draft);
  const conflicts = new Set<string>();
  const group = (u: string) => (u.includes("/") ? "ratio" : ["mg", "mcg", "ml"].includes(u) ? "dose" : u);
  for (const value of written) {
    const related = spoken.filter((m) => group(m.unit) === group(value.unit));
    if (related.length && !related.some((m) => m.value === value.value && m.unit === value.unit))
      conflicts.add(related.map((m) => m.raw).join(", ") + " ↔ SOAP " + value.raw);
    if (value.unit === "kg" && priorKg && numeric(priorKg) !== value.value)
      conflicts.add(priorKg + " kg ↔ SOAP " + value.raw);
  }
  const lines = sourceSentences(draft).map((line) => ({ text: normalize(line), values: measurements(line) }));
  for (const lab of labs) {
    const label = lab.testName.split(":").at(-1)?.trim();
    if (!label || !lab.resultValue || !/^[-+]?\d+(?:\.\d+)?$/.test(normalize(lab.resultValue.trim())))
      continue;
    for (const { text, values } of lines) {
      if (!text.includes(normalize(label))) continue;
      const match = values.filter((v) => v.unit === canonicalUnit(lab.unit ?? "") || v.unit.includes("/"));
      if (
        match.length === 1 &&
        (match[0]!.value !== numeric(lab.resultValue) || match[0]!.unit !== canonicalUnit(lab.unit ?? ""))
      )
        conflicts.add(
          lab.testName + " " + lab.resultValue + " " + (lab.unit ?? "—") + " ↔ SOAP " + match[0]!.raw,
        );
    }
  }
  return [...conflicts];
}
