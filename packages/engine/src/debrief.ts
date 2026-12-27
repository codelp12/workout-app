import {
  addDays,
  isTimedHold,
  type DietPhase,
  type DistanceUnit,
  type Equipment,
  type Onboarding,
  type Weight,
  type WeightUnit,
  type WeekType,
} from "@workout-app/shared";
import { type EngineConfig, type RunWorkoutType } from "./config.js";
import { gradeAt, gradeIndex } from "./grades.js";
import {
  progressExercise,
  type ProgressionExercise,
  type SlotScheme,
} from "./lift/progression.js";
import {
  e1rmOf,
  initLiftEngineState,
  isCalibrating,
  judgeExposure,
  updateLiftEngineState,
} from "./lift/state.js";
import {
  runFeedback,
  type LoggedRun,
  type WeekVolume,
} from "./run/feedback.js";
import type { RunTargets } from "./run/plan.js";
import type { ClimbAscent } from "./climb/state.js";
import {
  implementOf,
  type LiftSessionLog,
  type LiftSet,
} from "./stubs/lift.js";
import { isDeloadWeek, type PainFlag, type Reason } from "./types.js";
import { formatAmount, toWeightUnit } from "./units.js";

/*
 * Post-session debriefs (SPEC §5.5): each builder returns the modality's lines,
 * and `weekStanding` the closing one, five lines at most together.
 */

const EPSILON = 1e-6;

/** The first `shown` items joined, then how many were left out. */
function listed(items: readonly string[], shown: number): string {
  const rest = items.length - shown;
  return `${items.slice(0, shown).join("; ")}${rest > 0 ? `; +${rest} more` : ""}`;
}

/** A planned session of the week, and the date its log was finished, if it was. */
export type StandingSession = { date: string; doneOn: string | null };

/**
 * "behind" when a session from before `asOf` isn't done by then, else "ahead"
 * when a session from after it already is, else "on track". A session still
 * due on `asOf` itself isn't behind yet. Null when nothing was planned.
 */
export function weekStanding(
  planned: readonly StandingSession[],
  asOf: string,
): Reason | null {
  if (planned.length === 0) return null;
  const done = (s: StandingSession) => s.doneOn !== null && s.doneOn <= asOf;
  const standing = planned.some((s) => s.date < asOf && !done(s))
    ? "behind"
    : planned.some((s) => s.date > asOf && done(s))
      ? "ahead"
      : "on track";
  return {
    code: "week_standing",
    text: `Week: ${standing} · ${planned.filter(done).length} of ${planned.length} sessions done.`,
  };
}

export type LiftDebriefInput = {
  /** The session being debriefed, with its planned targets. */
  log: LiftSessionLog;
  /** Every lift session before it, oldest first. */
  history: readonly LiftSessionLog[];
  onboarding: Onboarding | null;
  /** The whole library, so a pain or plateau swap can be seen. */
  exercises: readonly ProgressionExercise[];
  /**
   * The template slot behind each planned exercise, by exercise id. The
   * logged target may already be extended or shifted, so progression starts
   * from the slot; an exercise without one gets no next-time target.
   */
  slots: Readonly<Record<string, SlotScheme>>;
  /** Listed first among the next-time targets. */
  mainLiftIds: readonly string[];
  weekTypeOf: (date: string) => WeekType | null;
  /** Pain flagged on the session's day. */
  pain: readonly PainFlag[];
  equipment: Equipment;
  weightUnit: WeightUnit;
  distanceUnit: DistanceUnit;
  dietPhase: DietPhase;
  config: EngineConfig;
};

const isBodyweightMove = (exercise: ProgressionExercise) =>
  implementOf(exercise) === null && exercise.equipment.includes("bodyweight");

const workingSets = (log: LiftSessionLog, exerciseId: string): LiftSet[] =>
  log.sets
    .filter((s) => s.exerciseId === exerciseId && !s.isWarmup && s.reps >= 1)
    .map((s) => ({
      load:
        s.loadValue === null || s.loadUnit === null
          ? null
          : { value: s.loadValue, unit: s.loadUnit },
      band: s.band,
      reps: s.reps,
      rir: s.rir,
    }));

