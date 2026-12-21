import {
  addDays,
  blockId,
  daysBetween,
  defaultTemplateId,
  isoWeekday,
  plannedItemId,
  plannedSessionId,
  weekId,
  weekStartOf,
  type Ascent,
  type Block,
  type DaySlot,
  type Exercise,
  type Intent,
  type PlannedItem,
  type PlannedItemKind,
  type RunLog,
  type SessionLog,
  type SetLog,
  type Settings,
  type Template,
  type UpsertData,
  type Week,
  type WeekType,
} from "@workout-app/shared";
import {
  ENGINE_CONFIG,
  type ClimbWorkoutType,
  type EngineConfig,
} from "./config.js";
import { assessReactiveDeload, type SessionRpeSample } from "./deload.js";
import {
  capRampSets,
  describeLoad,
  layoffReentry,
  rampReason,
  scaleLoad,
  stalledMainLifts,
  weekOneLoad,
  weekScheme,
  type BlockPosition,
  type RampRequest,
} from "./lift/block.js";
import {
  applyBlockStallsBeforePlan,
  initLiftEngineState,
  updateLiftEngineState,
  type ExerciseState,
  type LiftCalendarBlock,
  type LiftEngineState,
  type LiftStateCalendar,
  LIFT_ENGINE_VERSION,
} from "./lift/state.js";
import { climbEngine } from "./climb/engine.js";
import type { ClimbSessionLog } from "./climb/state.js";
import {
  resolveSlots,
  slotReasons,
  type LiftExercise,
  type LiftSessionLog,
  type LiftTarget,
  topSet,
} from "./stubs/lift.js";
import { toDistanceUnit, toWeightUnit } from "./units.js";
import {
  progressExercise,
  type ProgressionExercise,
  type SlotScheme,
} from "./lift/progression.js";
import { type RunSessionLog } from "./stubs/run.js";
import {
  planRunWeek,
  RUN_VERSION,
  type PlannedRunType,
  type RunHistory,
} from "./run/plan.js";
import type { QualityProgress } from "./run/quality.js";
import { raceWarnings, raceWeekAt, type RaceWeek } from "./run/race.js";
import { MIN_VDOT_METRES, vdotFromRace, vdotFromSetup } from "./run/vdot.js";
import {
  isDeloadWeek,
  type EngineContext,
  type PainFlag,
  type Readiness,
  type Reason,
} from "./types.js";
import type { DailyReadiness, ReadinessEntry } from "./readiness.js";
import {
  scheduleWeek,
  type LiftKind,
  type RecentSession,
  type ScheduleResult,
  type SchedulerSession,
} from "./scheduler.js";

/** Stored as `engineVersion` on generated blocks and weeks. */
export const PLAN_VERSION = "plan-7";

type SessionSpec = {
  /** Stable within a week; part of the session's id. */
  key: string;
  weekday: number;
  slot: DaySlot;
} & (
  | { modality: "lift"; template: string }
  | { modality: "run"; workoutType: PlannedRunType | "quality"; intent: Intent }
  | { modality: "climb"; workoutType: ClimbWorkoutType; intent: Intent }
);

/**
 * The fixed Phase 1 week until the scheduler lands (SPEC §5.4): 11 sessions,
 * 6 lifts, 3 runs and 2 climbs, from the owner's weekly training program
 * (DECISIONS.md). Thursday is a rest day. It meets the hard constraints, with
 * no quality or long run within a day after Legs A. By the owner's choice,
 * the climbs share days with the Pull sessions, and Legs B, a light hip
 * session, follows Sunday's long run.
 */
export const DEFAULT_WEEK: readonly SessionSpec[] = [
  {
    key: "easy",
    weekday: 1,
    slot: "am",
    modality: "run",
    workoutType: "easy",
    intent: "support",
  },
  {
    key: "push_a",
    weekday: 1,
    slot: "pm",
    modality: "lift",
    template: "push_a",
  },
  {
    key: "pull_a",
    weekday: 2,
    slot: "am",
    modality: "lift",
    template: "pull_a",
  },
  {
    key: "limit",
    weekday: 2,
    slot: "pm",
    modality: "climb",
    workoutType: "limit",
    intent: "key",
  },
  {
    key: "legs_a",
    weekday: 3,
    slot: "pm",
    modality: "lift",
    template: "legs_a",
  },
  {
    key: "quality",
    weekday: 5,
    slot: "am",
    modality: "run",
    workoutType: "quality",
    intent: "key",
  },
  {
    key: "push_b",
    weekday: 5,
    slot: "pm",
    modality: "lift",
    template: "push_b",
  },
  {
    key: "pull_b",
    weekday: 6,
    slot: "am",
    modality: "lift",
    template: "pull_b",
  },
  {
    key: "volume",
    weekday: 6,
    slot: "pm",
    modality: "climb",
    workoutType: "volume",
    intent: "support",
  },
  {
    key: "long",
    weekday: 7,
    slot: "am",
    modality: "run",
    workoutType: "long",
    intent: "key",
  },
  {
    key: "legs_b",
    weekday: 7,
    slot: "pm",
    modality: "lift",
    template: "legs_b",
  },
];

type Live = { deletedAt: number | null };

export type PlanLogs = {
  lift: LiftSessionLog[];
  run: RunSessionLog[];
  climb: ClimbSessionLog[];
  /** Completed sessions with optional session RPE, for reactive deload detection. */
  sessions?: SessionRpeSample[];
};

/**
 * Groups synced log rows into each engine's session logs, skipping deleted
 * rows. A lift log carries its planned session's exercise targets from
 * `items`, so the engine can judge it (§5.1).
 */
