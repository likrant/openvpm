"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { trpc } from "@/lib/trpc";
import { scribeDocumentLanguage } from "@/lib/scribe/language";
import { rethrowForRecorder, useScribeRecorder } from "@/lib/scribe/use-scribe-recorder";

export function useOrdinalPicker({
  type,
  labels,
  choose,
  disabled,
}: {
  type: "patient" | "slot";
  labels: string[];
  choose: (index: number) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("floatingAssistant");
  const v = useTranslations("scribeVisitScribePanel");
  const [text, setText] = useState("");
  const [snapshot, setSnapshot] = useState("");
  const mutation = trpc.scribe.transcribeSegment.useMutation();
  const recorder = useScribeRecorder({
    transcribe: async ({ clientKey: _, ...input }) => {
      try {
        return await mutation.mutateAsync({ ...input, language: scribeDocumentLanguage() });
      } catch (error) {
        rethrowForRecorder(error);
      }
    },
    onText: (part) => setText((previous) => (previous + " " + part).trim()),
  });

  return { type, labels, choose, disabled, t, v, text, setText, snapshot, setSnapshot, recorder };
}
