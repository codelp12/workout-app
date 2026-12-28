// Phase 1 entities (SPEC §4) as zod schemas: the shapes that sync between the
// clients and the server (§3.2). The server's Drizzle tables in
// apps/server/src/schema.ts mirror these field for field.
import { z } from "zod";

export const WEIGHT_UNITS = ["lb", "kg"] as const;
export const DISTANCE_UNITS = ["mi", "km"] as const;
export const ELEVATION_UNITS = ["ft", "m"] as const;
export const MODALITIES = ["lift", "run", "climb", "mobility"] as const;
export const DIET_PHASES = ["cut", "maintain", "bulk"] as const;
/** Shared body-region list for exercise stress tags and pain flags (§4, §5.5). */
export const STRESS_TAGS = [
  "neck",
  "shoulder",
  "elbow",
  "wrist",
  "fingers",
  "upper_back",
  "low_back",
  "hip",
  "knee",
  "shin",
  "ankle_foot",
] as const;
export const PROGRESSION_MODELS = ["e1rm_rir", "double_progression"] as const;
export const MECHANICS = ["compound", "isolation"] as const;
export const INTENSITY_CLASSES = ["heavy", "moderate", "light"] as const;
export const INTENTS = ["key", "support", "recovery"] as const;
export const WEEK_TYPES = ["loading", "deload", "taper", "test"] as const;
export const DAY_SLOTS = ["am", "pm"] as const;
export const PLANNED_STATUSES = [
  "planned",
  "done",
  "skipped",
  "moved",
] as const;
export const PLANNED_ITEM_KINDS = [
  "exercise",
  "run_segment",
  "climb_block",
] as const;
export const OVERRIDE_KINDS = [
  "move",
  "trim",
  "swap",
  "add",
  "combine",
  "drop",
  "provisional_week",
] as const;
export const ASCENT_STYLES = ["flash", "onsight", "send", "attempt"] as const;
export const PROJECT_STATUSES = ["active", "sent", "dropped"] as const;
export const MEDIA_KINDS = ["image", "video"] as const;
export const CLIMB_DISCIPLINES = ["boulder", "route"] as const;
export const PROBLEM_REPORT_STATUSES = ["new", "filed"] as const;
export const CHECKLIST_KINDS = ["warmup", "stretch"] as const;
export const SORENESS_REGIONS = [
  "legs",
  "upperPush",
  "upperPull",
  "forearmsFingers",
] as const;
export const SUGGESTION_ACTIONS = ["accepted", "overridden"] as const;
/**
 * What a `fitness_state` row measures. Climbing grades are per scale, stored
 * as the grade's index on it (V0 = 0, 5.6 = 0).
 */
export const FITNESS_METRICS = [
  "e1rm",
  "limit_grade_boulder",
  "limit_grade_route",
  "volume_grade_boulder",
  "volume_grade_route",
] as const;
/** What a checklist goes with: a run or climb, or a lift session's family (`push_a` is push). */
export const CHECKLIST_SESSION_TYPES = [
  "run",
  "push",
  "pull",
  "climb",
  "legs",
] as const;

export type WeightUnit = (typeof WEIGHT_UNITS)[number];
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];
export type ElevationUnit = (typeof ELEVATION_UNITS)[number];
export type DietPhase = (typeof DIET_PHASES)[number];
export type ProblemReportStatus = (typeof PROBLEM_REPORT_STATUSES)[number];
export type Modality = (typeof MODALITIES)[number];

/** Whether a lift template slot can hold exercises of this modality. */
export const isTemplateModality = (m: Modality) =>
  m === "lift" || m === "mobility";