export function groupLogs(rows: {
  sessions: readonly (Pick<
    SessionLog,
    "id" | "modality" | "localDate" | "startedAt"
  > &
    Partial<Pick<SessionLog, "plannedSessionId" | "rpe">> &
    Live)[];
  sets: readonly (LiftSessionLog["sets"][number] &
    Pick<SetLog, "sessionLogId"> &
    Live)[];
  runs: readonly (RunSessionLog["run"] & Pick<RunLog, "sessionLogId"> & Live)[];
  ascents: readonly (Pick<
    Ascent,
    "sessionLogId" | "grade" | "style" | "attempts"
  > &
    Partial<Pick<Ascent, "projectId">> &
    Live)[];
  items?: readonly (Pick<
    PlannedItem,
    "plannedSessionId" | "exerciseId" | "targets"
  > &
    Live)[];
}): PlanLogs {
  const live = <T extends Live>(list: readonly T[]) =>
    list.filter((r) => r.deletedAt === null);
  const bySession = <T extends { sessionLogId: string }>(
    list: readonly T[],
  ) => {
    const map = new Map<string, T[]>();
    for (const row of list) {
      map.set(row.sessionLogId, [...(map.get(row.sessionLogId) ?? []), row]);
    }
    return map;
  };
  const sets = bySession(live(rows.sets));
  const runs = bySession(live(rows.runs));
  const ascents = bySession(live(rows.ascents));
  const targets = new Map<string, Record<string, LiftTarget>>();
  for (const item of live(rows.items ?? [])) {
    const target = liftTargetOf(item.targets);
    if (item.exerciseId === null || target === null) continue;
    const forSession = targets.get(item.plannedSessionId) ?? {};
    forSession[item.exerciseId] ??= target;
    targets.set(item.plannedSessionId, forSession);
  }
  const climbTypes = new Map<string, ClimbWorkoutType>();
  const climbHeld = new Set<string>();
  const climbLayouts = new Map<
    string,
    NonNullable<ClimbSessionLog["planned"]>
  >();
  for (const item of live(rows.items ?? [])) {
    const type = item.targets.workoutType;
    if (
      item.exerciseId === null &&
      typeof item.targets.discipline === "string" &&
      (type === "limit" || type === "volume")
    ) {
      climbTypes.set(item.plannedSessionId, type);
      const pain = item.targets.pain;
      if ((pain !== null && pain !== undefined) || item.targets.held === true) {
        climbHeld.add(item.plannedSessionId);
      }
      const layout =
        type === "volume" ? climbLayoutOf(item.targets.layout) : null;
      if (layout) {
        climbLayouts.set(item.plannedSessionId, {
          layout,
          rounds: num(item.targets.rounds),
        });
      } else {
        climbLayouts.delete(item.plannedSessionId);
      }
    }
  }
  const runPlanned = new Map<
    string,
    { workoutType: unknown; progress: QualityProgress }
  >();
  for (const item of live(rows.items ?? [])) {
    const quality = item.targets.quality as Record<string, unknown> | null;
    const work = num(quality?.work);
    const advances = num(quality?.advances);
    if (item.exerciseId === null && work !== null && advances !== null) {
      runPlanned.set(item.plannedSessionId, {
        workoutType: item.targets.workoutType,
        progress: { work, advances },
      });
    }
  }
  const logs: PlanLogs = { lift: [], run: [], climb: [], sessions: [] };
  const sessions = [...live(rows.sessions)].sort(
    (a, b) =>
      a.localDate.localeCompare(b.localDate) || a.startedAt - b.startedAt,
  );
  for (const s of sessions) {
    logs.sessions!.push({ localDate: s.localDate, rpe: s.rpe ?? null });
    const session = { localDate: s.localDate };
    if (s.modality === "lift") {
      const planned = s.plannedSessionId
        ? targets.get(s.plannedSessionId)
        : undefined;
      logs.lift.push({
        session,
        sets: sets.get(s.id) ?? [],
        ...(planned ? { targets: planned } : {}),
      });
    } else if (s.modality === "run") {
      const planned = s.plannedSessionId
        ? runPlanned.get(s.plannedSessionId)
        : undefined;
      for (const run of runs.get(s.id) ?? []) {
        // A run logged as another type isn't judged against this plan.
        const matches = planned?.workoutType === run.workoutType;
        logs.run.push({
          session,
          run,
          ...(planned && matches ? { planned: planned.progress } : {}),
        });
      }
    } else if (s.modality === "climb") {
      const workoutType = s.plannedSessionId
        ? climbTypes.get(s.plannedSessionId)
        : undefined;
      const planned = s.plannedSessionId
        ? climbLayouts.get(s.plannedSessionId)
        : undefined;
      logs.climb.push({
        session: { localDate: s.localDate, rpe: s.rpe },
        ...(workoutType ? { workoutType } : {}),
        ...(s.plannedSessionId && climbHeld.has(s.plannedSessionId)
          ? { held: true as const }
          : {}),
        ...(planned ? { planned } : {}),
        ascents: ascents.get(s.id) ?? [],
      });
    }
  }
  return logs;
}

const num = (v: unknown) => (typeof v === "number" ? v : null);

function climbLayoutOf(
  value: unknown,
): NonNullable<ClimbSessionLog["planned"]>["layout"] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const layout: NonNullable<ClimbSessionLog["planned"]>["layout"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const target = item as Record<string, unknown>;
    const grade = target.grade;
    const problems = num(target.problems);
    if (typeof grade !== "string" || problems === null) return null;
    layout.push({ grade, problems });
  }
  return layout;
}

/** A planned item's stored targets as a lift target, or null when they aren't one. */
function liftTargetOf(targets: Record<string, unknown>): LiftTarget | null {
  if (targets.dropped === true) return null;
  const sets = num(targets.sets);
  const repMin = num(targets.repMin);
  const repMax = num(targets.repMax);
  if (sets === null || sets <= 0 || repMin === null || repMax === null) {
    return null;
  }
  const load = targets.load as { value?: unknown; unit?: unknown } | null;
  return {
    sets,
    repMin,
    repMax,
    targetRir: num(targets.targetRir),
    load:
      load &&
      typeof load.value === "number" &&
      (load.unit === "kg" || load.unit === "lb")
        ? { value: load.value, unit: load.unit }
        : null,
    band: typeof targets.band === "string" ? targets.band : null,
    ...(typeof targets.rampSets === "number"
      ? { rampSets: targets.rampSets }
      : targets.ramp === true
        ? { rampSets: 0 }
        : {}),
  };
}

