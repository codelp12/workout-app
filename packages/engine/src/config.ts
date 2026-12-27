import type { StressTag } from "@workout-app/shared";
import type { PaceZone } from "./run/vdot.js";
import type { QualityType } from "./run/quality.js";
/**
 * Every engine threshold, in one place (SPEC §5.0). Defaults come from SPEC
 * §5.1–5.3; later tasks let settings override them.
 */
export type EngineConfig = {
  calendar: {
    /** Weeks per block, the last one a deload (SPEC §5.1: 3–6, default 4). */
    blockWeeks: number;
  };
  /** Daily readiness scoring heuristic (SPEC §5.5). */
  readiness: {
    /** Trailing days used for the personal z-score baseline. */
    baselineDays: number;
    /** Minimum baseline check-ins required before z-scoring; neutral before that. */
    minBaselineDays: number;
    /** Composite z-score at or above this is green. */
    greenMin: number;
    /** Composite z-score at or above this (and below greenMin) is yellow; below is red. */
    yellowMin: number;
    /** Pain severity at or above this triggers red-level suggestions and swap/drop. */
    severePainFrom: number;
    /** Pain severity at or above this (below severePainFrom) freezes progression. */
    mildPainFrom: number;
    /** Days of pain in the same region that suggest seeing a clinician. */
    persistentPainDays: number;
    /** Maximum gap between check-ins (in days) that still continues a pain streak. */
    persistentPainMaxGapDays: number;
    /** Yellow-day lifting suggestions: RIR added and share of sets cut. */
    yellowLiftRirAdd: number;
    yellowLiftSetCut: number;
  };
  /** Reactive deload detection on the global block calendar (SPEC §5.1, §5.4). */
  deload: {
    /** Minimum signals (out of 4) required to trigger a reactive deload. */
    minSignals: number;
    /** Earliest 0-based week index in a block where a reactive deload can fire (week 3 = index 2). */
    minWeekIndex: number;
    /** Number of main lifts with falling e1RM required for Signal 1. */
    minFallingMainLifts: number;
    /** Minimum relative e1RM drop (0.005 = 0.5%) to ignore rounding noise. */
    e1rmDropEpsilon: number;
    /** Session RPE comparison window length in days (recent vs prior). */
    rpeWindowDays: number;
    /** Minimum RPE-logged sessions in each window for Signal 2. */
    minRpeSessionsPerWindow: number;
    /** Minimum mean session RPE increase (points) for Signal 2. */
    rpeRiseMin: number;
    /** Lookback window in days for readiness and soreness signals. */
    readinessWindowDays: number;
    /** Minimum yellow or red readiness days in the lookback window for Signal 3. */
    minLowReadinessDays: number;
    /** Minimum soreness rating (0–3 scale) that counts as a sore day for Signal 4. */
    sorenessMinLevel: number;
    /** Minimum sore days in the lookback window for Signal 4. */
    minSoreDays: number;
  };
  /** Session load tracking and soft spike warnings (SPEC §5.5). */
  load: {
    /** Weeks before the evaluated one that make up the trailing average. */
    trailingWeeks: number;
    /** Warn when the week is more than this fraction above that average. */
    aboveAverage: number;
    /** A week-over-week rise above this fraction counts towards the streak. */
    weeklyRise: number;
    /** Consecutive rises that warn. */
    consecutiveRises: number;
    /** Most minutes one session counts, so one left open can't fake a spike. */
    maxSessionMinutes: number;
  };
  /** Weekly scheduler penalty weights and search budget (SPEC §5.4). */
  scheduler: {
    /** High soft penalty (quality/long run after Legs, Legs after long run, limit climb on/after Pull, 3 key days in a row). */
    highPenalty: number;
    /** Medium soft penalty (run + Legs same day, volume climb on Pull, 2 consecutive key days). */
    mediumPenalty: number;
    /** Low soft penalty (easy run AM + Legs PM on the same day). */
    lowPenalty: number;
    /** Penalty for placing two lifts of the same movement group (Push/Pull/Legs) on consecutive days. */
    sameLiftGroupConsecutive: number;
    /** Bonus subtracted for placing the long run on the preferred day (weekend by default). */
    preferredLongRunBonus: number;
    /** Bonus subtracted for keeping the preferred lift-free day free of lifts. */
    preferredLiftFreeBonus: number;
    /** Number of distinct alternate schedules returned alongside the best plan. */
    alternates: number;
    /** Deterministic node budget before falling back to beam search. */
    maxNodes: number;
    /** Beam width for deterministic beam-search fallback. */
    beamWidth: number;
    /** Missed sessions in the prior week that trigger repeating loads instead of progressing (§5.4). */
    repeatLoadsMissedThreshold: number;
  };
  lift: {
    /** Smoothing weight for a session estimate above the current e1RM (§5.1). */
    alphaUp: number;
    /** Smoothing weight for one below it; larger, so it backs off quicker. */
    alphaDown: number;
    /** Largest rise from one exposure, as a fraction (0.03 is +3%). */
    maxRise: number;
    /** Sets where reps + RIR exceed this don't estimate e1RM. */
    maxRepsPlusRir: number;
    /** RIR assumed for a set not taken to failure: the middle of the 1–3+ that count the same. */
    notToFailureRir: number;
    /** Rep targets never go above this; timed holds are exempt (§5.1). */
    maxTargetReps: number;
    /** Exposures kept per exercise. */
    exposuresKept: number;
    /** How far each exposure closes the gap between confidence and 1. */
    confidenceStep: number;
    /** Cold start (§5.0): days after an exercise's first logged session. */
    calibration: {
      days: number;
      maxRise: number;
      /** Reps short of target that still count as meeting it. */
      missToleranceReps: number;
    };
    /** Progression rules (§5.1 Rules, Increments). */
    progression: {
      /** Cap on a `double_progression` double increment, as a fraction of load. */
      maxDoubleRise: number;
      /** `double_progression` cut after a second consecutive miss. */
      cut: number;
      /** Stalls that trigger the plateau handler. */
      stallsToPlateau: number;
      /** How long a plateau fix lasts (one default block). */
      plateauDays: number;
      /** Reps the plateau's rep-scheme change shifts the range by. */
      plateauRepShift: number;
      /** A plateau back-off set's load, as a fraction of the working load. */
      backOffLoad: number;
      /** A next step bigger than this fraction of load is too big a jump. */
      maxJump: number;
      /** Reps added to the top of the range per step when the jump is too big. */
      extraRepsStep: number;
      maxExtraReps: number;
      maxExtraSets: number;
    };
    /** Block structure (§5.1 Block structure). */
    block: {
      /** Main-lift target RIR in a block's first and last loading weeks. */
      rirStart: number;
      rirEnd: number;
      /** Loading weeks after the first in which `ramp` slots may gain a set. */
      rampWeeks: number;
      /** Hard sets per primary muscle per week that ramp sets can't pass. */
      hardSetCap: number;
      /** Share of a slot's sets kept in a deload week, rounded up. */
      deloadSets: number;
      /** Deload load as a fraction of the block's week-1 load. */
      deloadLoad: number;
      deloadMinRir: number;
      /** Main lifts stalled in one block that call an early deload. */
      earlyDeloadStalls: number;
    };
    /** Layoff re-entry (§5.1 Rules), by days since the last lift session. */
    layoff: {
      shortDays: number;
      longDays: number;
      /** Load cut for the first session back after a short layoff. */
      shortCut: number;
      /** Load cut on every session in the first `longCutDays` days back after a long one. */
      longCut: number;
      longCutDays: number;
    };
  };
  run: Run;
  climb: {
    /** Hard-attempt cap in a limit session (§5.3). */
    maxHardAttempts: number;
    /** Hard attempts after which a limit session stops once quality drops. */
    hardAttemptsFrom: number;
    problems: Record<ClimbWorkoutType, Range>;
    /** The limit session (§5.3). */
    limit: {
      warmupProblems: Range;
      /** Warm-up grades: this many grades below limit and easier… */
      warmupBelowLimit: number;
      /** …spanning this many grades below that. */
      warmupSpan: number;
      restSec: Range;
      /** A limit session qualifies with a send at band centre + 1, or at the centre within this many attempts. */
      sendWithin: number;
      /** Qualifying limit sessions in a row that raise the band a grade. */
      sessionsToRaise: number;
    };
    /** Volume sessions (§5.3). */
    volume: {
      /** Sends added after a full pyramid, up to the configured maximum. */
      addSends: number;
      /** Pyramid rest between problems, in seconds. */
      restSec: Range;
      /** Fixed 4×4 structure and the rest between rounds, in seconds. */
      fourByFour: { problems: number; rounds: number; restSec: Range };
      /** RPE at or below which a full session counts toward a grade shift. */
      easyRpe: number;
      /** Consecutive full easy sessions before shifting a third up one grade. */
      sessionsToShift: number;
      /** Maximum number of thirds shifted up from the base layout. */
      maxShifts: number;
    };
    /** How the gap between limit and volume grades tilts session content. */
    emphasis: {
      /** A larger gap tilts content toward volume. */
      volumeGap: number;
      /** This gap or smaller tilts content toward limit attempts. */
      limitGap: number;
      /** Problems prescribed in the limit session's volume back-off. */
      backoffProblems: number;
    };
    /** Climbing volume and grade restrictions on deload and taper weeks. */
    deload: {
      /** Share of limit/pyramid problems and 4×4 rounds kept on deload weeks. */
      problemShare: number;
      /** Cap grades this many steps below the limit grade. */
      belowLimit: number;
    };
    /** Pain flags (§5.3, §5.5): finger, wrist, elbow and shoulder pain. */
    pain: {
      regions: StressTag[];
      /** At this severity, replace either climb with easy volume. */
      swapFrom: number;
      /** Below the swap threshold, cap work this many grades below limit. */
      belowLimit: number;
      /** Ceiling for the easy-volume swap, this many grades below limit. */
      easyBelowLimit: number;
    };
    /** The level model (§5.3 State). */
    level: {
      /** Limit grade: hardest send in this many days. */
      limitDays: number;
      /** Volume grade: highest grade with `volumeSends` sends in one session in this many days. */
      volumeDays: number;
      volumeSends: number;
      pyramidDays: number;
      /** A hard attempt is on a climb at most this many grades below limit. */
      hardBelowLimit: number;
    };
  };
};