export type StressTag = (typeof STRESS_TAGS)[number];
export type ProgressionModel = (typeof PROGRESSION_MODELS)[number];
export type Mechanic = (typeof MECHANICS)[number];
export type IntensityClass = (typeof INTENSITY_CLASSES)[number];
export type Intent = (typeof INTENTS)[number];
export type WeekType = (typeof WEEK_TYPES)[number];
export type DaySlot = (typeof DAY_SLOTS)[number];
export type PlannedStatus = (typeof PLANNED_STATUSES)[number];
export type PlannedItemKind = (typeof PLANNED_ITEM_KINDS)[number];
export type OverrideKind = (typeof OVERRIDE_KINDS)[number];
export type AscentStyle = (typeof ASCENT_STYLES)[number];
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ClimbDiscipline = (typeof CLIMB_DISCIPLINES)[number];
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];
export type SorenessRegion = (typeof SORENESS_REGIONS)[number];
export type SuggestionAction = (typeof SUGGESTION_ACTIONS)[number];
export type FitnessMetric = (typeof FITNESS_METRICS)[number];
export type ChecklistSessionType = (typeof CHECKLIST_SESSION_TYPES)[number];

/** Milliseconds since the epoch, UTC. */
const timestamp = z.int().nonnegative();
/** Local calendar date, `YYYY-MM-DD`. */
const localDate = z.iso.date();
/** ISO weekday: 1 = Monday … 7 = Sunday. */
const weekday = z.int().min(1).max(7);
const count = z.int().nonnegative();
const rpe = z.int().min(1).max(10);
const rir = z.int().min(0).max(10);

export const weightSchema = z.object({
  value: z.number().nonnegative(),
  unit: z.enum(WEIGHT_UNITS),
});
export type Weight = z.infer<typeof weightSchema>;

/** Columns every synced row carries (§3.2, §4). */
const syncFields = {
  id: z.uuid(),
  userId: z.int().positive(),
  createdAt: timestamp,
  updatedAt: timestamp,
  deletedAt: timestamp.nullable(),
  /** Assigned by the server on every accepted write; 0 until first synced. */
  serverSeq: count,
};

// --- Settings ---------------------------------------------------------------

/** Weights are in the settings' `weightUnit`. */
const rackSchema = z.object({
  min: z.number().positive(),
  max: z.number().positive(),
  step: z.number().positive(),
});

export const DEFAULT_BARBELL_RANGE = { min: 20, max: 1200, step: 2.5 };

export const equipmentSchema = z.object({
  dumbbells: rackSchema.nullable(),
  /** Barbell loads as a range; legacy fixed-weight lists become the default range. */
  barbells: z.preprocess(
    (value) =>
      Array.isArray(value)
        ? value.length === 0
          ? null
          : DEFAULT_BARBELL_RANGE
        : value,
    rackSchema.nullable(),
  ),
  /** Band names, lightest first. */
  bands: z.array(z.string().min(1)),
  /** Optional loadable barbell: bar weight plus plates available per side. */
  bar: z.number().positive().nullable(),
  plates: z.array(z.number().positive()),
  /** Cable or machine stack step, if ever configured. */
  stackStep: z.number().positive().nullable(),
});
export type Equipment = z.infer<typeof equipmentSchema>;

export function normalizeEquipment(equipment: unknown): Equipment {
  return equipmentSchema.parse(equipment);
}

export const dayAvailabilitySchema = z.object({
  weekday,
  am: z.boolean(),
  pm: z.boolean(),
  gym: z.boolean(),
});
export type DayAvailability = z.infer<typeof dayAvailabilitySchema>;

export const goalsSchema = z.object({
  race: z
    .object({
      name: z.string(),
      date: localDate,
      distanceValue: z.number().positive(),
      distanceUnit: z.enum(DISTANCE_UNITS),
      /** Optional goal time for the race. */
      targetSec: z.int().positive().optional(),
      /** The Monday race mode starts planning from (SPEC §5.2 Race mode). */
      startDate: localDate.optional(),
    })
    .nullable(),
  targetLifts: z.array(
    z.object({
      exerciseId: z.uuid(),
      load: weightSchema,
      reps: z.int().positive(),
    }),
  ),
});
export type Goals = z.infer<typeof goalsSchema>;

/**
 * First-run answers for the engines' cold start (SPEC §5.0, §12 Q3–Q5). The
 * engines turn them into their starting state; they're kept as entered.
 */