/** A lift exercise with what the block calendar needs (main lift, muscles). */
export type PlanExercise = LiftExercise &
  Pick<Exercise, "progressionModel" | "primaryMuscles" | "increment">;

export type WeekPlanInput = {
  /** The Monday of the week to plan. */
  weekStart: string;
  /** Stamped on the rows as `createdAt` and `updatedAt`. */
  now: number;
  blocks: readonly (Pick<
    Block,
    "id" | "createdAt" | "name" | "startDate" | "weekCount" | "engineVersion"
  > &
    Live)[];
  /** Week-default readiness when `dailyReadiness` doesn't specify a date. */
  readiness?: Readiness;
  /** Week-default pain flags when `dailyReadiness` doesn't specify a date. */
  pain?: readonly PainFlag[];
  /** Per-date readiness and pain flags applied to that day's sessions (§5.5). */
  dailyReadiness?: Readonly<Record<string, DailyReadiness>>;
  /** Saved calendar dates for an existing week's sessions, keyed by plannedSessionId. */
  existingDates?: Readonly<Record<string, string>>;
  /** Number of missed planned sessions in the prior week (2+ repeats last week's loads, §5.4). */
  previousWeekMissed?: number;
  /** Live readiness check-ins (for reactive deload signals across trailing 7–28 days). */
  checkins?: readonly (ReadinessEntry & Live)[];
  /** The owner's local date at onboarding, which dates the setup climbing grades. */
  onboardingDate?: string | null;
  /** Planned weeks so far; their stored type wins over the calendar's. */
  weeks?: readonly (Pick<Week, "id" | "type"> &
    Partial<Pick<Week, "blockId" | "startDate">> &
    Live)[];
  settings: Pick<
    Settings,
    "weightUnit" | "distanceUnit" | "equipment" | "availability" | "onboarding"
  > &
    Partial<
      Pick<Settings, "dietPhase" | "goals" | "longRunDay" | "liftFreeDay">
    >;
  templates: readonly Template[];
  exercises: readonly PlanExercise[];
  logs: PlanLogs;
  config?: EngineConfig;
};

export type WeekPlan = {
  /**
   * A new block when the week doesn't fall in an existing one, or the
   * current block shortened by an early deload; otherwise null.
   */
  block: UpsertData<"block"> | null;
  /** An earlier block cut short where race mode's calendar takes over. */
  endedBlock: UpsertData<"block"> | null;
  week: UpsertData<"week">;
  sessions: UpsertData<"planned_session">[];
  items: UpsertData<"planned_item">[];
  decisions: EngineDecision[];
  /** Best schedule plus alternates and one-line explanations (SPEC §5.4). */
  schedule: ScheduleResult;
};

export type EngineDecision = {
  plannedItemId: string;
  engineVersion: string;
  inputs: {
    date: string;
    weekType: WeekType;
    blockIndex: number;
    slot: Template["slots"][number];
    scheme: SlotScheme;
    exerciseId: string | null;
    state: ExerciseState | null;
    layoffCut: number | null;
  };
  rules: string[];
  outputs: {
    exerciseId: string | null;
    targets: Record<string, unknown>;
    reasons: string[];
  };
};

const weekTypeAt = (index: number, weekCount: number): WeekType =>
  weekCount > 1 && index === weekCount - 1 ? "deload" : "loading";

const raceWeekOf = (
  input: WeekPlanInput,
  config: EngineConfig,
  date: string,
): RaceWeek | null =>
  raceWeekAt(
    input.settings.goals?.race,
    weekStartOf(date),
    config.run,
    config.calendar.blockWeeks,
  );

function liftCalendarFor(
  input: WeekPlanInput,
  config: EngineConfig,
): LiftStateCalendar {
  const blockOf = (date: string): LiftCalendarBlock | null => {
    const race = raceWeekOf(input, config, date);
    if (race) {
      return {
        id: blockId(race.block.startDate),
        startDate: race.block.startDate,
        index: race.block.index,
        weekCount: race.block.weekCount,
      };
    }
    const containing = input.blocks
      .filter((block) => {
        const days = daysBetween(block.startDate, date);
        return (
          block.deletedAt === null && days >= 0 && days < block.weekCount * 7
        );
      })
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    if (!containing) return null;
    const index = Math.floor(daysBetween(containing.startDate, date) / 7);
    return {
      id: containing.id,
      startDate: containing.startDate,
      index,
      weekCount: containing.weekCount,
    };
  };
  return {
    blockOf,
    weekTypeOf: (date) => {
      const id = weekId(weekStartOf(date));
      const stored = input.weeks?.find(
        (w) => w.id === id && w.deletedAt === null,
      );
      if (stored) return stored.type;
      const race = raceWeekOf(input, config, date);
      if (race) return race.weekType;
      const block = blockOf(date);
      return block ? weekTypeAt(block.index, block.weekCount) : null;
    },
    progressionModelOf: (exerciseId) => {
      const exercise = input.exercises.find(
        (candidate) => candidate.id === exerciseId,
      );
      if (!exercise) return null;
      return exercise.progressionModel === "e1rm_rir"
        ? "e1rm_rir"
        : "double_progression";
    },
    targetProgressed: (previous, current) => {
      const loadProgress =
        previous.load !== null &&
        current.load !== null &&
        toWeightUnit(current.load, input.settings.weightUnit) >
          toWeightUnit(previous.load, input.settings.weightUnit) + 1e-6;
      const bandProgress =
        previous.band !== null &&
        current.band !== null &&
        input.settings.equipment.bands.indexOf(current.band) >
          input.settings.equipment.bands.indexOf(previous.band);
      return loadProgress || bandProgress || current.repMax > previous.repMax;
    },
  };
}

/**
 * The week's place on the global calendar (SPEC §5.1, §5.4). A race goal owns
 * the calendar while active (§5.2 Race mode). Otherwise, when two or more
 * main lifts stalled earlier in the block, the block ends early with this
 * week as its deload, which moves the calendar for every modality.
 */
