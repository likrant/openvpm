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
