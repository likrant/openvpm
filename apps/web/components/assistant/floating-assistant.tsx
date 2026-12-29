"use client";
import { Sparkles } from "lucide-react";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function FloatingAssistant() {
  const { data: session } = useSession();
  const t = useTranslations("floatingAssistant");
  const path = usePathname();
  if (path === "/assistant" || path.startsWith("/assistant/")) return null;
  if (session?.user?.role !== "admin" && session?.user?.role !== "veterinarian")
    return null;
  return (
    <Link
      href="/assistant"
      className="fixed bottom-4 right-4 z-40 inline-flex min-h-14 items-center gap-2 rounded-full bg-primary px-4 font-medium text-primary-foreground shadow-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary print:hidden"
    >
      <Sparkles aria-hidden="true" className="h-5 w-5" />
      {t("launcherLabel")}
    </Link>
  );
}
