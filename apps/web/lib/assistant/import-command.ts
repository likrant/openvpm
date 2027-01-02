import { z } from "zod";
import {
  documentImportPlanSchema,
  documentImportBaseSchema,
  hasDocumentValues,
} from "./document-import";

export const documentKinds = ["document.attach", "laboratory.import"] as const;
export const importCommand = z
  .object({
    kind: z.enum(documentKinds),
    plan: documentImportBaseSchema.omit({ original: true }),
    use: z.discriminatedUnion("disposition", [
      z
        .object({
          disposition: z.literal("extract_only"),
          artifactId: z.string().uuid().optional(),
        })
        .strict(),
      z
        .object({
          disposition: z.literal("attach"),
          artifactId: z.string().uuid(),
        })
        .strict(),
      z
        .object({
          disposition: z.literal("reference"),
          fileId: z.string().uuid(),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(({ kind, plan, use }) => {
    if (kind !== "laboratory.import" && plan.labOrigin) return false;
    if ((kind === "laboratory.import") !== (plan.destination === "lab_results"))
      return false;
    if (
      kind === "laboratory.import" &&
      (!hasDocumentValues(plan) || plan.findings.some((row) => !row.value))
    )
      return false;
    if (
      !plan.findings.length &&
      !plan.uncertainty &&
      kind === "document.attach" &&
      use.disposition !== "extract_only"
    )
      return true;
    return documentImportPlanSchema.safeParse(plan).success;
  });
export type ImportCommand = z.infer<typeof importCommand>;
export function isImportKind(c: { kind: string }) {
  return c.kind === "document.attach" || c.kind === "laboratory.import";
}
export function isImport(c: { kind: string }): c is ImportCommand {
  return isImportKind(c) && "use" in c && "plan" in c;
}
