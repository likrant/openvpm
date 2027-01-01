"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { setLanguage, setPortalLanguage } from "@/i18n/actions";
import { isLanguage } from "@/i18n/area-config";
import { saveLanguage } from "@/i18n/saved-language";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";

export function LanguageSwitcher({ compact = false, scope = "staff" }: { compact?: boolean; scope?: "staff" | "portal" } = {}) {
  const t = useTranslations("common.language");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<string>(locale);

  useEffect(() => {
    setReady(true);
    setSelected(locale);
  }, [locale]);

  function onChange(next: string) {
    const previous = selected;
    setSelected(next);
    startTransition(async () => {
      try {
        await (scope === "portal" ? setPortalLanguage(next) : setLanguage(next));
        if (scope === "staff" && isLanguage(next)) saveLanguage(next);
        router.refresh();
      } catch {
        setSelected(previous);
      }
    });
  }

  return (
    <label className={compact ? "flex items-center gap-2 p-2" : "mt-6 flex items-center justify-center gap-2"}>
      <span className={compact ? "sr-only" : "text-sm text-muted-foreground"}>
        {t("label")}
      </span>
      <select
        value={selected}
        disabled={!ready || pending}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
      >
        {SUPPORTED_LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {t(language)}
          </option>
        ))}
      </select>
    </label>
  );
}
