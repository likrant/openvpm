import { expect, it } from "vitest";
import { assistantResponseSchema, handwrittenExample, actionExample, navigationExample } from "../proposal";
import { assistantPrompt } from "../prompts/assistant";
import { evidenceExample } from "../prompts/visit-soap";
import { sourcedExample, sourcedNote } from "@/lib/scribe/source-review";

it("embeds complete validated responses and no hand-written JSON examples", () => {
  for (const [context, documents, example] of [
    ["other", true, handwrittenExample],
    ["other", false, actionExample],
    ["records", false, navigationExample],
  ] as const) {
    const prompt = assistantPrompt("uk", context, documents);
    const parsed = assistantResponseSchema.parse(example);
    expect(parsed).toEqual(example);
    expect(prompt).toContain(JSON.stringify(parsed));
    expect(prompt.replace(JSON.stringify(parsed), "")).not.toMatch(/[{[]/);
  }
  expect(assistantResponseSchema.safeParse({ ...actionExample, clinical: undefined }).success).toBe(false);
  expect(evidenceExample).toContain(JSON.stringify(sourcedNote.parse(sourcedExample)));
});
