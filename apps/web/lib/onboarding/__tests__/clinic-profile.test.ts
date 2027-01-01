import { describe, expect, it } from "vitest";
import {
  CLINIC_MODEL_OPTIONS,
  FIRST_GOAL_OPTIONS,
  SELF_HOST_GOAL,
  firstDayTasks,
  onboardingIntentForGoal,
} from "../clinic-profile";

import messagesEn from "@/messages/en.json";
import messagesUk from "@/messages/uk.json";
import messagesRo from "@/messages/ro.json";
import messagesEs from "@/messages/es-419.json";
import messagesIt from "@/messages/it.json";

describe("clinic onboarding profile", () => {
  it.each([messagesEn, messagesUk, messagesRo, messagesEs, messagesIt])(
    "provides labels for every clinic model, goal and task in catalog %#",
    ({ onboardingClinicIntentBuilder: labels }) => {
      for (const { value: model } of CLINIC_MODEL_OPTIONS) {
        expect(labels.models[model]).toBeTruthy();
        for (const { value: goal } of [...FIRST_GOAL_OPTIONS, SELF_HOST_GOAL]) {
          expect(labels.goals[goal]).toBeTruthy();
          for (const key of firstDayTasks(model, goal)) {
            expect(labels.tasks[key]).toBeTruthy();
          }
        }
      }
    },
  );
  it("keeps every first-day choice stable and coarse", () => {
    expect(CLINIC_MODEL_OPTIONS.map((option) => option.value)).toEqual([
      "companion",
      "mobile",
      "equine",
      "specialty",
      "shelter",
      "exploring",
    ]);
    expect(FIRST_GOAL_OPTIONS.map((option) => option.value)).toEqual([
      "run_visit",
      "import_records",
      "start_fresh",
      "explore_sample",
    ]);
  });

  it("maps outcomes onto the existing safe adoption paths", () => {
    expect(onboardingIntentForGoal("run_visit")).toBe("alongside");
    expect(onboardingIntentForGoal("start_fresh")).toBe("alongside");
    expect(onboardingIntentForGoal("import_records")).toBe("replace");
    expect(onboardingIntentForGoal("explore_sample")).toBe("explore");
    expect(onboardingIntentForGoal("self_host")).toBe("self_host");
  });

  it("uses migration tasks when migration is the chosen first value", () => {
    expect(firstDayTasks("equine", "import_records")).toEqual([
      "exportData",
      "counts",
      "chart",
      "planVisit",
    ]);
  });

  it("uses honest care-model tasks for a field practice", () => {
    expect(firstDayTasks("mobile", "run_visit")).toEqual([
      "houseCall",
      "clientPatient",
      "phone",
      "fieldHandoff",
    ]);
  });
});