export type Range = { min: number; max: number };

export type Run = {
  /** Share of weekly distance per run when there is no history (§5.2). */
  share: Record<RunWorkoutType, number>;
  targetRpe: Record<RunWorkoutType, Range>;
  /** Each pace zone as a share of VDOT, with its RPE (§5.2 Paces). */
  paces: Record<PaceZone, { vdot: Range; rpe: Range }>;
  /** Post-run feedback (§5.2). */
  feedback: {
    /** How much faster than easy pace an easy run can be, per mile. */
    slowDownSecPerMile: number;
    /** Most rep paces can differ, as a share of their mean, to count as even. */
    evenRepShare: number;
  };
  /** Open-block mode's fitness check and VDOT drop (§5.2). */
  fitnessCheck: {
    /** Weeks after the last VDOT before a time trial is due. */
    everyWeeks: number;
    metres: number;
    /** Quality sessions in a row over target RPE that lower VDOT. */
    failedSessions: number;
    vdotDrop: number;
  };
  /** Pain flags (§5.2, §5.5): lower-body regions and the swap threshold. */
  pain: {
    regions: StressTag[];
    /** From this severity runs become cross-training; below it they freeze. */
    swapFrom: number;
  };
  /** Race mode (§5.2): phases and taper built back from race day. */
  race: {
    /** Taper weeks for races up to `shortMaxMetres`, and for longer ones. */
    taperWeeks: { short: number; long: number };
    shortMaxMetres: number;
    /** Volume cut in the week before race week, and in race week. */
    taperCut: { before: number; raceWeek: number };
    /** Least lead time, by the next standard distance at or above the race. */
    minWeeks: { metres: number; weeks: number }[];
    /** Weeks of training per VDOT point a target time may ask for. */
    weeksPerVdot: number;
  };
  /** Weekly volume progression (§5.2 Volume progression). */
  volume: {
    /** Loading weeks averaged for the base. */
    trailingWeeks: number;
    /** Most a week rises over the base. */
    maxRise: number;
    /** The rise in the first `earlyWeeks` run weeks, or on a yellow day. */
    earlyRise: number;
    earlyWeeks: number;
    /** Cut from the base in a deload week. */
    deloadCut: number;
  };
  /** The long run (§5.2 Volume progression). */
  longRun: {
    /** Share of weekly volume; `target` is used unless a cap cuts it. */
    share: Range & { target: number };
    maxMinutes: number;
    /** Most it grows over last week's long run, in minutes. */
    maxIncreaseMinutes: number;
  };
  /** Quality runs built from a work total W (§5.2 Quality progression). */
  quality: {
    /** W's cap: a share of weekly volume, and an absolute cap in km. */
    caps: Record<QualityType, { share: number; km: number | null }>;
    /** Least work in minutes, even if that's over the cap. */
    floorMinutes: number;
    /** How much W grows when a session advances. */
    step: number;
    /** Rep lengths in minutes, longer as sessions advance. */
    repMinutes: Record<QualityType, number[]>;
    /** Sessions advanced before reps get longer. */
    advancesPerRepStep: number;
    /** Jog recovery as a share of each rep's time. */
    recovery: Record<QualityType, number>;
    strides: { count: number; seconds: number };
  };
};

