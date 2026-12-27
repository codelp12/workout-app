import {
  addDays,
  weekStartOf,
  type Exercise,
  type WeekType,
} from "@workout-app/shared";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";
import { modelOf } from "./lift/progression.js";
import {
  judgeExposure,
  loggedRir,
  sessionEstimate,
  sessionEstimates,
  type LiftEngineState,
} from "./lift/state.js";
import { assessReadiness, type ReadinessEntry } from "./readiness.js";
import type { LiftSessionLog, LiftSet, LiftTarget } from "./stubs/lift.js";
import { isDeloadWeek } from "./types.js";

export type ReactiveDeloadSignalCode =
  | "falling_e1rm"
  | "rising_rpe_flat_perf"
  | "low_readiness_days"
  | "persistent_soreness";

export type ReactiveDeloadSignal = {
  code: ReactiveDeloadSignalCode;
  text: string;
};

export type ReactiveDeloadBlockReason =
  "first_two_weeks" | "already_deloaded" | "scheduled_deload";

export type ReactiveDeloadAssessment = {
  triggered: boolean;
  blockedBy: ReactiveDeloadBlockReason | null;
  signals: ReactiveDeloadSignal[];
  summary: string | null;
};

export type SessionRpeSample = {
  localDate: string;
  rpe: number | null;
};

export type ReactiveDeloadInput = {
  blockId: string;
  blockStart: string;
  blockWeekCount: number;
  /** 0-based index of `weekStart` inside the block (week 1 = 0, week 3 = 2). */
  weekIndex: number;
  weekStart: string;
  priorWeeks?: readonly {
    blockId: string;
    startDate: string;
    type: WeekType;
    deletedAt: number | null;
  }[];
  liftState: LiftEngineState;
  /** Full lift session logs so earlier block peaks aren't truncated by `exposuresKept`. */
  liftLogs?: readonly LiftSessionLog[];
  exercises: readonly Pick<Exercise, "id" | "progressionModel">[];
  sessions?: readonly SessionRpeSample[];
  checkins?: readonly (ReadinessEntry & { deletedAt: number | null })[];
};

const mean = (xs: readonly number[]) =>
  xs.reduce((sum, x) => sum + x, 0) / xs.length;

function blockExposuresByExercise(
  input: ReactiveDeloadInput,
): Map<string, { sets: LiftSet[]; target: LiftTarget | null }[]> | null {
  if (!input.liftLogs) return null;
  const deloadStarts = new Set(
    (input.priorWeeks ?? [])
      .filter((w) => w.deletedAt === null && isDeloadWeek(w.type))
      .map((w) => w.startDate),
  );
  const byExercise = new Map<
    string,
    { sets: LiftSet[]; target: LiftTarget | null }[]
  >();
  const sorted = [...input.liftLogs].sort((a, b) =>
    a.session.localDate.localeCompare(b.session.localDate),
  );
  for (const log of sorted) {
    const date = log.session.localDate;
    if (date < input.blockStart || date >= input.weekStart) continue;
    if (deloadStarts.has(weekStartOf(date))) continue;
    const perExercise = new Map<string, LiftSet[]>();
    for (const set of log.sets) {
      if (set.isWarmup || set.reps < 1) continue;
      const list = perExercise.get(set.exerciseId) ?? [];
      list.push({
        load:
          set.loadValue !== null && set.loadUnit !== null
            ? { value: set.loadValue, unit: set.loadUnit }
            : null,
        band: set.band,
        reps: set.reps,
        rir: set.rir,
      });
      perExercise.set(set.exerciseId, list);
    }
    for (const [exerciseId, sets] of perExercise) {
      const list = byExercise.get(exerciseId) ?? [];
      list.push({ sets, target: log.targets?.[exerciseId] ?? null });
      byExercise.set(exerciseId, list);
    }
  }
  return byExercise;
}

