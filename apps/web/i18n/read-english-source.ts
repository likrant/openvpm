import { readFileSync } from "node:fs";
import en from "@/messages/en.json";
import { lookupMessage } from "./merge";

// Source-level UI contracts check the position of English copy relative to
// guards, buttons and errors. Resolve only literal catalog calls in TSX.
// Missing references stay visible, so removing or moving a label fails the test.
export function readEnglishSource(path: Parameters<typeof readFileSync>[0], encoding: "utf8") {
  const source = readFileSync(path, encoding).replace(/\r\n/g, "\n");
  if (!String(path).endsWith(".tsx")) return source;
  const namespace = /const tr = (?:await )?(?:use|get)Translations\("(\w+)"\)/.exec(source)?.[1];
  if (!namespace) return source;
  // Keep the original position of formatted messages in source-level UI checks.
  const withRichText = source.replace(/tr\.rich\("(\w+)"/g, (match, key) => {
    const text = lookupMessage(en, namespace + "." + key);
    return text === undefined ? match : "tr.rich(" + JSON.stringify(text);
  });
  return withRichText.replace(
    /(\{?)tr\("(\w+)"(?:, \{ ([^\n]*?) \})?\)(\}?)/g,
    (match, left, key, values, right, index) => {
      const text = lookupMessage(en, namespace + "." + key);
      if (text === undefined) return match;
      if (values) {
        const expressions = new Map<string, string>();
        for (const pair of values.split(/, (?=\w+: String\()/)) {
          const field = /^(\w+): String\((.*)\)$/.exec(pair);
          if (!field) return match;
          expressions.set(field[1]!, field[2]!);
        }
        const template = text.replace(/\{(\w+)\}/g, (token, name) =>
          expressions.has(name) ? "$" + "{" + expressions.get(name) + "}" : token,
        );
        return left + String.fromCharCode(96) + template + String.fromCharCode(96) + right;
      }
      if (left && right && withRichText[index - 1] !== "=") return text;
      return (left && !right ? left : "") + JSON.stringify(text) + (right && !left ? right : "");
    },
  );
}