function blockFor(
  input: WeekPlanInput,
  config: EngineConfig,
  lift: LiftEngineState,
  race: RaceWeek | null,
): {
  id: string;
  position: BlockPosition;
  row: UpsertData<"block"> | null;
  ended?: UpsertData<"block"> | null;
} {
  if (race) {
    const { startDate, index, weekCount, name } = race.block;
    const id = blockId(startDate);
    const overlapping = input.blocks
      .filter(
        (b) =>
          b.deletedAt === null &&
          b.id !== id &&
          b.startDate < startDate &&
          daysBetween(b.startDate, startDate) < b.weekCount * 7,
      )
      .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    const stored = input.blocks.find((b) => b.id === id);
    const unchanged =
      stored?.deletedAt === null &&
      stored.startDate === startDate &&
      stored.weekCount === weekCount &&
      stored.name === name;
    return {
      id,
      position: {
        startDate,
        index,
        weekCount,
        type: race.weekType,
        earlyDeload: false,
      },
      row: unchanged
        ? null
        : {
            id,
            createdAt: stored?.createdAt ?? input.now,
            updatedAt: input.now,
            deletedAt: null,
            name,
            startDate,
            weekCount,
            engineVersion: PLAN_VERSION,
          },
      ended: overlapping
        ? {
            id: overlapping.id,
            createdAt: overlapping.createdAt,
            updatedAt: input.now,
            deletedAt: null,
            name: overlapping.name,
            startDate: overlapping.startDate,
            weekCount: daysBetween(overlapping.startDate, startDate) / 7,
            engineVersion: PLAN_VERSION,
          }
        : null,
    };
  }
  const containing = input.blocks
    .filter((b) => {
      const days = daysBetween(b.startDate, input.weekStart);
      return b.deletedAt === null && days >= 0 && days < b.weekCount * 7;
    })
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  if (containing) {
    const index = Math.floor(
      daysBetween(containing.startDate, input.weekStart) / 7,
    );
    const stallDeload =
      index < containing.weekCount - 1 &&
      stalledMainLifts(
        lift,
        input.exercises,
        containing.startDate,
        input.weekStart,
      ) >= config.lift.block.earlyDeloadStalls;
    const reactive = assessReactiveDeload(
      {
        blockId: containing.id,
        blockStart: containing.startDate,
        blockWeekCount: containing.weekCount,
        weekIndex: index,
        weekStart: input.weekStart,
        priorWeeks: (input.weeks ?? []).filter(
          (
            w,
          ): w is Pick<Week, "id" | "type" | "blockId" | "startDate"> & Live =>
            typeof w.blockId === "string" && typeof w.startDate === "string",
        ),
        liftState: lift,
        liftLogs: input.logs.lift,
        exercises: input.exercises,
        sessions: input.logs.sessions,
        checkins: input.checkins,
      },
      config,
    );
    const earlyDeload = stallDeload || reactive.triggered;
    const weekCount = earlyDeload ? index + 1 : containing.weekCount;
    return {
      id: containing.id,
      position: {
        startDate: containing.startDate,
        index,
        weekCount,
        type: weekTypeAt(index, weekCount),
        earlyDeload,
        deloadReason: reactive.triggered ? reactive.summary : null,
      },
      row: earlyDeload
        ? {
            id: containing.id,
            createdAt: containing.createdAt,
            updatedAt: input.now,
            deletedAt: null,
            name: containing.name,
            startDate: containing.startDate,
            weekCount,
            engineVersion: PLAN_VERSION,
          }
        : null,
    };
  }
  const created: UpsertData<"block"> = {
    id: blockId(input.weekStart),
    createdAt: input.now,
    updatedAt: input.now,
    deletedAt: null,
    name: null,
    startDate: input.weekStart,
    weekCount: config.calendar.blockWeeks,
    engineVersion: PLAN_VERSION,
  };
  return {
    id: created.id,
    position: {
      startDate: created.startDate,
      index: 0,
      weekCount: created.weekCount,
      type: weekTypeAt(0, created.weekCount),
      earlyDeload: false,
    },
    row: created,
  };
}

type PlannedSlot = {
  sets: number;
  rampSets: number;
  targetRir: number | null;
  reasons: Reason[];
};

/**
 * Every lift slot's sets and RIR for the week (§5.1 Block structure), keyed
 * `<session key>:<slot index>`, with ramp sets held to the weekly hard-set cap.
 */
function planSlots(
  input: WeekPlanInput,
  scheduledSpecs: readonly SessionSpec[],
  lift: LiftEngineState,
  position: BlockPosition,
  ctxFor: (date: string) => EngineContext,
  config: EngineConfig,
): Map<string, PlannedSlot> {
  const byId = new Map(input.exercises.map((e) => [e.id, e]));
  const keys: string[] = [];
  const schemes: ReturnType<typeof weekScheme>[] = [];
  const requests: RampRequest[] = [];
  for (const spec of scheduledSpecs) {
    if (spec.modality !== "lift") continue;
    const template = templateFor(input, spec.template);
    if (!template) continue;
    const date =
      input.existingDates?.[plannedSessionId(input.weekStart, spec.key)] ??
      addDays(input.weekStart, spec.weekday - 1);
    const ctx = ctxFor(date);
    const resolved = resolveSlots(
      template.slots,
      input.exercises,
      ctx.equipment,
    );
    template.slots.forEach((slot, i) => {
      const selected = resolved[i];
      const exercise = selected ? (byId.get(selected.id) ?? null) : null;
      const scheme = weekScheme(
        slot,
        exercise,
        exercise ? lift.exercises[exercise.id] : undefined,
        position,
        ctx,
      );
      keys.push(`${spec.key}:${i}`);
      schemes.push(scheme);
      requests.push({
        muscles: exercise?.primaryMuscles ?? [],
        sets: scheme.sets,
        rampSets: scheme.rampSets,
      });
    });
  }
  const cap = config.lift.block.hardSetCap;
  const granted = capRampSets(requests, cap);
  return new Map(
    keys.map((key, i) => {
      const scheme = schemes[i]!;
      const ramp = rampReason(scheme, granted[i]!, cap);
      return [
        key,
        {
          sets: scheme.sets + granted[i]!.rampSets,
          rampSets: granted[i]!.rampSets,
          targetRir: scheme.targetRir,
          reasons: ramp ? [...scheme.reasons, ramp] : scheme.reasons,
        },
      ];
    }),
  );
}

