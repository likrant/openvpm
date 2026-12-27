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
