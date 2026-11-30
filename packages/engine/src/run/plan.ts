import type { DistanceUnit, WeekType } from "@workout-app/shared";
import type { Range, Run, RunWorkoutType } from "../config.js";
import type { Readiness, Reason } from "../types.js";
import { toDistanceUnit, type Distance } from "../units.js";
import { longRun } from "./long-run.js";
import {
  easyStrides,
  nextQualityType,
  qualitySession,
  type QualityExposure,
  type QualityProgress,
  type QualityType,
} from "./quality.js";
import {
  formatPace,
  raceTime,
  trainingPaces,
  type PaceZone,
  type Vdot,
} from "./vdot.js";
import { weeklyVolume, type VolumeWeek } from "./volume.js";

/** What the running engine knows from setup and logged runs. */
export type RunHistory = {
  vdot: Vdot | null;
  /** Typical week from setup, in `unit`. */
  setupWeekly: number | null;
  /** Past weeks, oldest first, in `unit`. */
  weeks: VolumeWeek[];
  /** The latest planned session of each quality type and how it went. */
  quality: Partial<Record<QualityType, QualityExposure & { date: string }>>;
  /** Duration of the latest long run, in minutes. */
  lastLongMinutes: number | null;
  /** The type of the latest quality run logged, planned or not. */
  lastQualityType: QualityType | null;
  /** Why a fitness check is due this week, or `null` if it isn't. */
  fitnessCheckDue: Reason | null;
};

export const RUN_VERSION = "run-2";

export type RunTargets = {
  workoutType: RunWorkoutType;
  /** In the plan's distance unit; null when there's nothing to base it on. */
  distance: Distance | null;
  targetRpe: Range;
  /** Pace range in seconds per `distance.unit`, `min` the faster end. */
  pace: { zone: PaceZone; min: number; max: number } | null;
  /** Expected time at the given pace. */
  minutes: number | null;
  /** The work part of a quality run, built from W. */
  quality:
    | (QualityProgress & {
        reps: { count: number; minutes: number; recoveryMinutes: number };
      })
    | null;
  strides: { count: number; seconds: number } | null;
  /** A fitness check's all-out part, and the time VDOT predicts for it. */
  trial: { distance: Distance; goalSec: number | null } | null;
};

export type RunPlan = Record<
  RunWorkoutType,
  RunTargets & { reasons: Reason[] }
>;

const tenth = (value: number) => Math.round(value * 10) / 10;
const ZONE: Record<RunWorkoutType, PaceZone> = {
  easy: "easy",
  long: "easy",
  threshold: "threshold",
  intervals: "interval",
  time_trial: "interval",
};

/**
 * The week's three runs (SPEC §5.2): weekly volume, then the long run and the
 * quality run, with the easy run taking what's left. Quality alternates
 * threshold and intervals from the last one done.
 */