const templateFor = (input: WeekPlanInput, key: string) =>
  input.templates.find(
    (t) => t.id === defaultTemplateId(key) && t.deletedAt === null,
  );

const liftKindOf = (key: string): LiftKind => {
  if (key.startsWith("push")) return "push";
  if (key.startsWith("pull")) return "pull";
  return "legs";
};

const INTENT_RANK: Record<Intent, number> = {
  recovery: 0,
  support: 1,
  key: 2,
};

function classifyLiftLog(
  log: PlanLogs["lift"][number],
  input: WeekPlanInput,
): { liftKind?: LiftKind; intent: Intent }[] {
  const liftSpecs = DEFAULT_WEEK.filter((s) => s.modality === "lift");
  const loggedExercises = new Set(
    log.sets.filter((s) => !s.isWarmup).map((s) => s.exerciseId),
  );
  const byKind = new Map<LiftKind, { overlap: number; intent: Intent }>();
  for (const spec of liftSpecs) {
    const template = templateFor(input, spec.template);
    if (!template) continue;
    let overlap = 0;
    for (const slot of template.slots) {
      if (slot.exerciseId !== null && loggedExercises.has(slot.exerciseId)) {
        overlap++;
      }
    }
    if (overlap === 0) continue;
    const kind = liftKindOf(spec.key);
    const intent = template.intent;
    const prev = byKind.get(kind);
    if (
      !prev ||
      overlap > prev.overlap ||
      (overlap === prev.overlap &&
        INTENT_RANK[intent] > INTENT_RANK[prev.intent])
    ) {
      byKind.set(kind, { overlap, intent });
    }
  }
  if (byKind.size === 0) return [{ intent: "support" }];
  return Array.from(byKind, ([liftKind, { intent }]) => ({ liftKind, intent }));
}

function recentHistoryFor(
  input: WeekPlanInput,
  weekStart: string,
): RecentSession[] {
  const { logs } = input;
  const recent: RecentSession[] = [];
  const toDays = (date: string): 1 | 2 | 3 | null => {
    const diff = daysBetween(date, weekStart);
    return diff === 1 || diff === 2 || diff === 3 ? diff : null;
  };
  for (const log of logs.run) {
    const daysBeforeMonday = toDays(log.session.localDate);
    if (!daysBeforeMonday) continue;
    const type = log.run.workoutType;
    const runKind =
      type === "long"
        ? "long"
        : type === "threshold" || type === "intervals" || type === "time_trial"
          ? "quality"
          : "easy";
    recent.push({
      daysBeforeMonday,
      modality: "run",
      runKind,
      intent: runKind === "easy" ? "support" : "key",
    });
  }
  for (const log of logs.climb) {
    const daysBeforeMonday = toDays(log.session.localDate);
    if (!daysBeforeMonday) continue;
    const climbKind = log.workoutType ?? "volume";
    recent.push({
      daysBeforeMonday,
      modality: "climb",
      climbKind,
      intent: climbKind === "limit" ? "key" : "support",
    });
  }
  for (const log of logs.lift) {
    const daysBeforeMonday = toDays(log.session.localDate);
    if (!daysBeforeMonday) continue;
    if (!log.sets.some((s) => !s.isWarmup)) continue;
    for (const { liftKind, intent } of classifyLiftLog(log, input)) {
      recent.push({
        daysBeforeMonday,
        modality: "lift",
        ...(liftKind ? { liftKind } : {}),
        intent,
      });
    }
  }
  return recent;
}

function buildSchedulerSessions(
  input: WeekPlanInput,
  raceDay: number | null,
): SchedulerSession[] {
  return DEFAULT_WEEK.map((spec): SchedulerSession => {
    if (spec.modality === "lift") {
      const template = templateFor(input, spec.template);
      return {
        key: spec.key,
        modality: "lift",
        liftKind: liftKindOf(spec.key),
        intent: template?.intent ?? "support",
        intensityClass: template?.intensityClass ?? "moderate",
        requiresGym: false,
        label: template?.name ?? spec.key,
      };
    }
    if (spec.modality === "run") {
      const runKind =
        spec.key === "long" && raceDay !== null
          ? "race"
          : spec.workoutType === "easy"
            ? "easy"
            : spec.workoutType === "long"
              ? "long"
              : "quality";
      return {
        key: spec.key,
        modality: "run",
        runKind,
        intent: spec.intent,
        intensityClass: runKind === "easy" ? "light" : "heavy",
        requiresGym: false,
        label:
          runKind === "race"
            ? "race"
            : runKind === "long"
              ? "long run"
              : runKind === "quality"
                ? "quality run"
                : "easy run",
      };
    }
    return {
      key: spec.key,
      modality: "climb",
      climbKind: spec.workoutType,
      intent: spec.intent,
      intensityClass: spec.workoutType === "limit" ? "heavy" : "moderate",
      requiresGym: true,
      label: spec.workoutType === "limit" ? "limit climb" : "volume climb",
    };
  });
}

/** How many past weeks the run engine looks back over. */
const RUN_HISTORY_WEEKS = 6;

