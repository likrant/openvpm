import type { OnboardingIntent } from "@/lib/onboarding/intent";

export const CLINIC_MODELS = [
  "companion",
  "mobile",
  "equine",
  "specialty",
  "shelter",
  "exploring",
] as const;

export type ClinicModel = (typeof CLINIC_MODELS)[number];

export const DEFAULT_CLINIC_MODEL: ClinicModel = "companion";

export const FIRST_GOALS = [
  "run_visit",
  "import_records",
  "start_fresh",
  "explore_sample",
  "self_host",
] as const;

export type FirstGoal = (typeof FIRST_GOALS)[number];

export const DEFAULT_FIRST_GOAL: FirstGoal = "run_visit";

export type ClinicModelOption = {
  value: ClinicModel;
  label: string;
  shortLabel: string;
  tone: "emerald" | "coral" | "lavender" | "blue" | "rose" | "amber";
  readiness: "pilot" | "design_partner" | "explore";
};

export const CLINIC_MODEL_OPTIONS: readonly ClinicModelOption[] = [
  {
    value: "companion",
    label: "Companion animal clinic",
    shortLabel: "Companion animal",
    tone: "emerald",
    readiness: "pilot",
  },
  {
    value: "mobile",
    label: "Mobile or house-call practice",
    shortLabel: "Mobile or house-call",
    tone: "coral",
    readiness: "design_partner",
  },
  {
    value: "equine",
    label: "Equine or farm practice",
    shortLabel: "Equine or farm",
    tone: "lavender",
    readiness: "design_partner",
  },
  {
    value: "specialty",
    label: "Specialty or wellness",
    shortLabel: "Specialty or wellness",
    tone: "blue",
    readiness: "design_partner",
  },
  {
    value: "shelter",
    label: "Shelter or nonprofit",
    shortLabel: "Shelter or nonprofit",
    tone: "rose",
    readiness: "design_partner",
  },
  {
    value: "exploring",
    label: "I’m exploring",
    shortLabel: "Exploring",
    tone: "amber",
    readiness: "explore",
  },
];

export type FirstGoalOption = {
  value: FirstGoal;
  label: string;
  onboardingIntent: OnboardingIntent;
};

export const FIRST_GOAL_OPTIONS: readonly FirstGoalOption[] = [
  {
    value: "run_visit",
    label: "Run one real visit",
    onboardingIntent: "alongside",
  },
  {
    value: "import_records",
    label: "Bring records from my current PIMS",
    onboardingIntent: "replace",
  },
  {
    value: "start_fresh",
    label: "Start fresh",
    onboardingIntent: "alongside",
  },
  {
    value: "explore_sample",
    label: "Explore with sample data",
    onboardingIntent: "explore",
  },
];

export const SELF_HOST_GOAL: FirstGoalOption = {
  value: "self_host",
  label: "Evaluate self-hosting",
  onboardingIntent: "self_host",
};

export function onboardingIntentForGoal(goal: FirstGoal): OnboardingIntent {
  if (goal === "self_host") return "self_host";
  return (
    FIRST_GOAL_OPTIONS.find((option) => option.value === goal)
      ?.onboardingIntent ?? "alongside"
  );
}

type FirstDayTask = keyof typeof import("@/messages/en.json").onboardingClinicIntentBuilder.tasks;

const MODEL_FIRST_DAY_TASKS: Record<ClinicModel, readonly FirstDayTask[]> = {
  companion: [
    "schedule",
    "client",
    "visit",
    "clientHandoff",
  ],
  mobile: [
    "houseCall",
    "clientPatient",
    "phone",
    "fieldHandoff",
  ],
  equine: [
    "farmCall",
    "location",
    "lowRisk",
    "fieldReview",
  ],
  specialty: [
    "consult",
    "history",
    "specialty",
    "followUp",
  ],
  shelter: [
    "intake",
    "animal",
    "handoff",
    "access",
  ],
  exploring: [
    "sample",
    "timeline",
    "walkthrough",
    "customize",
  ],
};

const GOAL_FIRST_DAY_TASKS: Partial<Record<FirstGoal, readonly FirstDayTask[]>> = {
  import_records: [
    "exportData",
    "counts",
    "chart",
    "planVisit",
  ],
  start_fresh: [
    "basics",
    "client",
    "book",
    "clientHandoff",
  ],
  explore_sample: [
    "sample",
    "schedule",
    "timeline",
    "customize",
  ],
  self_host: [
    "deployment",
    "workspace",
    "ownership",
    "workflow",
  ],
};

export function firstDayTasks(
  model: ClinicModel,
  goal: FirstGoal,
): readonly FirstDayTask[] {
  return GOAL_FIRST_DAY_TASKS[goal] ?? MODEL_FIRST_DAY_TASKS[model];
}

export function clinicModelOption(value: ClinicModel): ClinicModelOption {
  return (
    CLINIC_MODEL_OPTIONS.find((option) => option.value === value) ??
    CLINIC_MODEL_OPTIONS[0]!
  );
}
