import type { DistanceUnit, WeekType } from "@workout-app/shared";
import type { Range, Run, RunWorkoutType } from "../config.js";
import type { PainFlag, Readiness, Reason } from "../types.js";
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
import { formatDuration, racePhaseReason, type RaceWeek } from "./race.js";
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

export const RUN_VERSION = "run-4";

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

export type PlannedRun = RunTargets & { reasons: Reason[] };

/** The run types the week's plan is built from; cross-training replaces them. */
export type PlannedRunType = Exclude<RunWorkoutType, "cross_train">;

export type RunPlan = Record<PlannedRunType, PlannedRun>;

/** The worst pain flag on a lower-body region (SPEC §5.2 Pain flags). */
export function lowerBodyPain(
  flags: readonly PainFlag[],
  config: Run,
): PainFlag | null {
  return flags
    .filter((f) => f.severity > 0 && config.pain.regions.includes(f.region))
    .reduce<PainFlag | null>(
      (worst, f) => (worst && worst.severity >= f.severity ? worst : f),
      null,
    );
}

const painText = (pain: PainFlag) =>
  `Pain ${pain.severity}/10 (${pain.region.replace("_", "/")})`;

/** The quality type a race phase calls for (SPEC §5.2 Race mode). */
function raceQualityType(
  race: RaceWeek | null,
  next: QualityType,
  config: Run,
): QualityType {
  if (!race) return next;
  const short = race.metres <= config.race.shortMaxMetres + 1;
  switch (race.phase) {
    case "base":
      return "threshold";
    case "specific":
    case "taper":
      return short ? "intervals" : "threshold";
    default:
      return next;
  }
}

const tenth = (value: number) => Math.round(value * 10) / 10;
const ZONE: Record<RunWorkoutType, PaceZone> = {
  cross_train: "easy",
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
function planRuns(input: {
  history: RunHistory;
  weekType: WeekType;
  readiness: Readiness;
  unit: DistanceUnit;
  config: Run;
  /** This week of race mode, if a race goal owns the calendar. */
  race?: RaceWeek | null;
  /** Race goal warnings, added to every run's reasons. */
  raceWarnings?: Reason[];
  /** Today's pain flags, from the check-in (§5.5). */
  pain?: readonly PainFlag[];
  /** Optional volume hold reason (e.g. repeating last week's loads after 2+ misses). */
  hold?: Reason | null;
}): {
  plan: RunPlan;
  qualityType: QualityType | "time_trial";
  /** In race week, the race itself, run in place of the long run. */
  race: PlannedRun | null;
} {
  const { history, weekType, readiness, unit, config } = input;
  const race = input.race ?? null;
  const pain = lowerBodyPain(input.pain ?? [], config);
  const painHold = pain !== null && pain.severity < config.pain.swapFrom;
  const raceReasons: Reason[] = race
    ? [racePhaseReason(race), ...(input.raceWarnings ?? [])]
    : [];
  const withRace = (plan: RunPlan): RunPlan =>
    Object.fromEntries(
      Object.entries(plan).map(([type, run]) => [
        type,
        { ...run, reasons: [...run.reasons, ...raceReasons] },
      ]),
    ) as RunPlan;
  const raceRun = (): PlannedRun | null => {
    if (!race || race.weeksToRace !== 0) return null;
    const metresPerUnit = toDistanceUnit({ value: 1, unit }, "km") * 1000;
    const units = Math.round((race.metres / metresPerUnit) * 100) / 100;
    const predicted = history.vdot
      ? raceTime(history.vdot.value, race.metres)
      : null;
    const goal = race.race.targetSec ?? predicted;
    const name = race.race.name.trim() || "the race";
    return {
      workoutType: "time_trial",
      distance: { value: units, unit },
      targetRpe: config.targetRpe.time_trial,
      pace: null,
      minutes: goal === null ? null : Math.round(goal / 60),
      quality: null,
      strides: null,
      trial: { distance: { value: units, unit }, goalSec: goal },
      reasons: [
        {
          code: "race_day",
          text: `Race day: ${name}, in place of the long run. Log it as a time trial and your paces follow it.`,
        },
        ...(race.race.targetSec !== undefined
          ? [
              {
                code: "race_target",
                text: `Target ${formatDuration(race.race.targetSec)}${predicted === null ? "" : `; VDOT ${history.vdot!.value.toFixed(1)} says about ${formatDuration(predicted)}`}.`,
              },
            ]
          : predicted !== null
            ? [
                {
                  code: "race_predicted",
                  text: `VDOT ${history.vdot!.value.toFixed(1)} says about ${formatDuration(predicted)}.`,
                },
              ]
            : []),
        ...raceReasons,
      ],
    };
  };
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

  const nextQuality = raceQualityType(
    race,
    nextQualityType(history.lastQualityType),
    config,
  );
  const checksAllowed =
    !race || race.phase === "base" || race.phase === "build";
  const qualityType =
    history.fitnessCheckDue && weekType === "loading" && checksAllowed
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
    taperCut: race?.taperCut ?? null,
    hold: painHold
      ? {
          code: "pain_hold",
          text: `${painText(pain)}: no increases this week.`,
        }
      : (input.hold ?? null),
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
      race: raceRun(),
      plan: withRace({
        easy: empty("easy"),
        long: empty("long"),
        threshold: empty("threshold"),
        intervals: empty("intervals"),
        time_trial: {
          ...empty("time_trial"),
          reasons: [...volume.reasons, ...trialReasons()],
        },
      }),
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
      hold: painHold
        ? {
            code: "quality_pain",
            text: `${painText(pain)}: same work as last time.`,
          }
        : race?.phase === "taper"
          ? { code: "quality_taper", text: "Taper: same work as last time." }
          : null,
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
    hold: painHold
      ? {
          code: "long_run_pain",
          text: `${painText(pain)}: the long run doesn't grow.`,
        }
      : null,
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
  // A small week (e.g. a low-mileage taper) can't fit the quality run and
  // the full long run, so the long run gives way.
  const chosenDistance = chosen.distance?.value ?? 0;
  if (long.distance + chosenDistance > weekly) {
    long.distance = tenth(Math.max(0, weekly - chosenDistance));
    const longPace = mid("long");
    long.minutes =
      longPace === null ? null : Math.round((long.distance * longPace) / 60);
    long.reasons.push(
      qualityType === "time_trial"
        ? {
            code: "long_run_fitness_check",
            text: "Shorter this week, to fit the fitness check in the week's volume.",
          }
        : {
            code: "long_run_quality",
            text: "Shorter this week, to fit the quality run in the week's volume.",
          },
    );
  }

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
    race: raceRun(),
    plan: withRace({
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
    }),
  };
}

