import { describe, expect, it } from "vitest";
import { shouldSeparateDocumentIdentities } from "../document-session";

describe("document identity across turns", () => {
  it("keeps multi-document review even when earlier content is long", () => {
    expect(shouldSeparateDocumentIdentities(false, false, 1)).toBe(false);
    expect(shouldSeparateDocumentIdentities(false, false, 2)).toBe(true);
    expect(shouldSeparateDocumentIdentities(false, true, 1)).toBe(true);
    expect(shouldSeparateDocumentIdentities(true, true, 0)).toBe(true);
  });
});
