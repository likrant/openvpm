/** Keep the same sentence numbering for generation, verification and the review UI. */
export function sourceSentences(text: string) {
  return text
    .split(/\r?\n|(?<=[.!?;])\s+|(?<=[。！？])/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

// Unicode decimal digits occur in contiguous sets of ten. Keep the original text
// for offsets and normalize only values being compared, never patient IDs.
export function numericText(text: string) {
  return text
    .replace(/\p{Nd}/gu, (digit) => {
      const code = digit.codePointAt(0)!;
      let start = code;
      while (start > 0 && /\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
      return String((code - start) % 10);
    })
    .replace(/(\d)[,٫](?=\d)/gu, "$1.");
}

// Canonicalize spelling only. Never infer units or convert clinical values.
const units = new Map([
  ["ммоль", "mmol"],
  ["мкг", "mcg"],
  ["µg", "mcg"],
  ["μg", "mcg"],
  ["мл", "ml"],
  ["кг", "kg"],
  ["kilograms", "kg"],
  ["kilogram", "kg"],
  ["мг", "mg"],
  ["г", "g"],
  ["л", "l"],
  ["дл", "dl"],
  ["см", "cm"],
  ["мм", "mm"],
]);
export function canonicalUnit(unit: string) {
  return unit
    .toLowerCase()
    .split("/")
    .map((part) => part.trim())
    .map((part) => units.get(part) ?? part)
    .join("/");
}
export function measurements(value: string) {
  const pattern =
    /(?<![\p{L}\d.,])([+-]?\d+(?:\.\d+)?)\s*(mmol|ммоль|mcg|мкг|[µμ]g|kilograms?|[km]g|[км]г|[md]l|[мд]л|[cm]m|[см]м|[glгл]|%|°[cfс])(?:\s*\/\s*(kg|кг|[mdмд]?[lл]))?(?![\p{L}/])/gu;

  return Array.from(numericText(value).toLowerCase().matchAll(pattern), ([raw, amount, unit, per]) => ({
    raw,
    value: Number(amount),
    unit: canonicalUnit(per ? unit + "/" + per : unit!),
  }));
}