/**
 * The session's record on one exercise, if any. An estimated 1RM counts reps
 * as done (no RIR bonus), so effort choices can't fake one. Otherwise a rep
 * record is a weight heavier than any before, or more reps than ever at that
 * weight or heavier on a weight used before. Bands only compare with the same
 * band. A first session has nothing to beat.
 */
function record(
  exercise: ProgressionExercise,
  sets: readonly LiftSet[],
  earlier: readonly LiftSet[],
  input: LiftDebriefInput,
): string | null {
  if (earlier.length === 0) return null;
  const unit = input.weightUnit;
  const timed = isTimedHold(exercise);
  const bodyweight = isBodyweightMove(exercise);
  const load = (s: LiftSet) => (s.load ? toWeightUnit(s.load, unit) : 0);

  if (!timed && !bodyweight) {
    const best = (list: readonly LiftSet[]) =>
      Math.max(
        0,
        ...list
          .filter((s) => s.reps <= input.config.lift.maxRepsPlusRir)
          .map((s) => e1rmOf(load(s), s.reps, 0)),
      );
    const now = best(sets);
    const before = best(earlier);
    if (before > 0 && now > before + EPSILON)
      return `${exercise.name} e1RM ${formatAmount(Math.round(now), unit)}`;
  }

  const beaten = sets
    .filter((set) => {
      const same = earlier.filter((e) => e.band === set.band);
      if (same.length === 0) return false;
      if (same.every((e) => load(set) > load(e) + EPSILON)) return true;
      return (
        same.some((e) => Math.abs(load(e) - load(set)) <= EPSILON) &&
        !same.some((e) => load(e) >= load(set) - EPSILON && e.reps >= set.reps)
      );
    })
    .sort((a, b) => load(b) - load(a) || b.reps - a.reps)[0];
  if (!beaten) return null;
  const amount = beaten.load && formatAmount(load(beaten), unit);
  const what = amount
    ? bodyweight
      ? `Bodyweight + ${amount}`
      : amount
    : (beaten.band ?? "Bodyweight");
  return `${exercise.name} ${what} × ${beaten.reps}${timed ? " s" : ""}`;
}

/**
 * Lifting: records, targets met or missed, and what the progression rules
 * give next time from this result. Block, deload and readiness changes are
 * applied when that session is planned, so next-time shows load and reps only.
 */
