import {
  e1rmOf,
  e1rmSeries,
  ENGINE_CONFIG,
  groupLogs,
  hardSetsByMuscle,
  toWeightUnit,
} from "@workout-app/engine";
import {
  addDays,
  localDateAt,
  MAIN_LIFTS,
  weekId,
  weekStartOf,
  type Exercise,
  type SetLog,
  type WeightUnit,
} from "@workout-app/shared";
import { isBodyweight, isTimedHold } from "../players/lift-log";
import { readSettings } from "../settings/settings";
import type { LocalDb } from "../sync/local-db";

/** How many weeks of hard sets are shown, the current one included. */
export const HARD_SET_WEEKS = 12;

/** A logged set that no other set of the lift matches in both load and reps. */
export type LiftRecord = Pick<
  SetLog,
  "loadValue" | "loadUnit" | "band" | "reps"
> & {
  /** The first day it was done. */
  date: string;
  logId: string;
};

export type LiftProgress = {
  exerciseId: string;
  name: string;
  exercise: Exercise | null;
  bodyweight: boolean;
  timed: boolean;
  /**
   * The engine's estimate after each day trained, oldest first, in the
   * settings unit (per dumbbell on dumbbell lifts). Empty for timed holds and
   * bodyweight moves, where an estimate from added load means nothing.
   */
  e1rm: { date: string; value: number }[];
  /** The set implying the highest 1RM if taken to failure (Epley). */
  bestSet: (LiftRecord & { e1rm: number }) | null;
  /** Grouped by band, heaviest first. */
  records: LiftRecord[];
};

export type LiftingProgress = {
  unit: WeightUnit;
  /** Main lifts first, then the rest by name. */
  lifts: LiftProgress[];
  /** Mondays, oldest first, from the first week lifted; at most {@link HARD_SET_WEEKS}. */
  weeks: string[];
  /** `hardSets` lines up with `weeks`. Most sets first. */
  muscles: { muscle: string; hardSets: number[] }[];
  /** Weekly hard-set cap per muscle group. */
  cap: number;
};

type Done = LiftRecord & { load: number };

/** Loads that differ only by unit-conversion noise count as the same. */
const comparable = (set: SetLog, unit: WeightUnit) =>
  set.loadValue === null || set.loadUnit === null
    ? 0
    : Math.round(
        toWeightUnit({ value: set.loadValue, unit: set.loadUnit }, unit) * 1e6,
      ) / 1e6;

function records(sets: readonly Done[]): LiftRecord[] {
  const sorted = [...sets].sort(
    (a, b) =>
      (a.band ?? "").localeCompare(b.band ?? "") ||
      b.load - a.load ||
      b.reps - a.reps ||
      a.date.localeCompare(b.date),
  );
  const found: LiftRecord[] = [];
  let band: string | null | undefined;
  let most = 0;
  for (const set of sorted) {
    if (set.band !== band) {
      band = set.band;
      most = 0;
    }
    if (set.reps <= most) continue;
    most = set.reps;
    found.push(set);
  }
  return found;
}

function bestSet(sets: readonly Done[]): LiftProgress["bestSet"] {
  let best: LiftProgress["bestSet"] = null;
  // Oldest first, so a tie keeps the day it was first done.
  for (const { load, ...set } of sets) {
    if (load <= 0 || set.reps > ENGINE_CONFIG.lift.maxRepsPlusRir) continue;
    const e1rm = e1rmOf(load, set.reps, 0);
    if (!best || e1rm > best.e1rm + 1e-6) best = { ...set, e1rm };
  }
  return best;
}