export const RUN_WORKOUT_TYPES = [
  "easy",
  "threshold",
  "intervals",
  "long",
  "time_trial",
  "cross_train",
] as const;
export type RunWorkoutType = (typeof RUN_WORKOUT_TYPES)[number];

export const CLIMB_WORKOUT_TYPES = ["limit", "volume"] as const;
export type ClimbWorkoutType = (typeof CLIMB_WORKOUT_TYPES)[number];

export const ENGINE_CONFIG: EngineConfig = {
  calendar: { blockWeeks: 4 },
  readiness: {
    baselineDays: 28,
    minBaselineDays: 7,
    greenMin: -0.5,
    yellowMin: -1.5,
    severePainFrom: 4,
    mildPainFrom: 1,
    persistentPainDays: 7,
    persistentPainMaxGapDays: 3,
    yellowLiftRirAdd: 1,
    yellowLiftSetCut: 0.2,
  },
  deload: {
    minSignals: 2,
    minWeekIndex: 2,
    minFallingMainLifts: 2,
    e1rmDropEpsilon: 0.005,
    rpeWindowDays: 7,
    minRpeSessionsPerWindow: 2,
    rpeRiseMin: 1,
    readinessWindowDays: 7,
    minLowReadinessDays: 3,
    sorenessMinLevel: 2,
    minSoreDays: 4,
  },
  load: {
    trailingWeeks: 4,
    aboveAverage: 0.25,
    weeklyRise: 0.15,
    consecutiveRises: 2,
    maxSessionMinutes: 240,
  },
  scheduler: {
    highPenalty: 100,
    mediumPenalty: 35,
    lowPenalty: 10,
    sameLiftGroupConsecutive: 40,
    preferredLongRunBonus: 20,
    preferredLiftFreeBonus: 45,
    alternates: 2,
    maxNodes: 150_000,
    beamWidth: 64,
    repeatLoadsMissedThreshold: 2,
  },
  lift: {
    alphaUp: 0.3,
    alphaDown: 0.5,
    maxRise: 0.03,
    maxRepsPlusRir: 12,
    notToFailureRir: 2,
    maxTargetReps: 15,
    exposuresKept: 6,
    confidenceStep: 0.3,
    calibration: { days: 14, maxRise: 0.015, missToleranceReps: 1 },
    progression: {
      maxDoubleRise: 0.05,
      cut: 0.075,
      stallsToPlateau: 3,
      plateauDays: 28,
      plateauRepShift: 3,
      backOffLoad: 0.85,
      maxJump: 0.25,
      extraRepsStep: 2,
      maxExtraReps: 4,
      maxExtraSets: 1,
    },
    block: {
      rirStart: 3,
      rirEnd: 1,
      rampWeeks: 2,
      hardSetCap: 20,
      deloadSets: 0.5,
      deloadLoad: 0.9,
      deloadMinRir: 3,
      earlyDeloadStalls: 2,
    },
    layoff: {
      shortDays: 7,
      longDays: 14,
      shortCut: 0.05,
      longCut: 0.1,
      longCutDays: 1,
    },
  },
  run: {
    // One long run at 35–45% of the week; easy and quality split the rest.
    share: {
      easy: 0.3,
      threshold: 0.3,
      intervals: 0.3,
      long: 0.4,
      time_trial: 0.3,
      cross_train: 0,
    },
    targetRpe: {
      easy: { min: 3, max: 4 },
      threshold: { min: 7, max: 7 },
      intervals: { min: 8, max: 8 },
      long: { min: 4, max: 5 },
      time_trial: { min: 9, max: 10 },
      cross_train: { min: 3, max: 4 },
    },
    feedback: { slowDownSecPerMile: 15, evenRepShare: 0.03 },
    fitnessCheck: {
      everyWeeks: 6,
      metres: 5000,
      failedSessions: 3,
      vdotDrop: 1,
    },
    // SPEC's approximate shares, with a 2-point spread on the single ones.
    paces: {
      easy: { vdot: { min: 0.62, max: 0.7 }, rpe: { min: 3, max: 4 } },
      marathon: { vdot: { min: 0.78, max: 0.82 }, rpe: { min: 5, max: 6 } },
      threshold: { vdot: { min: 0.86, max: 0.9 }, rpe: { min: 6, max: 7 } },
      interval: { vdot: { min: 0.98, max: 1.02 }, rpe: { min: 8, max: 9 } },
      repetition: { vdot: { min: 1.03, max: 1.07 }, rpe: { min: 9, max: 9 } },
    },
    pain: { regions: ["hip", "knee", "shin", "ankle_foot"], swapFrom: 4 },
    race: {
      taperWeeks: { short: 1, long: 2 },
      shortMaxMetres: 10000,
      taperCut: { before: 0.25, raceWeek: 0.4 },
      minWeeks: [
        { metres: 5000, weeks: 6 },
        { metres: 10000, weeks: 8 },
        { metres: 21097.5, weeks: 12 },
        { metres: 42195, weeks: 16 },
      ],
      weeksPerVdot: 4,
    },
    volume: {
      trailingWeeks: 4,
      maxRise: 0.1,
      earlyRise: 0.05,
      earlyWeeks: 2,
      deloadCut: 0.2,
    },
    longRun: {
      share: { min: 0.35, max: 0.45, target: 0.4 },
      maxMinutes: 150,
      maxIncreaseMinutes: 10,
    },
    quality: {
      caps: {
        threshold: { share: 0.1, km: null },
        intervals: { share: 0.08, km: 10 },
      },
      floorMinutes: 10,
      step: 0.1,
      repMinutes: { threshold: [6, 10, 20], intervals: [3, 4, 5] },
      advancesPerRepStep: 2,
      recovery: { threshold: 0.2, intervals: 1 },
      strides: { count: 6, seconds: 20 },
    },
  },
  climb: {
    maxHardAttempts: 12,
    hardAttemptsFrom: 10,
    problems: { limit: { min: 3, max: 5 }, volume: { min: 12, max: 16 } },
    limit: {
      warmupProblems: { min: 6, max: 8 },
      warmupBelowLimit: 3,
      warmupSpan: 2,
      restSec: { min: 180, max: 300 },
      sendWithin: 3,
      sessionsToRaise: 2,
    },
    volume: {
      addSends: 2,
      restSec: { min: 60, max: 120 },
      fourByFour: {
        problems: 4,
        rounds: 4,
        restSec: { min: 180, max: 240 },
      },
      easyRpe: 7,
      sessionsToShift: 2,
      maxShifts: 2,
    },
    emphasis: { volumeGap: 2, limitGap: 1, backoffProblems: 4 },
    deload: { problemShare: 2 / 3, belowLimit: 2 },
    pain: {
      regions: ["fingers", "wrist", "elbow", "shoulder"],
      swapFrom: 4,
      belowLimit: 2,
      easyBelowLimit: 3,
    },
    level: {
      limitDays: 42,
      volumeDays: 21,
      volumeSends: 3,
      pyramidDays: 28,
      hardBelowLimit: 1,
    },
  },
};
