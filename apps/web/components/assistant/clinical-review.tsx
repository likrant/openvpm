"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { actionTarget, clinicalActionSchema, type ClinicalAction } from "@/lib/assistant/clinical-actions";

export function ClinicalReview({ items, busy, patient, onOpen }: {
  items: ClinicalAction[];
  busy: boolean;
  patient: string | null;
  onOpen: (action: ClinicalAction) => boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const fields = useTranslations("appPortalTokenPetsPetId");
  const [cards, setCards] = useState(items);
  const [opened, setOpened] = useState<number[]>([]);
  return <section className="space-y-2 text-sm" aria-label={t("regReview")}>
    <p>{t("reviewOnly")}</p>
    {cards.map((card, index) => {
      const target = actionTarget(card);
      const done = opened.includes(index);
      return <fieldset key={index} className="space-y-2 rounded-md border p-3" disabled={busy || done || !target}>
        <legend className="px-1 font-semibold">{t(card.kind)} · {t(card.status === "uncertain" ? "uncertainAction" : card.status)}</legend>
        <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-2">{card.quote}</blockquote>
        {(["name", "dosage", "frequency"] as const).map(field =>
          field !== "name" && card.kind !== "prescription" ? null :
          <label key={field} className="block">{field === "name" ? t("displayName") : fields(field)}
            <input className="block w-full rounded border bg-background p-1" value={card[field] ?? ""}
              maxLength={field === "name" ? 255 : 128}
              onChange={event => {
                const value = event.currentTarget.value;
                setCards(old => old.map((item, i) => i === index ? { ...item, [field]: value } : item));
              }} />
          </label>)}
        {done ? <p role="status">{t("openedForReview")}</p> : target && <button type="button"
          className="underline disabled:opacity-50" disabled={!patient || !card.name.trim()}
          onClick={() => {
            const parsed = clinicalActionSchema.safeParse(card);
            if (parsed.success && onOpen(parsed.data)) setOpened(old => [...old, index]);
          }}>{patient ? (target === "schedule" ? t("visitNew") : t("openRecord")) : t("regUsePatient")}</button>}
      </fieldset>;
    })}
  </section>;
}