/** Lifting progress from the device's copy, unsynced sessions included (§6.6). */
export async function readLiftingProgress(
  db: LocalDb,
  today: string,
): Promise<LiftingProgress> {
  const tables = (
    [
      "session_log",
      "set_log",
      "planned_item",
      "exercise",
      "week",
      "settings",
    ] as const
  ).map((name) => db.rows(name));
  const [sessions, sets, items, exercises, weekRows, settings] =
    await db.transaction("r", tables, () =>
      Promise.all([
        db.rows("session_log").toArray(),
        db.rows("set_log").toArray(),
        db.rows("planned_item").toArray(),
        db.rows("exercise").toArray(),
        db.rows("week").toArray(),
        readSettings(),
      ]),
    );
  const unit = settings.weightUnit;
  const logs = groupLogs({
    sessions: sessions.filter((s) => s.modality === "lift"),
    sets,
    runs: [],
    ascents: [],
    items,
  }).lift;

  const weekTypes = new Map(
    weekRows.filter((w) => w.deletedAt === null).map((w) => [w.id, w.type]),
  );
  // Targets and deload weeks, so the estimates are the planner's.
  const series = e1rmSeries(
    settings.onboarding,
    settings.onboarding
      ? localDateAt(settings.timezone, settings.onboarding.completedAt)
      : null,
    logs,
    ENGINE_CONFIG.lift,
    {
      weekTypeOf: (date) => weekTypes.get(weekId(weekStartOf(date))) ?? null,
    },
  );

  const done = new Map<string, Done[]>();
  const liftDates = new Map(
    sessions
      .filter((s) => s.modality === "lift" && s.deletedAt === null)
      .map((s) => [s.id, s.localDate]),
  );
  // Oldest first; the table's own order is by id.
  const working = sets
    .flatMap((set) => {
      const date = liftDates.get(set.sessionLogId);
      return set.deletedAt === null &&
        !set.isWarmup &&
        set.reps >= 1 &&
        date !== undefined
        ? [{ set, date, logId: set.sessionLogId }]
        : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const { set, date, logId } of working) {
    const list = done.get(set.exerciseId) ?? [];
    list.push({
      loadValue: set.loadValue,
      loadUnit: set.loadUnit,
      band: set.band,
      reps: set.reps,
      date,
      logId,
      load: comparable(set, unit),
    });
    done.set(set.exerciseId, list);
  }

  const byId = new Map(exercises.map((e) => [e.id, e]));
  const mainRank = (id: string) => {
    const rank = MAIN_LIFTS.findIndex((lift) => lift.exerciseId === id);
    return rank === -1 ? MAIN_LIFTS.length : rank;
  };
  const ids = new Set([...done.keys(), ...series.map((p) => p.exerciseId)]);
  const lifts = [...ids]
    .map((exerciseId): LiftProgress => {
      const exercise = byId.get(exerciseId) ?? null;
      const bodyweight = isBodyweight(exercise);
      const timed = isTimedHold(exercise);
      const mine = done.get(exerciseId) ?? [];
      const estimated = !bodyweight && !timed;
      return {
        exerciseId,
        name: exercise?.name ?? "Unknown exercise",
        exercise,
        bodyweight,
        timed,
        e1rm: estimated
          ? series
              .filter((p) => p.exerciseId === exerciseId)
              .map((p) => ({
                date: p.date,
                value: toWeightUnit(p.e1rm, unit),
              }))
          : [],
        bestSet: estimated ? bestSet(mine) : null,
        records: records(mine),
      };
    })
    .sort(
      (a, b) =>
        mainRank(a.exerciseId) - mainRank(b.exerciseId) ||
        a.name.localeCompare(b.name),
    );

  const thisWeek = weekStartOf(today);
  const first = working[0] ? weekStartOf(working[0].date) : null;
  const weeks = Array.from({ length: HARD_SET_WEEKS }, (_, i) =>
    addDays(thisWeek, -7 * (HARD_SET_WEEKS - 1 - i)),
  ).filter((week) => first !== null && week >= first);
  const liveExercises = new Map(
    exercises.filter((e) => e.deletedAt === null).map((e) => [e.id, e]),
  );
  const perWeek = weeks.map((week) =>
    hardSetsByMuscle(
      logs
        .filter((log) => weekStartOf(log.session.localDate) === week)
        .flatMap((log) => log.sets),
      liveExercises,
    ),
  );
  const total = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  const muscles = [...new Set(perWeek.flatMap((week) => [...week.keys()]))]
    .map((muscle) => ({
      muscle,
      hardSets: perWeek.map((week) => week.get(muscle) ?? 0),
    }))
    .sort(
      (a, b) =>
        total(b.hardSets) - total(a.hardSets) ||
        a.muscle.localeCompare(b.muscle),
    );

  return {
    unit,
    lifts,
    weeks,
    muscles,
    cap: ENGINE_CONFIG.lift.block.hardSetCap,
  };
}
