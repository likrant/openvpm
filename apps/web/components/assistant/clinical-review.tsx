"use client";

import { actionProgress, progressEvent } from "@/lib/assistant/action-progress";
import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { actionTarget, clinicalActionSchema, type ClinicalAction } from "@/lib/assistant/clinical-actions";

export function ClinicalReview({ items, examReady, busy, patient, onOpen, scope }: {
  items: ClinicalAction[];
  busy: boolean;
  examReady: boolean;
  patient: string | null;
  scope: string;
  onOpen: (action: ClinicalAction, key: string) => boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const fields = useTranslations("appPortalTokenPetsPetId");
  const [cards, setCards] = useState(items);
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(n => n + 1);
    window.addEventListener(progressEvent, update);
    return () => window.removeEventListener(progressEvent, update);
  }, []);
  return <section className="space-y-2 text-sm" aria-label={t("regReview")}>
    <p>{t("reviewOnly")}</p>
    {cards.map((card, index) => {
      const target = actionTarget(card);
      const key = scope + "/" + index;
      const progress = actionProgress(key);
      const done = progress === "saved";
      return <fieldset key={index} className="space-y-2 rounded-md border p-3" disabled={busy || done || !target}>
        <legend className="px-1 font-semibold">{card.status !== "cancelled" && t(card.kind) + " · "}{t(card.status === "uncertain" ? "uncertainAction" : card.status)}</legend>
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
        {progress && <p role="status">{t(progress === "saved" ? "actionSaved" : progress === "failed" ? "actionFailed" : "openedForReview")}</p>}
        {!done && patient && target && target !== "schedule" && !examReady && <p role="status">{t("examRequired")}</p>}
        {!done && target && <button type="button"
          className="underline disabled:opacity-50" disabled={!patient || !card.name.trim() || (target !== "schedule" && !examReady)}
          onClick={() => {
            const parsed = clinicalActionSchema.safeParse(card);
            if (parsed.success && onOpen(parsed.data, key)) refresh(n => n + 1);
          }}>{patient ? (target === "schedule" ? t("visitNew") : t("openRecord")) : t("regUsePatient")}</button>}
      </fieldset>;
    })}
  </section>;
}
