import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("locale resolution stays outside layouts", () => {
  // The fork resolves the staff and portal cookies in i18n/request.ts.
  it.each(["app/layout.tsx", "app/(auth)/login/layout.tsx"])(
    "%s does not look at the request",
    (file) => {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/next\/headers/);
      if (file !== "app/layout.tsx") expect(source).not.toMatch(/async function|await /);
    },
  );
});