function fallingMainLifts(
  input: ReactiveDeloadInput,
  config: EngineConfig,
): number {
  const fromLogs = blockExposuresByExercise(input);
  let count = 0;
  for (const exercise of input.exercises) {
    if (modelOf(exercise) !== "e1rm_rir") continue;
    const sessionSets: readonly {
      sets: readonly LiftSet[];
      target: LiftTarget | null;
    }[] = fromLogs
      ? (fromLogs.get(exercise.id) ?? [])
      : (input.liftState.exercises[exercise.id]?.exposures
          .filter(
            (exposure) =>
              exposure.source === "log" &&
              !exposure.deload &&
              exposure.date >= input.blockStart &&
              exposure.date < input.weekStart,
          )
          .map((exposure) => ({
            sets: exposure.sets,
            target: exposure.target ?? null,
          })) ?? []);
    const estimates: { exact: number | null; best: number }[] = [];
    for (const { sets, target } of sessionSets) {
      const missed =
        target !== null &&
        judgeExposure(sets, target, 0, config.lift) === "missed";
      const { exact, bound } = sessionEstimates(
        sets,
        "lb",
        config.lift,
        missed,
      );
      const best =
        exact === null
          ? bound
          : bound === null
            ? exact
            : Math.max(exact, bound);
      if (best !== null) estimates.push({ exact, best });
    }
    if (estimates.length < 2) continue;
    const latest = estimates.at(-1)!;
    // Easy 3+ RIR sets only give a lower bound, never proof of falling strength.
    if (latest.exact === null) continue;
    const priorPeak = Math.max(...estimates.slice(0, -1).map((e) => e.best));
    if (latest.best < priorPeak * (1 - config.deload.e1rmDropEpsilon)) {
      count++;
    }
  }
  return count;
}

function hasRecentLiftImprovement(
  liftState: LiftEngineState,
  recentStart: string,
  weekStart: string,
  config: EngineConfig,
): boolean {
  for (const state of Object.values(liftState.exercises)) {
    const logged = state.exposures.filter(
      (e) => e.source === "log" && !e.deload && e.date < weekStart,
    );
    const recent = logged.filter((e) => e.date >= recentStart);
    if (recent.length === 0) continue;

    // Improved e1RM estimate over any prior exposure.
    const prior = logged.filter((e) => e.date < recentStart);
    if (prior.length > 0) {
      const priorBest = Math.max(
        ...prior
          .map((e) => sessionEstimate(e.sets, "lb", config.lift))
          .filter((x): x is number => x !== null),
        -Infinity,
      );
      const recentBest = Math.max(
        ...recent
          .map((e) => sessionEstimate(e.sets, "lb", config.lift))
          .filter((x): x is number => x !== null),
        -Infinity,
      );
      if (
        Number.isFinite(priorBest) &&
        Number.isFinite(recentBest) &&
        recentBest > priorBest * (1 + config.deload.e1rmDropEpsilon)
      ) {
        return true;
      }

      // Improved unweighted / band-assisted reps (or hold seconds) at the same
      // resistance without losing RIR.
      const priorBestUnweighted = new Map<
        string,
        { reps: number; rir: number }
      >();
      for (const exposure of prior) {
        for (const set of exposure.sets) {
          if (set.load !== null || set.reps < 1) continue;
          const key = set.band ?? "";
          const rir = loggedRir(set);
          const cur = priorBestUnweighted.get(key);
          if (
            !cur ||
            set.reps > cur.reps ||
            (set.reps === cur.reps && rir > cur.rir)
          ) {
            priorBestUnweighted.set(key, { reps: set.reps, rir });
          }
        }
      }
      for (const exposure of recent) {
        for (const set of exposure.sets) {
          if (set.load !== null || set.reps < 1) continue;
          const prev = priorBestUnweighted.get(set.band ?? "");
          if (prev && set.reps > prev.reps && loggedRir(set) >= prev.rir) {
            return true;
          }
        }
      }
    }

    if (
      state.lastIncreaseDate !== null &&
      state.lastIncreaseDate >= recentStart &&
      state.lastIncreaseDate < weekStart &&
      (state.lastOutcome === "beat" || state.lastOutcome === "top")
    ) {
      return true;
    }
  }
  return false;
}

function risingRpeWithFlatPerformance(
  input: ReactiveDeloadInput,
  config: EngineConfig,
): ReactiveDeloadSignal | null {
  const cfg = config.deload;
  const sessions = input.sessions ?? [];
  const recentStart = addDays(input.weekStart, -cfg.rpeWindowDays);
  const priorStart = addDays(input.weekStart, -cfg.rpeWindowDays * 2);

  const recentRpes: number[] = [];
  const priorRpes: number[] = [];
  for (const s of sessions) {
    if (s.rpe === null) continue;
    if (s.localDate >= recentStart && s.localDate < input.weekStart) {
      recentRpes.push(s.rpe);
    } else if (s.localDate >= priorStart && s.localDate < recentStart) {
      priorRpes.push(s.rpe);
    }
  }
  if (
    recentRpes.length < cfg.minRpeSessionsPerWindow ||
    priorRpes.length < cfg.minRpeSessionsPerWindow
  ) {
    return null;
  }
  const rise = mean(recentRpes) - mean(priorRpes);
  if (rise < cfg.rpeRiseMin) return null;
  if (
    hasRecentLiftImprovement(
      input.liftState,
      recentStart,
      input.weekStart,
      config,
    )
  ) {
    return null;
  }
  return {
    code: "rising_rpe_flat_perf",
    text: `session RPE rose by ${rise.toFixed(1)} with flat performance`,
  };
}