/**
 * The week's runs (SPEC §5.2), from {@link planRuns}. At 4+/10 pain on a
 * lower-body region every run, the race included, becomes non-impact
 * cross-training for its planned minutes, which counts toward nothing.
 */
export function planRunWeek(
  input: Parameters<typeof planRuns>[0],
): ReturnType<typeof planRuns> {
  const result = planRuns(input);
  const { config, readiness } = input;
  const pain = lowerBodyPain(input.pain ?? [], config);
  const swapToCrossTrain = (reason: Reason): ReturnType<typeof planRuns> => {
    const swap = (run: PlannedRun): PlannedRun => ({
      workoutType: "cross_train",
      distance: null,
      targetRpe: config.targetRpe.cross_train,
      pace: null,
      minutes: run.minutes,
      quality: null,
      strides: null,
      trial: null,
      reasons: [reason],
    });
    return {
      ...result,
      race: result.race && swap(result.race),
      plan: Object.fromEntries(
        Object.entries(result.plan).map(([type, run]) => [type, swap(run)]),
      ) as RunPlan,
    };
  };
  if (pain && pain.severity >= config.pain.swapFrom) {
    return swapToCrossTrain({
      code: "pain_cross_train",
      text: `${painText(pain)}: non-impact aerobic work instead (bike, elliptical or pool) at easy effort, or rest.`,
    });
  }
  if (readiness === "red") {
    return swapToCrossTrain({
      code: "readiness_red",
      text: "Red readiness: easy aerobic work, mobility or rest instead.",
    });
  }
  if (readiness === "yellow") {
    const easyPace = result.plan.easy.pace;
    const easyMid = easyPace ? (easyPace.min + easyPace.max) / 2 : null;
    const toEasy = (run: PlannedRun): PlannedRun => ({
      workoutType: "easy",
      distance: run.distance,
      targetRpe: config.targetRpe.easy,
      pace: easyPace,
      minutes:
        run.distance && easyMid !== null
          ? Math.round((run.distance.value * easyMid) / 60)
          : run.minutes,
      quality: null,
      strides: null,
      trial: null,
      reasons: [
        {
          code: "readiness_yellow",
          text: "Yellow readiness: steady easy run instead of quality work.",
        },
        ...run.reasons,
      ],
    });
    return {
      ...result,
      plan: {
        ...result.plan,
        threshold: toEasy(result.plan.threshold),
        intervals: toEasy(result.plan.intervals),
        time_trial: toEasy(result.plan.time_trial),
      },
    };
  }
  return result;
}