/** The run engine's view of setup and logged runs, in the plan's unit. */
function runHistory(
  input: WeekPlanInput,
  calendar: LiftStateCalendar,
  config: EngineConfig,
): RunHistory {
  const unit = input.settings.distanceUnit;
  const setup = input.settings.onboarding?.run ?? null;
  const logs = input.logs.run.filter(
    (l) => l.session.localDate < input.weekStart,
  );
  const weeks = Array.from({ length: RUN_HISTORY_WEEKS }, (_, i) => {
    const start = addDays(input.weekStart, -7 * (RUN_HISTORY_WEEKS - i));
    const end = addDays(start, 7);
    const actual = logs
      .filter(
        (l) =>
          l.session.localDate >= start &&
          l.session.localDate < end &&
          l.run.workoutType !== "cross_train",
      )
      .reduce(
        (sum, l) =>
          sum +
          (l.run.distanceValue === null
            ? 0
            : toDistanceUnit(
                { value: l.run.distanceValue, unit: l.run.distanceUnit },
                unit,
              )),
        0,
      );
    return {
      type: calendar.weekTypeOf?.(start) ?? ("loading" as const),
      planned: null,
      actual,
    };
  });
  const quality: RunHistory["quality"] = {};
  let lastLongMinutes: number | null = null;
  let lastLongDate = "";
  let lastQualityType: RunHistory["lastQualityType"] = null;
  let lastQualityDate = "";
  // Open-block mode (§5.2): only time trials raise VDOT; a run of quality
  // sessions over target RPE lowers it.
  const check = config.run.fitnessCheck;
  let vdot = vdotFromSetup(setup);
  let overTarget = 0;
  for (const { session, run, planned } of logs) {
    const type = run.workoutType;
    if (
      type === "time_trial" &&
      run.distanceValue !== null &&
      run.durationSec !== null &&
      run.durationSec > 0
    ) {
      const metres =
        toDistanceUnit(
          { value: run.distanceValue, unit: run.distanceUnit },
          "km",
        ) * 1000;
      if (metres >= MIN_VDOT_METRES) {
        vdot = {
          value: vdotFromRace(metres, run.durationSec),
          date: session.localDate,
          source: "time_trial",
        };
        overTarget = 0;
      }
    }
    if (
      (type === "threshold" || type === "intervals") &&
      planned &&
      typeof run.rpe === "number"
    ) {
      if (run.rpe > config.run.targetRpe[type].max) overTarget++;
      else overTarget = 0;
      if (vdot && overTarget >= check.failedSessions) {
        vdot = {
          ...vdot,
          value: vdot.value - check.vdotDrop,
          source: "quality_drop",
        };
        overTarget = 0;
      }
    }
    if (
      (type === "threshold" || type === "intervals") &&
      session.localDate >= lastQualityDate
    ) {
      lastQualityDate = session.localDate;
      lastQualityType = type;
    }
    if ((type === "threshold" || type === "intervals") && planned) {
      const previous = quality[type];
      if (!previous || previous.date <= session.localDate) {
        quality[type] = {
          ...planned,
          completed: run.completed ?? true,
          rpe: run.rpe ?? null,
          date: session.localDate,
        };
      }
    }
    if (
      type === "long" &&
      run.durationSec !== null &&
      session.localDate >= lastLongDate
    ) {
      lastLongDate = session.localDate;
      lastLongMinutes = run.durationSec / 60;
    }
  }
  const sinceCheck = vdot?.date
    ? Math.floor(daysBetween(vdot.date, input.weekStart) / 7)
    : null;
  const fitnessCheckDue: RunHistory["fitnessCheckDue"] =
    sinceCheck === null
      ? {
          code: "fitness_check_due",
          text: vdot
            ? "Fitness check: your setup run has no date."
            : "Fitness check: no race or time trial yet.",
        }
      : sinceCheck >= check.everyWeeks
        ? {
            code: "fitness_check_due",
            text: `Fitness check: ${sinceCheck} weeks since your last VDOT (${vdot!.date}).`,
          }
        : null;
  return {
    vdot,
    fitnessCheckDue,
    setupWeekly: setup
      ? toDistanceUnit(
          { value: setup.weeklyDistance, unit: setup.distanceUnit },
          unit,
        )
      : null,
    weeks,
    quality,
    lastLongMinutes,
    lastQualityType,
  };
}

/**
 * Plans a week (SPEC §3.2, §5.4): the block calendar position, then
 * {@link DEFAULT_WEEK}'s sessions with lift progression and the run/climb
 * engines, plus block, deload and layoff adjustments. Pure, and the same
 * inputs give the same ids, so the phone's provisional week and server line
 * up.
 */