function readinessAndSorenessSignals(
  input: ReactiveDeloadInput,
  config: EngineConfig,
): ReactiveDeloadSignal[] {
  const cfg = config.deload;
  const liveCheckins = (input.checkins ?? []).filter(
    (c) => c.deletedAt === null,
  );
  if (liveCheckins.length === 0) return [];

  const windowStart = addDays(input.weekStart, -cfg.readinessWindowDays);
  const recentByDate = new Map<string, ReadinessEntry>();
  for (const c of liveCheckins) {
    if (c.date >= windowStart && c.date < input.weekStart) {
      recentByDate.set(c.date, c);
    }
  }

  let lowReadinessDays = 0;
  let soreDays = 0;
  for (const checkin of recentByDate.values()) {
    const assessment = assessReadiness(checkin, liveCheckins, config);
    if (
      assessment.effectiveReadiness === "yellow" ||
      assessment.effectiveReadiness === "red"
    ) {
      lowReadinessDays++;
    }
    const maxSoreness = Math.max(
      checkin.soreness.legs,
      checkin.soreness.upperPush,
      checkin.soreness.upperPull,
      checkin.soreness.forearmsFingers,
    );
    if (maxSoreness >= cfg.sorenessMinLevel) {
      soreDays++;
    }
  }

  const out: ReactiveDeloadSignal[] = [];
  if (lowReadinessDays >= cfg.minLowReadinessDays) {
    out.push({
      code: "low_readiness_days",
      text: `readiness yellow or red on ${lowReadinessDays} of the last ${cfg.readinessWindowDays} days`,
    });
  }
  if (soreDays >= cfg.minSoreDays) {
    out.push({
      code: "persistent_soreness",
      text: `persistent soreness on ${soreDays} of the last ${cfg.readinessWindowDays} days`,
    });
  }
  return out;
}

/**
 * Evaluates the four reactive-deload signals (SPEC §5.1, §5.4):
 * 1. e1RM falling on 2+ main lifts
 * 2. Session RPE rising with flat performance
 * 3. Readiness yellow or red on 3+ of the last 7 days
 * 4. Persistent soreness
 *
 * Fires when 2+ signals hold, never in the first two weeks of a block, and at
 * most once per block. Pure and deterministic.
 */
export function assessReactiveDeload(
  input: ReactiveDeloadInput,
  config: EngineConfig = ENGINE_CONFIG,
): ReactiveDeloadAssessment {
  const cfg = config.deload;
  const signals: ReactiveDeloadSignal[] = [];

  const falling = fallingMainLifts(input, config);
  if (falling >= cfg.minFallingMainLifts) {
    signals.push({
      code: "falling_e1rm",
      text: `e1RM falling on ${falling} main lifts`,
    });
  }

  const rpeSignal = risingRpeWithFlatPerformance(input, config);
  if (rpeSignal) signals.push(rpeSignal);

  signals.push(...readinessAndSorenessSignals(input, config));

  let blockedBy: ReactiveDeloadBlockReason | null = null;
  if (input.weekIndex >= input.blockWeekCount - 1) {
    blockedBy = "scheduled_deload";
  } else if (input.weekIndex < cfg.minWeekIndex) {
    blockedBy = "first_two_weeks";
  } else if (
    (input.priorWeeks ?? []).some(
      (w) =>
        w.deletedAt === null &&
        w.blockId === input.blockId &&
        w.type === "deload" &&
        w.startDate < input.weekStart,
    )
  ) {
    blockedBy = "already_deloaded";
  }

  const triggered = blockedBy === null && signals.length >= cfg.minSignals;
  const summary = triggered
    ? `Reactive deload pulled forward (${signals.map((s) => s.text).join("; ")}).`
    : null;
  return { triggered, blockedBy, signals, summary };
}
