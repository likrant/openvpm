import { rootMessages } from "@/components/i18n/language-provider";
import en from "../messages/en.json";
import es419 from "../messages/es-419.json";
import it from "../messages/it.json";
import ro from "../messages/ro.json";
import uk from "../messages/uk.json";
import { DEFAULT_LANGUAGE, type Language } from "./config";
import { deepMergeMessages, type MessageTree } from "./merge";

const CATALOGS: Record<Language, MessageTree> = {
  en,
  "es-419": rootMessages("es-419", es419),
  it: rootMessages("it", it),
  uk,
  ro,
};

const mergedCatalogs = new Map<Language, MessageTree>();

/** English under the target catalog, so a missing translation still renders. */
export function messagesFor(
  language: Language,
  onMissing?: (path: string) => void,
): MessageTree {
  if (language === DEFAULT_LANGUAGE) return CATALOGS.en;
  // Diagnostics must still run for every explicit coverage check.
  if (onMissing) return deepMergeMessages(CATALOGS.en, CATALOGS[language], onMissing);
  let messages = mergedCatalogs.get(language);
  if (!messages) {
    messages = deepMergeMessages(CATALOGS.en, CATALOGS[language]);
    mergedCatalogs.set(language, messages);
  }
  return messages;
}

export function englishMessages(): MessageTree {
  return CATALOGS.en;
}