export function planWeek(input: WeekPlanInput): WeekPlan {
  const config = input.config ?? ENGINE_CONFIG;
  const { now, weekStart, settings } = input;
  const calendar = liftCalendarFor(input, config);
  const race = raceWeekOf(input, config, weekStart);
  let liftState = initLiftEngineState(settings.onboarding, config.lift);
  for (const log of input.logs.lift) {
    liftState = updateLiftEngineState(liftState, log, config.lift, calendar);
  }
  const block = blockFor(input, config, liftState, race);
  liftState = applyBlockStallsBeforePlan(
    liftState,
    block.id,
    block.position.startDate,
    config.lift,
    calendar,
  );
  const { position } = block;
  const type = position.type;
  const week: UpsertData<"week"> = {
    id: weekId(weekStart),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    blockId: block.id,
    index: position.index,
    startDate: weekStart,
    type,
    engineVersion: PLAN_VERSION,
  };

  const history = runHistory(input, calendar, config);
  const runRaceWarnings =
    race && race.weeksToRace >= 0
      ? raceWarnings(
          race.race,
          history.vdot?.value ?? null,
          race.race.startDate ?? weekStart,
          config.run,
        )
      : [];
  const repeatLoads =
    type === "loading" &&
    (input.previousWeekMissed ?? 0) >=
      config.scheduler.repeatLoadsMissedThreshold;
  const repeatReason: Reason = {
    code: "repeat_week_loads",
    text: `Repeating last week's loads (${input.previousWeekMissed ?? 0} sessions missed last week).`,
  };
  const planRunsFor = (readiness: Readiness, pain: readonly PainFlag[]) =>
    planRunWeek({
      history,
      weekType: type,
      readiness,
      unit: settings.distanceUnit,
      config: config.run,
      pain,
      race,
      raceWarnings: runRaceWarnings,
      hold: repeatLoads ? repeatReason : null,
    });
  const runPlan = planRunsFor(input.readiness ?? "green", input.pain ?? []);
  const raceRun = runPlan.race;
  const raceDay = raceRun && race ? isoWeekday(race.race.date) : null;
  const schedule = scheduleWeek({
    sessions: buildSchedulerSessions(input, raceDay),
    availability: settings.availability,
    longRunDay: settings.longRunDay ?? null,
    liftFreeDay: settings.liftFreeDay ?? null,
    recentHistory: recentHistoryFor(input, weekStart),
    pinned: raceDay !== null ? [{ key: "long", weekday: raceDay }] : [],
    config,
  });
  const specByKey = new Map(DEFAULT_WEEK.map((s) => [s.key, s]));
  /**
   * Maps the scheduler's placements back onto SessionSpecs; in race week the
   * race takes the pinned long run's slot on race day and runs after race day
   * become easy.
   */
  const scheduledSpecs: SessionSpec[] = schedule.best.placements.flatMap(
    (p) => {
      const base = specByKey.get(p.key);
      if (!base) return [];
      if (
        raceDay !== null &&
        base.modality === "run" &&
        base.key !== "long" &&
        p.weekday > raceDay
      ) {
        return [
          {
            ...base,
            weekday: p.weekday,
            slot: p.slot,
            workoutType: "easy" as const,
            intent: "support" as const,
          },
        ];
      }
      return [{ ...base, weekday: p.weekday, slot: p.slot }];
    },
  );
  let climb = climbEngine.initState(
    settings.onboarding,
    input.onboardingDate ?? null,
  );
  for (const log of input.logs.climb) {
    const deload = isDeloadWeek(calendar.weekTypeOf?.(log.session.localDate));
    climb = climbEngine.update(climb, deload ? { ...log, deload: true } : log);
  }

  const ctxFor = (date: string): EngineContext => {
    const day = input.dailyReadiness?.[date];
    return {
      date,
      weekType: type,
      readiness: day?.readiness ?? input.readiness ?? "green",
      dietPhase: settings.dietPhase ?? "maintain",
      weightUnit: settings.weightUnit,
      distanceUnit: settings.distanceUnit,
      equipment: settings.equipment,
      config,
      pain: day?.pain ?? input.pain ?? [],
    };
  };
  const slots = planSlots(
    input,
    scheduledSpecs,
    liftState,
    position,
    ctxFor,
    config,
  );
  const byId = new Map(input.exercises.map((e) => [e.id, e]));
  const liftDates = input.logs.lift
    .filter((l) => l.sets.some((s) => !s.isWarmup))
    .map((l) => l.session.localDate);

  const sessions: UpsertData<"planned_session">[] = [];
  const items: UpsertData<"planned_item">[] = [];
  const decisions: EngineDecision[] = [];

  for (const spec of scheduledSpecs) {
    const id = plannedSessionId(weekStart, spec.key);
    const date =
      input.existingDates?.[id] ?? addDays(weekStart, spec.weekday - 1);
    const ctx = ctxFor(date);
    const targets: {
      kind: PlannedItemKind;
      exerciseId: string | null;
      targets: Record<string, unknown>;
      reasons: Reason[];
      decision?: Omit<EngineDecision, "plannedItemId">;
    }[] = [];
    let workoutType: string;
    let intent: Intent;
    let templateId: string | null = null;
    let version: string;

    if (spec.modality === "lift") {
      const template = templateFor(input, spec.template);
      workoutType = spec.key;
      intent = template?.intent ?? "support";
      version = LIFT_ENGINE_VERSION;
      if (template) {
        templateId = template.id;
        const planned = template.slots.map((_, i) =>
          slots.get(`${spec.key}:${i}`),
        );
        const resolved = resolveSlots(
          template.slots,
          input.exercises,
          ctx.equipment,
        );
        const resolvedIds = new Set(
          resolved.flatMap((exercise) => (exercise ? [exercise.id] : [])),
        );
        const reentry = layoffReentry(liftDates, date, config.lift.layoff);
        liftDates.push(date);
        template.slots.forEach((slot, i) => {
          const selected = resolved[i];
          const exercise = selected ? (byId.get(selected.id) ?? null) : null;
          const plannedSlot = planned[i];
          const scheme: SlotScheme = {
            sets: plannedSlot?.sets ?? slot.sets,
            repMin: slot.repMin,
            repMax: slot.repMax,
            targetRir: plannedSlot?.targetRir ?? slot.targetRir,
          };
          const state = exercise
            ? (liftState.exercises[exercise.id] ?? null)
            : null;
          const candidates: ProgressionExercise[] = exercise?.substitutionGroup
            ? input.exercises.filter(
                (candidate) =>
                  candidate.substitutionGroup === exercise.substitutionGroup &&
                  !resolvedIds.has(candidate.id),
              )
            : [];
          const layoffHold =
            reentry !== null && exercise?.progressionModel !== "e1rm_rir";
          let progression = exercise
            ? progressExercise(
                state ?? undefined,
                exercise,
                scheme,
                ctx,
                candidates,
                layoffHold,
              )
            : null;
          let itemExercise = exercise;
          let progressionReasons = progression?.reasons ?? [];
          if (progression?.swapTo) {
            const swap = byId.get(progression.swapTo);
            if (swap) {
              const variation = progressExercise(
                liftState.exercises[swap.id],
                swap,
                scheme,
                ctx,
                [],
                layoffHold,
              );
              progressionReasons = [
                ...progression.reasons.filter(
                  (reason) =>
                    reason.code === "plateau_variation" ||
                    reason.code === "pain_swap",
                ),
                ...variation.reasons,
              ];
              progression = variation;
              itemExercise = swap;
            }
          }
          const exerciseId = itemExercise?.id ?? null;
          const dropped = progression?.dropped === true;
          let load = dropped ? null : (progression?.load ?? null);
          const extra: Reason[] = [];
          if (load && isDeloadWeek(type)) {
            const share = config.lift.block.deloadLoad;
            load = scaleLoad(
              weekOneLoad(
                itemExercise === null
                  ? undefined
                  : liftState.exercises[itemExercise.id],
                position.startDate,
              ) ?? load,
              share,
              itemExercise,
              ctx,
            );
            extra.push({
              code: "deload_load",
              text: `${describeLoad(load)}, about ${Math.round(share * 100)}% of week 1's weight.`,
            });
          }
          if (reentry && !dropped) {
            if (itemExercise?.progressionModel === "e1rm_rir") {
              if (load) {
                load = scaleLoad(load, 1 - reentry.cut, itemExercise, ctx);
                extra.push(reentry.reason);
              }
            } else if (itemExercise) {
              extra.push({
                code: "layoff_accessory_hold",
                text: `${reentry.gap} days since your last lift: accessories keep their weight.`,
              });
            }
          }
          let band = dropped ? null : (progression?.band ?? null);
          let rampSets = plannedSlot?.rampSets ?? 0;
          if (repeatLoads && !dropped && !reentry && itemExercise) {
            const exposures = liftState.exercises[itemExercise.id]?.exposures;
            const last = exposures?.[exposures.length - 1];
            const prevTop = last ? topSet(last.sets) : null;
            if (prevTop?.load && load) {
              const prevValue = toWeightUnit(prevTop.load, settings.weightUnit);
              if (load.value > prevValue) {
                load = { value: prevValue, unit: settings.weightUnit };
              }
            }
            if (prevTop?.band && band) {
              band = prevTop.band;
            }
            rampSets = 0;
            extra.push(repeatReason);
          }
          const targetValues = {
            load,
            band,
            sets: dropped
              ? 0
              : Math.max(
                  1,
                  (progression?.sets ?? scheme.sets) -
                    (repeatLoads ? (plannedSlot?.rampSets ?? 0) : 0),
                ),
            repMin: progression?.repMin ?? scheme.repMin,
            repMax: progression?.repMax ?? scheme.repMax,
            targetRir: progression?.targetRir ?? scheme.targetRir,
            restSec: slot.restSec,
            ramp: slot.ramp,
            ...(slot.ramp ? { rampSets } : {}),
            ...(progression?.backOff ? { backOff: progression.backOff } : {}),
            ...(dropped ? { dropped: true } : {}),
          };
          const reasons = [
            ...slotReasons(slot, exercise, input.exercises),
            ...progressionReasons,
            ...(plannedSlot?.reasons ?? []),
            ...extra,
          ];
          targets.push({
            kind: "exercise",
            exerciseId,
            targets: targetValues,
            reasons,
            decision: {
              engineVersion: LIFT_ENGINE_VERSION,
              inputs: {
                date,
                weekType: type,
                blockIndex: position.index,
                slot,
                scheme,
                exerciseId: exercise?.id ?? null,
                state,
                layoffCut:
                  itemExercise?.progressionModel === "e1rm_rir"
                    ? (reentry?.cut ?? null)
                    : null,
              },
              rules: reasons.map((reason) => reason.code),
              outputs: {
                exerciseId,
                targets: targetValues,
                reasons: reasons.map((reason) => reason.text),
              },
            },
          });
        });
      }
    } else if (spec.modality === "run") {
      const dayRun = input.dailyReadiness?.[date]
        ? planRunsFor(ctx.readiness, ctx.pain ?? [])
        : runPlan;
      const dayRace = dayRun.race;
      const isRace = dayRace !== null && spec.key === "long";
      const runType: PlannedRunType = isRace
        ? "time_trial"
        : spec.workoutType === "quality"
          ? dayRun.qualityType
          : spec.workoutType;
      version = RUN_VERSION;
      const { reasons, ...rest } = isRace ? dayRace : dayRun.plan[runType];
      workoutType = rest.workoutType;
      intent =
        rest.workoutType === "cross_train"
          ? "recovery"
          : rest.workoutType === "easy" && spec.workoutType === "quality"
            ? "support"
            : isRace
              ? "key"
              : spec.intent;
      targets.push({
        kind: "run_segment",
        exerciseId: null,
        targets: rest,
        reasons: [
          ...(block.position.deloadReason
            ? [{ code: "reactive_deload", text: block.position.deloadReason }]
            : []),
          ...reasons,
        ],
      });
    } else {
      version = climbEngine.version;
      const { reasons, ...rest } = climbEngine.prescribe(
        climb,
        {
          workoutType: spec.workoutType,
          hold: repeatLoads ? repeatReason : null,
        },
        ctx,
      );
      const painSwap =
        rest.pain !== null && rest.pain.severity >= config.climb.pain.swapFrom;
      workoutType = rest.workoutType;
      intent =
        painSwap || ctx.readiness === "red"
          ? "recovery"
          : rest.workoutType !== spec.workoutType
            ? "support"
            : spec.intent;
      targets.push({
        kind: "climb_block",
        exerciseId: null,
        targets:
          ctx.readiness === "red" || repeatLoads
            ? { ...rest, held: true }
            : rest,
        reasons: [
          ...(block.position.deloadReason
            ? [{ code: "reactive_deload", text: block.position.deloadReason }]
            : []),
          ...reasons,
          ...(repeatLoads &&
          !reasons.some((r) => r.code === "repeat_week_loads")
            ? [repeatReason]
            : []),
        ],
      });
    }

    sessions.push({
      id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      weekId: week.id,
      date,
      slot: spec.slot,
      modality: spec.modality,
      workoutType,
      templateId,
      intent,
      status: "planned",
      generatedBy: `engine@${version}`,
    });
    targets.forEach((t, position) => {
      const plannedId = plannedItemId(id, position);
      items.push({
        id: plannedId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        plannedSessionId: id,
        position,
        kind: t.kind,
        exerciseId: t.exerciseId,
        targets: t.targets,
        reasons: t.reasons.map((r) => r.text),
      });
      if (t.decision) {
        decisions.push({ ...t.decision, plannedItemId: plannedId });
      }
    });
  }

  return {
    block: block.row,
    endedBlock: block.ended ?? null,
    week,
    sessions,
    items,
    decisions,
    schedule,
  };
}