export const onboardingSchema = z.object({
  completedAt: timestamp,
  /** Recent working sets for the main lifts; loads are per dumbbell. */
  lifts: z.array(
    z.object({
      exerciseId: z.uuid(),
      load: weightSchema,
      reps: z.int().positive(),
      rir,
    }),
  ),
  /** A recent race or time trial, plus typical weekly volume. */
  run: z
    .object({
      distanceValue: z.number().positive(),
      distanceUnit: z.enum(DISTANCE_UNITS),
      durationSec: z.int().positive(),
      rpe,
      weeklyDistance: z.number().nonnegative(),
      /** When the run was; answers saved before #181 don't have it. */
      date: localDate.optional(),
    })
    .nullable(),
  /** Grades like `V4` (boulder) or `5.11a` (route). */
  climb: z
    .object({
      discipline: z.enum(CLIMB_DISCIPLINES),
      limitGrade: z.string().min(1),
      volumeGrade: z.string().min(1),
    })
    .nullable(),
});
export type Onboarding = z.infer<typeof onboardingSchema>;

export const settingsSchema = z.object({
  ...syncFields,
  weightUnit: z.enum(WEIGHT_UNITS),
  distanceUnit: z.enum(DISTANCE_UNITS),
  dietPhase: z.enum(DIET_PHASES).default("maintain"),
  /** IANA zone, e.g. `America/New_York`; drives local dates and weekly rollover. */
  timezone: z.string().min(1),
  equipment: equipmentSchema,
  availability: z.array(dayAvailabilitySchema).max(7),
  longRunDay: weekday.nullable(),
  liftFreeDay: weekday.nullable(),
  goals: goalsSchema,
  /** Overrides of engine config keys; the engine validates its own keys. */
  engineConfig: z.record(z.string(), z.unknown()),
  /** `null` until the onboarding wizard is finished. */
  onboarding: onboardingSchema.nullable(),
});
export type Settings = z.infer<typeof settingsSchema>;

// --- Exercise library -------------------------------------------------------

export const mediaSchema = z.object({
  kind: z.enum(MEDIA_KINDS),
  path: z.string().min(1),
  source: z.string(),
  license: z.string(),
});
export type Media = z.infer<typeof mediaSchema>;

export const exerciseSchema = z.object({
  ...syncFields,
  name: z.string().min(1),
  aliases: z.array(z.string()),
  modality: z.enum(MODALITIES),
  movementPattern: z.string().nullable(),
  primaryMuscles: z.array(z.string()),
  secondaryMuscles: z.array(z.string()),
  equipment: z.array(z.string()),
  mechanic: z.enum(MECHANICS).nullable(),
  unilateral: z.boolean(),
  progressionModel: z.enum(PROGRESSION_MODELS).nullable(),
  increment: weightSchema.nullable(),
  repMin: z.int().positive().nullable(),
  repMax: z.int().positive().nullable(),
  stressTags: z.array(z.enum(STRESS_TAGS)),
  substitutionGroup: z.string().nullable(),
  instructions: z.array(z.string()),
  cues: z.array(z.string()),
  commonMistakes: z.array(z.string()),
  media: z.array(mediaSchema),
  /** Where the entry came from, e.g. `free-exercise-db@<commit>` or `owner`. */
  source: z.string(),
  license: z.string(),
  /** The entry's id in its source dataset, if any. */
  sourceId: z.string().nullable(),
  /** The owner's own notes (§6.8). Datasets never set or overwrite them. */
  notes: z.string().nullable(),
});
export type Exercise = z.infer<typeof exerciseSchema>;

// --- Templates and the global calendar -------------------------------------

export const templateSlotSchema = z
  .object({
    exerciseId: z.uuid().nullable(),
    substitutionGroup: z.string().nullable(),
    sets: z.int().positive(),
    repMin: z.int().positive(),
    repMax: z.int().positive(),
    targetRir: rir.nullable(),
    restSec: count,
    ramp: z.boolean(),
    /** Keeps a barbell, cable or machine exercise instead of the planner's equipment-first swap (SPEC §5.1). Absent means false. */
    pinned: z.boolean().optional(),
  })
  .refine((s) => s.exerciseId !== null || s.substitutionGroup !== null, {
    message: "A slot needs an exercise or a substitution group",
  });
