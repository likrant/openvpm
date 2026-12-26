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


describe("unfinished document review", () => {
  it("reports an editable or durable draft, but not a finished or expired one", async () => {
    const { documentReviewNeedsAttention } = await import("../document-session");
    expect(documentReviewNeedsAttention(false, null)).toBe(false);
    expect(documentReviewNeedsAttention(true, null)).toBe(true);
    expect(documentReviewNeedsAttention(false, "draft", undefined)).toBe(true);
    expect(documentReviewNeedsAttention(false, "draft", "pending")).toBe(true);
    expect(documentReviewNeedsAttention(true, "draft", "completed")).toBe(false);
    expect(documentReviewNeedsAttention(true, "draft", "expired")).toBe(false);
  });
});
