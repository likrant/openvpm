import type { Language } from "@/i18n/config";
import en from "@/messages/en/root.json";
import es from "@/messages/es-419/root.json";
import it from "@/messages/it/root.json";
import { withEnglish } from "@/i18n/area-catalog";
import type { MessageTree } from "@/i18n/merge";

// Project upstream root strings into the namespaces used by the full UI.
export function rootMessages(language: Language, base: MessageTree): MessageTree {
  if (language === "uk" || language === "ro") return base;
  const text = withEnglish(en, language === "it" ? it : language === "es-419" ? es : en);
  const common = base.common as MessageTree;
  return {
    ...base,
    common: { ...common, skipToContent: text.skipToContent,
      language: { ...(common.language as MessageTree), label: text.language } },
    errors: { ...(base.errors as MessageTree), title: text.errorTitle,
      description: text.errorDescription, tryAgain: text.errorTryAgain },
    notFound: { ...(base.notFound as MessageTree), title: text.notFoundTitle,
      description: text.notFoundDescription, dashboard: text.notFoundDashboard },
  };
}
