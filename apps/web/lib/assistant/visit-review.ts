// Transparent lexical hints, independent of model output. Never insert into SOAP.
const topics = [
  /vomit|diarrh|cough|appetite|sneez|scratch|limp|блю|каш|апетит|аппетит|чух|чих|кульга|хром/iu,
  /exam|weight|temperature|abdomen|огляд|осмотр|ваг[аи]|вес|температур|жив[оі]т/iu,
  /lab|glucos|swab|protein|sodium|haemoglobin|hemoglobin|анал[іи]з|глюкоз|маз[оа]|б[іе]л[оа]|натр|гемоглоб/iu,
  /tablet|prescri|drug|drops|dose|таблет|препарат|крапл|капл|доз|признач|назнач/iu,
  /ultrasound|catheter|procedure|dressing|уз[діи]|катетер|процедур|пов['’]?яз/iu,
  /recheck|follow[- ]?up|book|call back|контрол|повтор|запис|передзвон|перезвон/iu,
];
const normalize = (s: string) => s.normalize("NFC").toLowerCase().replace(/(\d),(?=\d)/g, "$1.");
const numbers = (s: string) => s.match(/\d+(?:\.\d+)?/g) ?? [];
export function sourceReview(transcript: string, draft: string) {
  const note = normalize(draft);
  const values = new Set(numbers(note));
  const present = topics.map(pattern => pattern.test(note));
  const tokens = new Set(note.match(/[\p{L}]{3,}/gu));
  return transcript.split(/\n+|(?<=[.!?;])\s+/u).map(line => line.trim()).filter(Boolean).map(line => {
    const source = normalize(line);
    const missing = numbers(source).some(v => !values.has(v)) ||
      topics.some((pattern, i) => pattern.test(source) && (!present[i] ||
        !(source.match(/[\p{L}]{3,}/gu) ?? []).some(word => tokens.has(word))));
    return { line, missing };
  });
}

export function differentPatient(reported: string | null | undefined, selected: string) {
  return !!reported?.trim() && normalize(reported.trim()) !== normalize(selected.trim());
}

type VisitLab = { testName: string; resultValue: string | null; unit: string | null };
const numeric = (v: string) => String(Number(normalize(v)));
const units = (s: string) => normalize(s).replace(/\s/g, "").replace(/кг/g, "kg")
  .replace(/ммоль\/л/g, "mmol/l").replace(/мг\/дл/g, "mg/dl").replace(/мл/g, "ml").replace(/мг/g, "mg");
const amounts = (s: string) => Array.from(normalize(s).matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)\s*(kg|кг|mmol\/l|ммоль\/л|mg\/dl|мг\/дл|mg|мг|ml|мл)(?![\p{L}/])/gu),
  m => ({ raw: m[0], number: numeric(m[1]!), unit: units(m[2]!) }));
const glucose = /glucose|глюкоз/iu;
export function conflictingValues(transcript: string, draft: string, priorKg: string | null, labs: VisitLab[]) {
  const spoken = amounts(transcript);
  const written = amounts(draft);
  const conflicts = new Set<string>();
  for (const value of written) {
    const group = (u: string) => u === "kg" ? "weight" : u.includes("/") ? "lab" : "dose";
    const related = spoken.filter(m => group(m.unit) === group(value.unit));
    if (related.length && !related.some(m => m.number === value.number && m.unit === value.unit))
      conflicts.add(related.map(m => m.raw).join(", ") + " ↔ SOAP " + value.raw);
    if (value.unit === "kg" && priorKg && numeric(priorKg) !== value.number)
      conflicts.add(priorKg + " kg ↔ SOAP " + value.raw);
  }
  for (const lab of labs) {
    const label = lab.testName.split(":").at(-1)?.trim();
    if (!label || !lab.resultValue || !/^\d+(?:[.,]\d+)?$/.test(lab.resultValue.trim())) continue;
    for (const line of draft.split(/\n+|(?<=[.!?;])\s+/u)) {
      if (!(normalize(line).includes(normalize(label)) || (glucose.test(label) && glucose.test(line)))) continue;
      const match = amounts(line).filter(v => v.unit.includes("/"));
      if (match.length === 1 && (match[0]!.number !== numeric(lab.resultValue) || match[0]!.unit !== units(lab.unit ?? "")))
        conflicts.add(lab.testName + " " + lab.resultValue + " " + (lab.unit ?? "—") + " ↔ SOAP " + match[0]!.raw);
    }
  }
  return [...conflicts];
}
