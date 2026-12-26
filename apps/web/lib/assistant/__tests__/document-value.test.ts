import { expect, it } from "vitest";
import { replacementValue } from "../document-import";
it("requires a single replacement or an explicit rejected alternative", () => {
  expect(replacementValue("5.2, not 52")).toBe("5.2");
  expect(replacementValue("5,2, а не 52")).toBe("5,2");
  expect(replacementValue("5.2 or 52")).toBeNull();
});
