// Only interpret a standalone ordinal in the context of an explicit picker.
const forms = [
  ["first","перший","першу","перша","першого","первый","первую","первого"],
  ["second","другий","друга","другу","другого","второй","второго","вторую"],
  ["third","третій","третю","третього","третий","третью"],
  ["fourth","четвертий","четвертого","четвертый"],
  ["fifth","п’ятий","п'ятий","пятый"],
];
export function ordinalIndex(text: string, type: "patient" | "slot", size: number) {
  const match = /^(?:the )?(\S+?)(?: (.+))?$/u.exec(text.trim().toLowerCase().replace(/[.!]$/u, ""));
  if (!match) return -1;
  const noun = match[2];
  const allowed = type === "patient" ? /^(?:patient|pet|пацієнт|пацієнта|пациент|пациента)$/u :
    /^(?:(?:free|available) )?(?:slot|time)|^(?:вільний |свободный )?(?:час|слот|время)$/u;
  if (noun && noun.match(allowed)?.[0] !== noun) return -1;
  const token = match[1]!;
  const index = /^[1-9]\d?$/.test(token) ? Number(token) - 1 : forms.findIndex(values => values.includes(token));
  return index >= 0 && index < size ? index : -1;
}
