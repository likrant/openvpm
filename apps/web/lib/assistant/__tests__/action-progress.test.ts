import { afterEach, expect, it, vi } from "vitest";
import { startAction, reportAction, actionProgress } from "../action-progress";

afterEach(() => vi.unstubAllGlobals());

it("persists native outcomes only for the chosen patient and form", () => {
  const values = new Map<string,string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("sessionStorage", {
    setItem: (k: string, v: string) => values.set(k, v),
    getItem: (k: string) => values.get(k) ?? null,
    removeItem: (k: string) => values.delete(k),
  });
  const token = startAction("turn/1", "patient", "schedule");
  reportAction(token, "other", "schedule", "saved");
  reportAction(token, "patient", "procedures", "saved");
  expect(actionProgress("turn/1")).toBe("opened");
  reportAction(token, "patient", "schedule", "failed");
  expect(actionProgress("turn/1")).toBe("failed");
  const second = startAction("turn/1", "patient", "schedule");
  reportAction(second, "patient", "schedule", "saved");
  reportAction(token, "patient", "schedule", "failed");
  expect(actionProgress("turn/1")).toBe("saved");
  expect(startAction("turn/1", "patient", "schedule")).toBeNull();
});
