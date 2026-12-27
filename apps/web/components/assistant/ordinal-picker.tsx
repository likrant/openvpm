"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { scribeRolloutEnabled } from "@/lib/scribe/availability";
import { scribeDocumentLanguage } from "@/lib/scribe/language";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";
import { ordinalIndex } from "@/lib/assistant/ordinal";

export function OrdinalPicker({ type, labels, choose, disabled }: {
  type: "patient" | "slot"; labels: string[]; choose: (index: number) => void; disabled?: boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const v = useTranslations("scribeVisitScribePanel");
  const [text, setText] = useState("");
  const [snapshot, setSnapshot] = useState("");
  const mutation = trpc.scribe.transcribeSegment.useMutation();
  const recorder = useScribeRecorder({
    transcribe: async ({ clientKey: _, ...input }) => {
      try { return await mutation.mutateAsync({ ...input, language: scribeDocumentLanguage() }); }
      catch (error) { rethrowForRecorder(error); }
    },
    onText: part => setText(previous => (previous + " " + part).trim()),
  });
  if (!scribeRolloutEnabled() || !labels.length) return null;
  const index = snapshot === JSON.stringify(labels) ? ordinalIndex(text, type, labels.length) : -1;
  return <div className="space-y-1">
    {recorder.busy ? <button type="button" onClick={recorder.stop}>{t("stop")}</button> :
      <button type="button" className="underline" disabled={disabled} onClick={() => {
        if (!window.confirm(t("consent"))) return;
        recorder.reset(); setText(""); setSnapshot(JSON.stringify(labels)); void recorder.start();
      }}>{v("sayNumber")}</button>}
    {recorder.error && <p role="alert">{recorder.error}</p>}
    {!recorder.busy && !recorder.error && !!text && (index < 0 ?
      <p role="alert">{v("repeatChoice")}</p> :
      <button type="button" className="block rounded border p-2" disabled={disabled} onClick={() => {
        if (snapshot !== JSON.stringify(labels)) return;
        setText(""); choose(index);
      }}>{v("confirmChoice")} · {labels[index]}</button>)}
  </div>;
}
