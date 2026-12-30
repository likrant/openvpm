import { sourceSentences as transcriptSpans } from "../assistant/clinical-context";
import { z } from "zod";
import {
  soapDraftSchema,
  SOAP_DRAFT_EXAMPLE,
  SoapDraftUnavailableError,
} from "@/lib/ai/soap-draft";

export { transcriptSpans };
export const sourcedNote = z
  .object({
    note: soapDraftSchema,
    evidence: z
      .array(
        z
          .object({
            section: soapDraftSchema.keyof(),
            quote: z.number().int().positive(),
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
export const sourcedExample = {
  note: SOAP_DRAFT_EXAMPLE,
  evidence: soapDraftSchema
    .keyof()
    .options.map((section) => ({ section, quote: 1 })),
} satisfies z.infer<typeof sourcedNote>;

/** Bind evidence to existing line numbers. Only the model judges its meaning. */
export function reviewNote(raw: unknown, transcript: string) {
  const parsed = sourcedNote.safeParse(raw);
  if (!parsed.success) throw new SoapDraftUnavailableError();
  const { note, evidence } = parsed.data;
  const count = transcriptSpans(transcript).length;
  const filled = soapDraftSchema
    .keyof()
    .options.filter((section) => note[section].trim());
  if (
    !filled.length ||
    evidence.some((item) => item.quote > count) ||
    filled.some((section) => !evidence.some((item) => item.section === section))
  ) {
    throw new SoapDraftUnavailableError();
  }
  return parsed.data;
}