export function liftDebrief(input: LiftDebriefInput): Reason[] {
  const { log, history, config } = input;
  const date = log.session.localDate;
  const byId = new Map(input.exercises.map((e) => [e.id, e]));
  const done = [...new Set(log.sets.map((s) => s.exerciseId))].flatMap((id) => {
    const exercise = byId.get(id);
    const sets = workingSets(log, id);
    return exercise && sets.length > 0 ? [{ exercise, sets }] : [];
  });
  if (done.length === 0) return [];

  const calendar = { weekTypeOf: input.weekTypeOf };
  let state = initLiftEngineState(input.onboarding, config.lift);
  for (const earlier of history)
    state = updateLiftEngineState(state, earlier, config.lift, calendar);
  const before = state;
  state = updateLiftEngineState(state, log, config.lift, calendar);

  const records: string[] = [];
  let compared = false;
  const judged: { name: string; missed: boolean }[] = [];
  const next: { rank: number; text: string }[] = [];
  const deload = isDeloadWeek(input.weekTypeOf(date));

  for (const { exercise, sets } of done) {
    const earlier = history.flatMap((l) => workingSets(l, exercise.id));
    compared ||= earlier.length > 0;
    const found = record(exercise, sets, earlier, input);
    if (found) records.push(found);

    const target = log.targets?.[exercise.id];
    if (!target) continue;
    const calibrating = isCalibrating(
      {
        firstLoggedDate: before.exercises[exercise.id]?.firstLoggedDate ?? null,
      },
      date,
      config.lift,
    );
    const outcome = judgeExposure(
      sets,
      target,
      calibrating ? config.lift.calibration.missToleranceReps : 0,
      config.lift,
    );
    if (outcome !== null)
      judged.push({ name: exercise.name, missed: outcome === "missed" });
    const slot = input.slots[exercise.id];
    if (deload || !slot) continue;

    const planned = progressExercise(
      state.exercises[exercise.id],
      exercise,
      { ...slot, targetRir: target.targetRir },
      {
        date: addDays(date, 1),
        weekType: "loading",
        readiness: "green",
        dietPhase: input.dietPhase,
        pain: input.pain,
        weightUnit: input.weightUnit,
        distanceUnit: input.distanceUnit,
        equipment: input.equipment,
        config,
      },
      input.exercises.filter(
        (e) =>
          e.id !== exercise.id &&
          exercise.substitutionGroup !== null &&
          e.substitutionGroup === exercise.substitutionGroup,
      ),
    );
    if (planned.dropped || planned.swapTo) continue;
    const changed = differs(planned.load, target.load, input.weightUnit)
      ? true
      : planned.band !== target.band;
    const amount =
      planned.load && formatAmount(planned.load.value, planned.load.unit);
    const what = amount
      ? isBodyweightMove(exercise)
        ? `Bodyweight + ${amount}`
        : amount
      : planned.band;
    next.push({
      rank: changed
        ? 0
        : outcome === "missed"
          ? 1
          : input.mainLiftIds.includes(exercise.id)
            ? 2
            : 3,
      text: `${exercise.name} ${what ? `${what} ` : ""}× ${planned.repMin}–${planned.repMax}${isTimedHold(exercise) ? " s" : ""}`,
    });
  }

  const lines: Reason[] = [
    {
      code: "prs",
      text:
        records.length > 0
          ? `PRs: ${listed(records, 3)}.`
          : compared
            ? "No new PRs."
            : "First time logged: PRs count from next session.",
    },
  ];
  if (judged.length > 0) {
    const missed = judged.filter((j) => j.missed).map((j) => j.name);
    lines.push({
      code: "targets",
      text:
        missed.length === 0
          ? `Targets: all ${judged.length} met.`
          : `Targets: ${judged.length - missed.length} of ${judged.length} met. Missed: ${listed(missed, 3)}.`,
    });
  }
  if (deload) {
    lines.push({
      code: "next_target",
      text: "Deload week: next targets come from your loading weeks.",
    });
  } else if (next.length > 0) {
    lines.push({
      code: "next_target",
      // A stable sort, so equal ranks keep the session's order.
      text: `Next time: ${listed(
        next.sort((a, b) => a.rank - b.rank).map((n) => n.text),
        3,
      )}.`,
    });
  }
  return lines;
}

const differs = (a: Weight | null, b: Weight | null, unit: WeightUnit) =>
  a === null || b === null
    ? a !== b
    : Math.abs(toWeightUnit(a, unit) - toWeightUnit(b, unit)) > EPSILON;

export type RunDebriefInput = {
  planned: Partial<RunTargets> | null;
  run: LoggedRun & { rpe: number | null; completed: boolean };
  /** The week's volume up to and including this run. */
  week: WeekVolume | null;
  config: EngineConfig["run"];
};

