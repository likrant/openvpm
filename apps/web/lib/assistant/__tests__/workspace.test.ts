import { expect, it } from "vitest";
import { z } from "zod";
import { changeReview, affectedTasks, workspacePayload } from "../workspace";

it("revokes approval on edits and protects in-flight and completed work", () => {
  expect(
    changeReview({ revision: 2, status: "approved" }, "edit"),
  ).toMatchObject({ revision: 3, status: "draft", approvedRevision: null });
  for (const status of ["executing", "reconciling", "completed"] as const)
    expect(() => changeReview({ revision: 1, status }, "invalidate")).toThrow();
});
it("invalidates only descendants, once per task", () => {
  expect(
    affectedTasks(
      "a",
      ["ab", "ac", "bd", "cd", "ef"].map((edge) => ({
        taskId: edge.charAt(1),
        dependsOnTaskId: edge.charAt(0),
      })),
    ),
  ).toEqual(["b", "c", "d"]);
});
it("checks size in bytes and validates the handler schema", () => {
  expect(() => workspacePayload(z.string(), "я".repeat(300000))).toThrow();
  expect(() => workspacePayload(z.number(), "1")).toThrow();
});
