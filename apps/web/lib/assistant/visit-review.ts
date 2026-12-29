import { sourceSentences, numericText } from "./clinical-context";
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
const numeric = (v: string) => String(Number(normalize(v)));
const units = (s: string) =>
  normalize(s)
    .replace(/\s/g, "")
    .replace(/кг/g, "kg")
    .replace(/ммоль\/л/g, "mmol/l")
    .replace(/мг\/дл/g, "mg/dl")
    .replace(/мл/g, "ml")
    .replace(/мг/g, "mg");
const amounts = (s: string) =>
  Array.from(
    normalize(s).matchAll(
      /(?<![\d.,])(\d+(?:\.\d+)?)\s*(kg|кг|mmol\/l|ммоль\/л|mg\/dl|мг\/дл|mg|мг|ml|мл)(?![\p{L}/])/gu,
    ),
    (m) => ({ raw: m[0], number: numeric(m[1]!), unit: units(m[2]!) }),
  );
export function conflictingValues(
  transcript: string,
  draft: string,
  priorKg: string | null,
  labs: VisitLab[],
) {
  const spoken = amounts(transcript);
  const written = amounts(draft);
  const conflicts = new Set<string>();
  for (const value of written) {
    const group = (u: string) => (u === "kg" ? "weight" : u.includes("/") ? "lab" : "dose");
    const related = spoken.filter((m) => group(m.unit) === group(value.unit));
    if (related.length && !related.some((m) => m.number === value.number && m.unit === value.unit))
      conflicts.add(related.map((m) => m.raw).join(", ") + " ↔ SOAP " + value.raw);
    if (value.unit === "kg" && priorKg && numeric(priorKg) !== value.number)
      conflicts.add(priorKg + " kg ↔ SOAP " + value.raw);
  }
  for (const lab of labs) {
    const label = lab.testName.split(":").at(-1)?.trim();
    if (!label || !lab.resultValue || !/^\d+(?:[.,]\d+)?$/.test(lab.resultValue.trim())) continue;
    for (const line of sourceSentences(draft)) {
      if (!normalize(line).includes(normalize(label))) continue;
      const match = amounts(line).filter((v) => v.unit.includes("/"));
      if (
        match.length === 1 &&
        (match[0]!.number !== numeric(lab.resultValue) || match[0]!.unit !== units(lab.unit ?? ""))
      )
        conflicts.add(
          lab.testName + " " + lab.resultValue + " " + (lab.unit ?? "—") + " ↔ SOAP " + match[0]!.raw,
        );
    }
  }
  return [...conflicts];
}