export type TemplateSlot = z.infer<typeof templateSlotSchema>;

export const templateSchema = z.object({
  ...syncFields,
  name: z.string().min(1),
  modality: z.enum(MODALITIES),
  intensityClass: z.enum(INTENSITY_CLASSES),
  intent: z.enum(INTENTS),
  /** In session order. */
  slots: z.array(templateSlotSchema),
});
export type Template = z.infer<typeof templateSchema>;

export const blockSchema = z.object({
  ...syncFields,
  name: z.string().nullable(),
  startDate: localDate,
  weekCount: z.int().positive(),
  engineVersion: z.string(),
});
export type Block = z.infer<typeof blockSchema>;

export const weekSchema = z.object({
  ...syncFields,
  blockId: z.uuid(),
  /** 0-based position in the block. */
  index: count,
  /** The Monday the week starts on. */
  startDate: localDate,
  type: z.enum(WEEK_TYPES),
  engineVersion: z.string(),
});
export type Week = z.infer<typeof weekSchema>;

/**
 * One point of an engine's fitness time series (§4), e.g. a lift's e1RM after
 * a day it was trained. Written by the server; the phone only reads it.
 */
export const fitnessStateSchema = z.object({
  ...syncFields,
  metric: z.enum(FITNESS_METRICS),
  /** The lift, for `e1rm`. */
  exerciseId: z.uuid().nullable(),
  date: localDate,
  /** For `e1rm`, per dumbbell on dumbbell lifts. */
  value: z.number().nonnegative(),
  unit: z.enum(WEIGHT_UNITS).nullable(),
  /** 0–1. */
  confidence: z.number().min(0).max(1).nullable(),
  engineVersion: z.string(),
});
export type FitnessState = z.infer<typeof fitnessStateSchema>;

export const plannedSessionSchema = z.object({
  ...syncFields,
  weekId: z.uuid().nullable(),
  date: localDate,
  slot: z.enum(DAY_SLOTS),
  modality: z.enum(MODALITIES),
  /** e.g. `push_a`, `easy`, `intervals`, `limit`. */
  workoutType: z.string(),
  templateId: z.uuid().nullable(),
  intent: z.enum(INTENTS),
  status: z.enum(PLANNED_STATUSES),
  /** `manual`, `template`, or `engine@<version>`. */
  generatedBy: z.string(),
});
export type PlannedSession = z.infer<typeof plannedSessionSchema>;

export const plannedItemSchema = z.object({
  ...syncFields,
  plannedSessionId: z.uuid(),
  position: count,
  kind: z.enum(PLANNED_ITEM_KINDS),
  exerciseId: z.uuid().nullable(),
  /** Per-kind targets; typed by the engine interfaces (#45). */
  targets: z.record(z.string(), z.unknown()),
  reasons: z.array(z.string()),
});
export type PlannedItem = z.infer<typeof plannedItemSchema>;

/** A client-owned provisional plan change, replaced when the server regenerates the plan (§3.1). */
export const planOverrideSchema = z.object({
  ...syncFields,
  kind: z.enum(OVERRIDE_KINDS),
  plannedSessionId: z.uuid().nullable(),
  weekId: z.uuid().nullable(),
  data: z.record(z.string(), z.unknown()),
  /** The outbox op that created it. */
  opId: z.uuid(),
  supersededAt: timestamp.nullable(),
});
export type PlanOverride = z.infer<typeof planOverrideSchema>;

/** `data` of a `move` override: where the owner put the session, and why. */
export const moveOverrideDataSchema = z.object({
  date: localDate,
  slot: z.enum(DAY_SLOTS),
  reason: z.string().optional(),
});
export type MoveOverrideData = z.infer<typeof moveOverrideDataSchema>;

/** `data` of a `drop` override: why a replan dropped the session. */
export const dropOverrideDataSchema = z.object({
  reason: z.string(),
});
export type DropOverrideData = z.infer<typeof dropOverrideDataSchema>;

/** `data` of a `swap` override: the exercise done in place of the planned one. */
export const swapOverrideDataSchema = z.object({
  itemId: z.uuid(),
  exerciseId: z.uuid(),
});
export type SwapOverrideData = z.infer<typeof swapOverrideDataSchema>;

