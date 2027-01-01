"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale, useMessages } from "next-intl";
import type { Catalog } from "@/i18n/area-catalog";
import { isLanguage } from "@/i18n/area-config";
import { IntlProvider } from "./intl-provider";

type Props = { catalog: Catalog; children: ReactNode };

export function AreaMessages({ catalog, children }: Props) {
  const language = useLocale();
  const inherited = useMessages();
  const [loaded, setLoaded] = useState<{ language: string; catalog: Catalog; messages: Catalog["english"] }>();
  useEffect(() => {
    if (!isLanguage(language) || language === "en") return;
    let active = true;
    void catalog.load(language).then(messages => {
      if (active) setLoaded({ language, catalog, messages });
    });
    return () => { active = false; };
  }, [catalog, language]);
  // Update messages without remounting a sign-in form while the user is typing.
  const own = language === "en" ? catalog.english
    : loaded?.language === language && loaded.catalog === catalog ? loaded.messages : {};
  return (
    <IntlProvider locale={language} messages={{ ...inherited, ...own }}>
      {children}
    </IntlProvider>
  );
}
