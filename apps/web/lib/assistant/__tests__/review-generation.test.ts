import { expect, it, vi } from "vitest";
import { z } from "zod";
import { reviewGeneration } from "../review-generation";

it("regenerates malformed output once before auditing the replacement", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce({ output: {}, usage: {} })
    .mockResolvedValueOnce({ output: { value: "٢٫٠" }, usage: {} });
  const verify = vi.fn().mockResolvedValue({ supported: [true], usage: {} });
  const result = await reviewGeneration(
    "test",
    generate,
    (raw) => z.object({ value: z.string() }).parse(raw),
    () => false,
    verify,
  );
  expect(result.value.value).toBe("٢٫٠");
  expect(generate.mock.calls).toEqual([[false], [true]]);
  expect(verify).toHaveBeenCalledTimes(1);
});

it("does not retry transport errors", async () => {
  const generate = vi.fn().mockRejectedValue(new Error("offline"));
  await expect(
    reviewGeneration(
      "test",
      generate,
      (x) => x,
      () => false,
      vi.fn(),
    ),
  ).rejects.toThrow("offline");
  expect(generate).toHaveBeenCalledTimes(1);
});