export function planRunWeek(input: {
  history: RunHistory;
  weekType: WeekType;
  readiness: Readiness;
  unit: DistanceUnit;
  config: Run;
}): { plan: RunPlan; qualityType: QualityType | "time_trial" } {
  const { history, weekType, readiness, unit, config } = input;
  const paces = history.vdot
    ? trainingPaces(history.vdot.value, unit, config)
    : null;
  const paceOf = (type: RunWorkoutType) => {
    const zone = ZONE[type];
    const p = paces?.find((x) => x.zone === zone);
    return p ? { zone, min: p.pace.min, max: p.pace.max } : null;
  };
  const mid = (type: RunWorkoutType) => {
    const p = paceOf(type);
    return p ? (p.min + p.max) / 2 : null;
  };
  const minutesAt = (distance: number, pace: number | null) =>
    pace === null ? null : Math.round((distance * pace) / 60);
  const base = (type: RunWorkoutType) => ({
    workoutType: type,
    targetRpe: config.targetRpe[type],
    // A time trial is all-out, so it has a goal time rather than a pace.
    pace: type === "time_trial" ? null : paceOf(type),
    quality: null,
    strides: null,
    trial: null,
  });

  const nextQuality = nextQualityType(history.lastQualityType);
  const qualityType =
    history.fitnessCheckDue && weekType === "loading"
      ? "time_trial"
      : nextQuality;
  const trialMetres = config.fitnessCheck.metres;
  const trialReasons = (): Reason[] => {
    const goal = history.vdot
      ? raceTime(history.vdot.value, trialMetres)
      : null;
    return [
      history.fitnessCheckDue ?? {
        code: "fitness_check",
        text: "Fitness check.",
      },
      goal === null
        ? {
            code: "time_trial_first",
            text: `Run ${trialMetres / 1000} km all-out to set your paces.`,
          }
        : {
            code: "time_trial_goal",
            text: `Run ${trialMetres / 1000} km all-out. VDOT ${history.vdot!.value.toFixed(1)} says about ${formatPace(goal)}; log it as a time trial and your paces follow it.`,
          },
    ];
  };

  const volume = weeklyVolume({
    history: history.weeks,
    setupWeekly: history.setupWeekly,
    weekType,
    readiness,
    config,
  });
  const noPace: Reason[] = paces
    ? []
    : [
        {
          code: "no_vdot",
          text: "No race or time trial in setup yet, so no paces: run by RPE.",
        },
      ];

  if (volume.distance === null) {
    const empty = (type: RunWorkoutType) => ({
      ...base(type),
      distance: null,
      minutes: null,
      reasons: [...volume.reasons, ...noPace],
    });
    return {
      qualityType,
      plan: {
        easy: empty("easy"),
        long: empty("long"),
        threshold: empty("threshold"),
        intervals: empty("intervals"),
        time_trial: {
          ...empty("time_trial"),
          reasons: [...volume.reasons, ...trialReasons()],
        },
      },
    };
  }
  const weekly = volume.distance;
  const metresPerUnit = toDistanceUnit({ value: 1, unit }, "km") * 1000;

  const qualityFor = (type: QualityType) => {
    const pace = mid(type);
    if (pace === null) {
      const distance = tenth(weekly * config.share[type]);
      return {
        ...base(type),
        distance: { value: distance, unit },
        minutes: null,
        reasons: [...volume.reasons, ...noPace],
        advancing: false,
      };
    }
    const session = qualitySession({
      type,
      last: history.quality[type] ?? null,
      weeklyDistance: weekly,
      unit,
      pace,
      weekType,
      readiness,
      config,
    });
    const work = session.work / metresPerUnit;
    // Warm-up and cool-down make up the rest of the run's share of the week.
    const distance = tenth(Math.max(weekly * config.share[type], work * 1.5));
    const easyPace = mid("easy") ?? pace;
    return {
      ...base(type),
      distance: { value: distance, unit },
      minutes: Math.round((work * pace + (distance - work) * easyPace) / 60),
      quality: { ...session.progress, reps: session.reps },
      reasons: [...volume.reasons, ...session.reasons],
      advancing: session.outcome === "advance",
    };
  };
  const threshold = qualityFor("threshold");
  const intervals = qualityFor("intervals");
  const volumeRamping = volume.reasons.some((r) => r.code === "volume_rise");
  const advancing =
    qualityType === "threshold"
      ? threshold.advancing
      : qualityType === "intervals"
        ? intervals.advancing
        : false;
  const long = longRun({
    weeklyDistance: weekly,
    easyPace: mid("long"),
    lastMinutes: history.lastLongMinutes,
    othersRamping: volumeRamping && advancing,
    config,
  });
  const trialUnits = Math.round((trialMetres / metresPerUnit) * 100) / 100;
  // The 5K plus warm-up and cool-down, shrunk to fit the week if needed.
  const trialDistance = tenth(
    Math.max(
      trialUnits,
      Math.min(
        Math.max(weekly * config.share.time_trial, trialUnits * 1.6),
        weekly - long.distance,
      ),
    ),
  );
  if (qualityType === "time_trial" && long.distance + trialDistance > weekly) {
    long.distance = tenth(Math.max(0, weekly - trialDistance));
    const longPace = mid("long");
    long.minutes =
      longPace === null ? null : Math.round((long.distance * longPace) / 60);
    long.reasons.push({
      code: "long_run_fitness_check",
      text: "Shorter this week, to fit the fitness check in the week's volume.",
    });
  }
  const goal = history.vdot ? raceTime(history.vdot.value, trialMetres) : null;
  const easyMid = mid("easy");
  const timeTrial = {
    ...base("time_trial"),
    distance: { value: trialDistance, unit },
    minutes:
      goal === null || easyMid === null
        ? null
        : Math.round((goal + (trialDistance - trialUnits) * easyMid) / 60),
    trial: { distance: { value: trialUnits, unit }, goalSec: goal },
    reasons: [...volume.reasons, ...trialReasons()],
    advancing: false,
  };
  const chosen =
    qualityType === "time_trial"
      ? timeTrial
      : qualityType === "threshold"
        ? threshold
        : intervals;

  const easyDistance = tenth(
    Math.max(0, weekly - long.distance - (chosen.distance?.value ?? 0)),
  );
  const strides = easyStrides(weekType, config);
  const strip = <T extends { advancing: boolean }>(
    run: T,
  ): Omit<T, "advancing"> => {
    const rest: Omit<T, "advancing"> & { advancing?: boolean } = { ...run };
    delete rest.advancing;
    return rest;
  };
  return {
    qualityType,
    plan: {
      easy: {
        ...base("easy"),
        distance: { value: easyDistance, unit },
        minutes: minutesAt(easyDistance, mid("easy")),
        strides,
        reasons: [
          ...volume.reasons,
          {
            code: "easy_rest",
            text: "The easy run is what's left of the week.",
          },
          ...(strides
            ? [
                {
                  code: "strides",
                  text: `Optional: ${strides.count} × ${strides.seconds} s strides at the end.`,
                },
              ]
            : []),
          ...noPace,
        ],
      },
      long: {
        ...base("long"),
        distance: { value: long.distance, unit },
        minutes: long.minutes,
        reasons: [...volume.reasons, ...long.reasons, ...noPace],
      },
      threshold: strip(threshold),
      intervals: strip(intervals),
      time_trial: strip(timeTrial),
    },
  };
}
