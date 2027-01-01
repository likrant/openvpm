"use client";

import type { ReactNode } from "react";
import { defineCatalog } from "@/i18n/area-catalog";
import english from "@/messages/en/auth.json";
import { AreaMessages } from "./area-messages";

const auth = defineCatalog(
  english,
  (language) => language === "it" ? import("@/messages/it/auth.json") : import("@/messages/es-419/auth.json"),
);

export function AuthMessages({ children }: { children: ReactNode }) {
  return <AreaMessages catalog={auth}>{children}</AreaMessages>;
}