/** `data` of a `trim` override: a planned item the owner skipped. */
export const trimOverrideDataSchema = z.object({ itemId: z.uuid() });
export type TrimOverrideData = z.infer<typeof trimOverrideDataSchema>;

/**
 * `data` of an `add` override: an exercise the owner added to a session,
 * under a new item id that swaps, skips and logs refer to like a planned item.
 */
export const addOverrideDataSchema = z.object({
  itemId: z.uuid(),
  exerciseId: z.uuid(),
  targets: z.record(z.string(), z.unknown()),
});
export type AddOverrideData = z.infer<typeof addOverrideDataSchema>;

export const combineOverrideDataSchema = z.union([
  z.object({ otherSessionIds: z.array(z.uuid()).min(1) }),
  z.object({ otherSessionId: z.uuid() }),
]);
export type CombineOverrideData = z.infer<typeof combineOverrideDataSchema>;

export function combineOverrideOtherSessionIds(
  data: CombineOverrideData,
): string[] {
  return "otherSessionIds" in data
    ? data.otherSessionIds
    : [data.otherSessionId];
}

// --- Checklists --------------------------------------------------------------

export const checklistItemSchema = z.object({
  /** Unique within its list; session logs record ticked items by it. */
  id: z.string().min(1),
  name: z.string().min(1),
  /** How much, e.g. `8–10 per side`. */
  detail: z.string().nullable(),
  exerciseId: z.uuid().optional(),
  /** Checklist-specific guidance, used instead of library instructions when set. */
  instruction: z.string().min(1).optional(),
});
export type ChecklistItem = z.infer<typeof checklistItemSchema>;

/** A warm-up or stretch list for one session type, editable like a template. */
export const checklistSchema = z.object({
  ...syncFields,
  kind: z.enum(CHECKLIST_KINDS),
  sessionType: z.enum(CHECKLIST_SESSION_TYPES),
  /** In order. */
  items: z.array(checklistItemSchema),
});
export type Checklist = z.infer<typeof checklistSchema>;

// --- Logs -------------------------------------------------------------------

export const sessionLogSchema = z.object({
  ...syncFields,
  plannedSessionId: z.uuid().nullable(),
  modality: z.enum(MODALITIES),
  startedAt: timestamp,
  endedAt: timestamp.nullable(),
  /** Training date and zone where it happened, so history doesn't shift when travelling. */
  localDate,
  timezone: z.string().min(1),
  rpe: rpe.nullable(),
  notes: z.string().nullable(),
  /** Ids of the checklist items ticked off. Rows from before #121 have none. */
  checked: z.array(z.string()).default([]),
});
export type SessionLog = z.infer<typeof sessionLogSchema>;

export const setLogSchema = z.object({
  ...syncFields,
  sessionLogId: z.uuid(),
  exerciseId: z.uuid(),
  /** 0-based set number within the exercise. */
  index: count,
  /** Null for bodyweight or band-only sets. */
  loadValue: z.number().nonnegative().nullable(),
  loadUnit: z.enum(WEIGHT_UNITS).nullable(),
  band: z.string().nullable(),
  reps: count,
  rir: rir.nullable(),
  isWarmup: z.boolean(),
  completedAt: timestamp.nullable(),
});
export type SetLog = z.infer<typeof setLogSchema>;

export const runSplitSchema = z.object({
  distanceValue: z.number().nonnegative(),
  durationSec: count,
});
export type RunSplit = z.infer<typeof runSplitSchema>;

export const runLogSchema = z.object({
  ...syncFields,
  sessionLogId: z.uuid(),
  workoutType: z.string(),
  distanceValue: z.number().nonnegative().nullable(),
  distanceUnit: z.enum(DISTANCE_UNITS),
  durationSec: count.nullable(),
  avgHr: z.int().positive().nullable(),
  elevationValue: z.number().nullable(),
  elevationUnit: z.enum(ELEVATION_UNITS).nullable(),
  rpe: rpe.nullable(),
  /** Split distances are in `distanceUnit`. */
  splits: z.array(runSplitSchema),
  /** False when the planned workout was cut short; runs before #188 read as finished. */
  completed: z.boolean().default(true),
});
export type RunLog = z.infer<typeof runLogSchema>;