/** Running: planned versus actual, pace, an effort verdict and week volume. */
export function runDebrief(input: RunDebriefInput): Reason[] {
  const { run, config } = input;
  const feedback = runFeedback(input);
  const join = (
    code: string,
    codes: readonly string[],
    lead = "",
  ): Reason[] => {
    const text = [
      lead,
      ...feedback.filter((r) => codes.includes(r.code)).map((r) => r.text),
    ]
      .filter(Boolean)
      .join(" ");
    return text ? [{ code, text }] : [];
  };

  const sameType =
    input.planned?.workoutType === undefined ||
    input.planned.workoutType === run.workoutType;
  const target =
    (sameType ? input.planned?.targetRpe : undefined) ??
    config.targetRpe[run.workoutType as RunWorkoutType];
  let verdict = "";
  if (run.rpe !== null && target) {
    const range =
      target.min === target.max
        ? `${target.min}`
        : `${target.min}–${target.max}`;
    verdict =
      run.rpe > target.max
        ? `Effort: RPE ${run.rpe}, harder than the ${range} target.`
        : run.rpe < target.min
          ? `Effort: RPE ${run.rpe}, easier than the ${range} target.`
          : `Effort: RPE ${run.rpe}, on target (${range}).`;
  }
  const slow = feedback.some((r) => r.code === "slow_down");

  return [
    ...join(
      "planned_vs_actual",
      ["distance_vs_plan", "time_vs_plan", "time_vs_goal"],
      run.completed ? "" : "Cut short.",
    ),
    ...join("pace", [
      "rep_pace_vs_plan",
      "pace_vs_plan",
      "reps_even",
      "reps_uneven",
    ]),
    ...join(slow ? "slow_down" : "effort", ["slow_down"], verdict),
    ...join("week_vs_plan", ["week_vs_plan"]),
  ];
}

export type ClimbDebriefInput = {
  ascents: readonly ClimbAscent[];
  /** Every ascent from earlier sessions, one array per session. */
  history: readonly (readonly ClimbAscent[])[];
  projects: readonly { id: string; name: string; grade: string }[];
};

const DISCIPLINES = ["boulder", "route"] as const;

/** Climbing: the session's send pyramid, hardest send and project progress. */
export function climbDebrief(input: ClimbDebriefInput): Reason[] {
  if (input.ascents.length === 0) return [];
  const sends = (ascents: readonly ClimbAscent[], d: "boulder" | "route") =>
    ascents.flatMap((a) => {
      const index = a.style === "attempt" ? null : gradeIndex(d, a.grade);
      return index === null ? [] : [index];
    });
  const pyramids: string[] = [];
  const hardest: string[] = [];
  let newBest = false;
  for (const discipline of DISCIPLINES) {
    const now = sends(input.ascents, discipline);
    if (now.length === 0) continue;
    const grades = [...new Set(now)].sort((a, b) => b - a);
    const rows = grades
      .slice(0, 4)
      .map(
        (g) => `${now.filter((i) => i === g).length}×${gradeAt(discipline, g)}`,
      );
    const easier = now.filter((i) => grades.indexOf(i) >= 4).length;
    pyramids.push(
      `${rows.join(" · ")}${easier > 0 ? ` · ${easier} easier` : ""}`,
    );
    const top = grades[0]!;
    const before = sends(input.history.flat(), discipline);
    const best = before.length > 0 && top > Math.max(...before);
    newBest ||= best;
    hardest.push(`${gradeAt(discipline, top)}${best ? " (a new best)" : ""}`);
  }

  const lines: Reason[] = [
    {
      code: "pyramid",
      text:
        pyramids.length > 0
          ? `Pyramid: ${pyramids.join("; ")}.`
          : "No sends this session.",
    },
  ];
  if (hardest.length > 0)
    lines.push({
      code: newBest ? "new_best" : "hardest_send",
      text: `Hardest send: ${hardest.join(" and ")}.`,
    });

  const projects = input.projects.flatMap((project) => {
    const on = (ascents: readonly ClimbAscent[]) =>
      ascents.filter((a) => a.projectId === project.id);
    const now = on(input.ascents);
    if (now.length === 0) return [];
    const sessions = [...input.history.map(on), now].filter(
      (s) => s.length > 0,
    );
    const attempts = (list: readonly ClimbAscent[]) =>
      list.reduce((sum, a) => sum + a.attempts, 0);
    const today = attempts(now);
    const total = attempts(sessions.flat());
    const result = now.some((a) => a.style !== "attempt") ? "sent" : "not sent";
    return [
      `${project.name} (${project.grade}) ${result}, ${today} ${today === 1 ? "attempt" : "attempts"} today, ${total} over ${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`,
    ];
  });
  if (projects.length > 0)
    lines.push({
      code: "projects",
      text: `Projects: ${listed(projects, 2)}.`,
    });
  return lines;
}