export const projectSchema = z.object({
  ...syncFields,
  name: z.string().min(1),
  grade: z.string(),
  status: z.enum(PROJECT_STATUSES),
  sentAt: timestamp.nullable(),
  notes: z.string().nullable(),
});
export type Project = z.infer<typeof projectSchema>;

export const ascentSchema = z.object({
  ...syncFields,
  sessionLogId: z.uuid(),
  projectId: z.uuid().nullable(),
  /** e.g. `V4`. */
  grade: z.string().min(1),
  style: z.enum(ASCENT_STYLES),
  attempts: z.int().positive(),
  tags: z.array(z.string()),
});
export type Ascent = z.infer<typeof ascentSchema>;

export const PROBLEM_REPORT_MAX_LENGTH = 4000;

// --- Readiness check-in (SPEC §4, §5.5) --------------------------------------

const rating1To5 = z.int().min(1).max(5);
const sorenessLevel = z.int().min(0).max(3);

export const readinessSorenessSchema = z.object({
  legs: sorenessLevel,
  upperPush: sorenessLevel,
  upperPull: sorenessLevel,
  forearmsFingers: sorenessLevel,
});
export type ReadinessSoreness = z.infer<typeof readinessSorenessSchema>;

export const painFlagSchema = z.object({
  region: z.enum(STRESS_TAGS),
  severity: z.int().min(0).max(10),
});
export type PainFlagEntry = z.infer<typeof painFlagSchema>;

/** Daily readiness check-in (§4, §5.5): one row per local training date. */
export const readinessCheckinSchema = z.object({
  ...syncFields,
  date: localDate,
  sleep: rating1To5,
  energy: rating1To5,
  soreness: readinessSorenessSchema,
  motivation: rating1To5.nullable(),
  painFlags: z.array(painFlagSchema),
  restingHr: z.int().positive().nullable(),
  hrv: z.number().positive().nullable(),
  bodyweight: weightSchema.nullable(),
  suggestionAction: z.enum(SUGGESTION_ACTIONS).nullable(),
});
export type ReadinessCheckin = z.infer<typeof readinessCheckinSchema>;

/** A beta "Report a problem" note. The server's `reports.js` command lists new ones and marks them filed. */
export const problemReportSchema = z.object({
  ...syncFields,
  text: z.string().min(1).max(PROBLEM_REPORT_MAX_LENGTH),
  /** When the web app was built, so a report maps to a version. */
  appBuild: z.string(),
  /** The last screen opened before Settings, e.g. `/session/<id>`. */
  screen: z.string().nullable(),
  userAgent: z.string(),
  /** The sync chip's text when the report was written. */
  syncStatus: z.string(),
  status: z.enum(PROBLEM_REPORT_STATUSES),
  /** The GitHub issue it was filed as. */
  githubIssue: z.int().positive().nullable(),
});
export type ProblemReport = z.infer<typeof problemReportSchema>;

/** Every synced entity, keyed by the name sync ops use (§3.2). */
export const entitySchemas = {
  settings: settingsSchema,
  exercise: exerciseSchema,
  template: templateSchema,
  checklist: checklistSchema,
  block: blockSchema,
  week: weekSchema,
  fitness_state: fitnessStateSchema,
  planned_session: plannedSessionSchema,
  planned_item: plannedItemSchema,
  plan_override: planOverrideSchema,
  session_log: sessionLogSchema,
  set_log: setLogSchema,
  run_log: runLogSchema,
  project: projectSchema,
  ascent: ascentSchema,
  readiness_checkin: readinessCheckinSchema,
  problem_report: problemReportSchema,
} as const;
export type EntityName = keyof typeof entitySchemas;
export const ENTITY_NAMES = Object.keys(entitySchemas) as EntityName[];
export type EntityRow<E extends EntityName> = z.infer<
  (typeof entitySchemas)[E]
>;
