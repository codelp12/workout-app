import {
  addDays,
  type ClimbDiscipline,
  type Onboarding,
} from "@workout-app/shared";
import type { ClimbWorkoutType, Range } from "../config.js";
import { gradeAt, gradeIndex } from "../grades.js";
import {
  isDeloadWeek,
  type EngineContext,
  type ModalityEngine,
  type PainFlag,
  type Reason,
} from "../types.js";
import { climbEmphasis, type ClimbEmphasis } from "./emphasis.js";
import { gradeWindow } from "./grade-reason.js";
import { limitBand } from "./limit.js";
import { climbPain } from "./pain.js";
import {
  volumeFormat,
  volumeLayout,
  volumeStep,
  type VolumeFormat,
} from "./volume.js";
import {
  CLIMB_ENGINE_VERSION,
  climbLevel,
  initClimbState,
  limitGradeAt,
  sessionScale,
  updateClimbState,
  type ClimbEngineState,
  type ClimbSessionLog,
  type GradeLevel,
} from "./state.js";

export type GradeRange = { min: string; max: string };

export type ClimbIntent = {
  workoutType: ClimbWorkoutType;
  hold?: Reason | null;
};

export type ClimbPrescription = {
  workoutType: ClimbWorkoutType;
  discipline: ClimbDiscipline;
  /** Limit sessions only: the easy problems before the main work. */
  warmup: { grades: GradeRange; problems: Range } | null;
  /** The main work; null when there are no grades to base it on. */
  grades: GradeRange | null;
  problems: Range;
  /** Rest between limit attempts, pyramid problems or 4×4 rounds. */
  restSec: Range | null;
  /** Volume sessions only. */
  format: VolumeFormat | null;
  /** Volume sessions only: problems per grade, easiest first. */
  layout: { grade: string; problems: number }[] | null;
  /** 4×4 only: rounds of `problems`. */
  rounds: number | null;
  /** Limit sessions only: the volume back-off for a volume emphasis. */
  backoff: { grades: GradeRange; problems: Range } | null;
  /** Limit sessions only. */
  maxHardAttempts: number | null;
  /** Limit sessions only: the lowest grade counted toward the hard-attempt cap. */
  hardFrom: string | null;
  /** The pain flag that shaped this session, or null when pain is absent. */
  pain: PainFlag | null;
  reasons: Reason[];
};

function gradeReason(
  kind: "limit" | "volume",
  level: GradeLevel,
  config: { limitDays: number; volumeDays: number; volumeSends: number },
): Reason {
  const what =
    kind === "limit"
      ? `hardest send in ${gradeWindow(kind, config)}`
      : `highest grade with ${config.volumeSends}+ sends in one session in ${gradeWindow(kind, config)}`;
  const text =
    level.source === "setup" && !level.held
      ? `Your ${kind} grade is ${level.grade}, from your setup answers.`
      : level.held
        ? `Your ${kind} grade stays ${level.grade}: nothing in the window qualified, so the last one${level.date ? ` (${level.date})` : ""} stands.`
        : `Your ${kind} grade is ${level.grade}: ${what}${level.date ? ` (${level.date})` : ""}.`;
  return { code: `${kind}_grade`, text };
}

const band = (discipline: ClimbDiscipline, low: number, high: number) => ({
  min: gradeAt(discipline, low),
  max: gradeAt(discipline, high),
});

const noHistory = (workoutType: ClimbWorkoutType): Reason => ({
  code: "no_history",
  text: `No ${workoutType} grade yet: climb by feel and log your sends.`,
});

const scaledRange = (range: Range, share: number): Range => ({
  min: Math.round(range.min * share),
  max: Math.round(range.max * share),
});

const weekName = (weekType: EngineContext["weekType"]) =>
  weekType === "taper" ? "Taper week" : "Deload week";

const belowLimitGrade = (
  discipline: ClimbDiscipline,
  limit: GradeLevel | null,
  belowLimit: number,
) =>
  limit
    ? gradeAt(discipline, Math.max(0, limit.index - belowLimit))
    : `limit−${belowLimit}`;

const mostRestrictiveCap = (...caps: (number | null)[]) => {
  const defined = caps.filter((cap): cap is number => cap !== null);
  return defined.length > 0 ? Math.max(...defined) : null;
};

const painText = (pain: PainFlag) =>
  `Pain ${pain.severity}/10 (${pain.region.replace("_", "/")})`;

function painHoldReason(
  pain: PainFlag,
  discipline: ClimbDiscipline,
  limit: GradeLevel | null,
  belowLimit: number,
  workoutType: "limit" | "volume",
): Reason {
  const ceiling = belowLimitGrade(discipline, limit, belowLimit);
  return {
    code: "pain_hold",
    text:
      workoutType === "limit"
        ? `${painText(pain)}: no attempts above ${ceiling}, and this session doesn't move the band.`
        : `${painText(pain)}: nothing above ${ceiling}, and this session doesn't count toward progression.`,
  };
}

function painSwapReason(
  pain: PainFlag,
  discipline: ClimbDiscipline,
  limit: GradeLevel | null,
  easyBelowLimit: number,
): Reason {
  const ceiling = limit
    ? `nothing above ${gradeAt(
        discipline,
        Math.max(0, limit.index - easyBelowLimit),
      )}`
    : "well below your limit";
  return {
    code: "pain_swap",
    text: `${painText(pain)}: an easy volume session, ${ceiling}, or rest.`,
  };
}

function clampLayout(
  layout: { grade: string; problems: number }[],
  discipline: ClimbDiscipline,
  maxIndex: number,
): { grade: string; problems: number }[] {
  const counts = new Map<number, number>();
  for (const item of layout) {
    const index = gradeIndex(discipline, item.grade)!;
    const clamped = Math.min(index, maxIndex);
    counts.set(clamped, (counts.get(clamped) ?? 0) + item.problems);
  }
  return [...counts]
    .sort(([a], [b]) => a - b)
    .map(([index, problems]) => ({
      grade: gradeAt(discipline, index),
      problems,
    }));
}

/** Limit session (§5.3): warm-up pyramid, then attempts around limit. */
function prescribeLimit(
  state: ClimbEngineState,
  ctx: EngineContext,
  pain: PainFlag | null,
  hold: Reason | null = null,
): ClimbPrescription {
  const climb = ctx.config.climb;
  const { warmupProblems, warmupBelowLimit, warmupSpan, restSec } = climb.limit;
  const deload = isDeloadWeek(ctx.weekType);
  const painHold = pain !== null && pain.severity < climb.pain.swapFrom;
  const discipline = sessionScale(state, "limit");
  const level = climbLevel(state, discipline, ctx.date, climb);
  const limit = limitBand(state, discipline, ctx.date, climb);
  const gradeOffset = mostRestrictiveCap(
    deload ? climb.deload.belowLimit : null,
    painHold ? climb.pain.belowLimit : null,
  );
  const restricted = deload || painHold;
  const emphasis: ClimbEmphasis | null = restricted
    ? null
    : climbEmphasis(level, climb.emphasis);
  const reasons: Reason[] = [];
  let grades: ClimbPrescription["grades"] = null;
  let warmup: ClimbPrescription["warmup"] = null;
  let problems = deload
    ? scaledRange(climb.problems.limit, climb.deload.problemShare)
    : climb.problems.limit;
  let maxHardAttempts = deload ? null : climb.maxHardAttempts;
  let backoff: ClimbPrescription["backoff"] = null;
  const hardLimit =
    level.limit && maxHardAttempts !== null
      ? limitGradeAt(state, discipline, addDays(ctx.date, -1), climb)
      : null;
  if (!level.limit || !limit) {
    reasons.push(noHistory("limit"));
  } else {
    const top = limit.limit - warmupBelowLimit;
    warmup = {
      grades: band(discipline, top - warmupSpan, top),
      problems: deload
        ? scaledRange(warmupProblems, climb.deload.problemShare)
        : warmupProblems,
    };
    const effectiveCentre = hold ? limit.limit : limit.centre;
    grades = restricted
      ? band(
          discipline,
          Math.max(0, limit.limit - gradeOffset! - 1),
          Math.max(0, limit.limit - gradeOffset!),
        )
      : band(discipline, effectiveCentre - 1, effectiveCentre + 1);
    reasons.push(gradeReason("limit", level.limit, climb.level), {
      code: "warmup",
      text: `Warm up with ${warmup.problems.min}–${warmup.problems.max} problems at ${warmup.grades.min}–${warmup.grades.max}, easy to harder.`,
    });
    if (!restricted) {
      if (hold) {
        reasons.push(hold);
      } else if (limit.centre > limit.limit) {
        reasons.push({
          code: "band_raised",
          text: `Band up a grade to ${grades.min}–${grades.max}: ${climb.limit.sessionsToRaise} limit sessions in a row sent at the top of the band or the middle within ${climb.limit.sendWithin} attempts${limit.raisedOn ? ` (last on ${limit.raisedOn})` : ""}.`,
        });
      } else {
        reasons.push({
          code: "grade_band",
          text: `${grades.min}–${grades.max}, around your limit grade.`,
        });
      }
      if (limit.streak > 0) {
        reasons.push({
          code: "band_streak",
          text: `${limit.streak} of ${climb.limit.sessionsToRaise} qualifying limit sessions in a row: send ${gradeAt(discipline, limit.centre + 1)}, or ${gradeAt(discipline, limit.centre)} within ${climb.limit.sendWithin} attempts, to move the band up.`,
        });
      }
      if (emphasis !== null && level.volume) {
        const gap = level.limit.index - level.volume.index;
        if (emphasis === "volume") {
          maxHardAttempts = climb.hardAttemptsFrom;
          problems = { min: 3, max: 3 };
          backoff = {
            grades: band(
              discipline,
              Math.max(0, level.volume.index - 2),
              Math.max(0, level.volume.index - 1),
            ),
            problems: {
              min: climb.emphasis.backoffProblems,
              max: climb.emphasis.backoffProblems,
            },
          };
          reasons.push({
            code: "emphasis_volume",
            text: `The ${gap}-grade limit-to-volume gap tilts this week toward volume: the limit session is shorter at 3 problems with a cap of ${maxHardAttempts} hard attempts, plus a ${climb.emphasis.backoffProblems}-problem back-off at ${backoff.grades.min}–${backoff.grades.max}.`,
          });
        } else if (emphasis === "limit") {
          problems = { min: 5, max: 5 };
          reasons.push({
            code: "emphasis_limit",
            text: `The ${gap}-grade limit-to-volume gap tilts this week toward limit: the limit session gets the full 5 problems.`,
          });
        } else {
          reasons.push({
            code: "emphasis_balanced",
            text: `The ${gap}-grade limit-to-volume gap keeps this week balanced.`,
          });
        }
      }
    }
  }
  reasons.push({
    code: "rest",
    text: `Rest ${restSec.min / 60}–${restSec.max / 60} minutes between attempts.`,
  });
  if (deload) {
    const ceiling = belowLimitGrade(discipline, level.limit, gradeOffset!);
    reasons.push({
      code: "deload",
      text: `${weekName(ctx.weekType)}: no attempts above ${ceiling} and about a third fewer problems.`,
    });
  } else if (maxHardAttempts !== null) {
    reasons.push({
      code: "attempt_cap",
      text: `Stop at ${maxHardAttempts} hard attempts, or from ${climb.hardAttemptsFrom} once quality drops.`,
    });
  }
  if (painHold && pain !== null) {
    reasons.push(
      painHoldReason(
        pain,
        discipline,
        level.limit,
        gradeOffset ?? climb.pain.belowLimit,
        "limit",
      ),
    );
  }
  return {
    workoutType: "limit",
    discipline,
    warmup,
    grades,
    problems,
    restSec,
    format: null,
    layout: null,
    rounds: null,
    backoff,
    maxHardAttempts,
    hardFrom: hardLimit
      ? gradeAt(
          discipline,
          Math.max(0, hardLimit.index - climb.level.hardBelowLimit),
        )
      : null,
    pain,
    reasons,
  };
}

/** Volume session (§5.3): alternating pyramid and 4×4 progression. */
function prescribeVolume(
  state: ClimbEngineState,
  ctx: EngineContext,
  pain: PainFlag | null,
  hold: Reason | null = null,
): ClimbPrescription {
  const climb = ctx.config.climb;
  const discipline = sessionScale(state, "volume");
  const level = climbLevel(state, discipline, ctx.date, climb);
  const { volume } = level;
  const deload = isDeloadWeek(ctx.weekType);
  const painHold = pain !== null && pain.severity < climb.pain.swapFrom;
  const painSwap = pain !== null && !painHold;
  const reduced = deload || painSwap;
  const gradeOffset = mostRestrictiveCap(
    deload ? climb.deload.belowLimit : null,
    painHold ? climb.pain.belowLimit : null,
    painSwap ? climb.pain.easyBelowLimit : null,
  );
  const emphasis: ClimbEmphasis | null =
    pain !== null || deload ? null : climbEmphasis(level, climb.emphasis);
  const format = volumeFormat(ctx.date);
  const step = volumeStep(state, discipline, ctx.date, climb);
  const fourByFour = climb.volume.fourByFour;
  const reasons: Reason[] = [];
  let grades: ClimbPrescription["grades"] = null;
  let layout: ClimbPrescription["layout"] = null;
  let problems =
    format === "pyramid"
      ? climb.problems.volume
      : { min: fourByFour.problems, max: fourByFour.problems };
  let rounds = format === "4x4" ? fourByFour.rounds : null;
  const restSec =
    format === "pyramid" ? climb.volume.restSec : fourByFour.restSec;

  if (reduced && format === "pyramid") {
    problems = step
      ? {
          min: Math.round(step.problems * climb.deload.problemShare),
          max: Math.round(step.problems * climb.deload.problemShare),
        }
      : scaledRange(climb.problems.volume, climb.deload.problemShare);
  } else if (reduced && format === "4x4") {
    rounds = Math.round(fourByFour.rounds * climb.deload.problemShare);
  }

  if (!volume || !step) {
    reasons.push(noHistory("volume"));
  } else {
    const heldProblems = hold
      ? Math.min(step.problems, climb.problems.volume.min)
      : step.problems;
    const heldShifts = hold ? 0 : step.shifts;
    const targetProblems =
      format === "pyramid" ? heldProblems : fourByFour.problems;
    const layoutProblems =
      reduced && format === "pyramid"
        ? Math.round(heldProblems * climb.deload.problemShare)
        : targetProblems;
    const plannedLayout = volumeLayout(
      step.volume,
      heldShifts,
      layoutProblems,
      discipline,
    );
    layout =
      gradeOffset !== null && level.limit
        ? clampLayout(
            plannedLayout,
            discipline,
            Math.max(0, level.limit.index - gradeOffset),
          )
        : plannedLayout;
    grades = {
      min: layout[0]!.grade,
      max: layout.at(-1)!.grade,
    };
    if (format === "pyramid") {
      problems = { min: layoutProblems, max: layoutProblems };
    }
    reasons.push(gradeReason("volume", volume, climb.level));
    if (hold) reasons.push(hold);
  }

  reasons.push({
    code: "format",
    text:
      format === "pyramid"
        ? `This week's pyramid alternates weekly with 4×4${layout ? `: ${problems.min} problems, ${layout.map((item) => `${item.problems} at ${item.grade}`).join(" and ")}` : ""}.`
        : `This week's 4×4 alternates weekly with a pyramid${layout ? `: ${fourByFour.problems} problems per round, ${layout.map((item) => `${item.problems} at ${item.grade}`).join(" and ")}` : ""}.`,
  });

  if (deload) {
    const ceiling = belowLimitGrade(discipline, level.limit, gradeOffset!);
    reasons.push({
      code: "deload",
      text: `${weekName(ctx.weekType)}: no attempts above ${ceiling}, about a third fewer problems, and this week does not count toward progression.`,
    });
  } else if (emphasis !== null && level.limit && level.volume) {
    const gap = level.limit.index - level.volume.index;
    if (emphasis === "volume") {
      reasons.push({
        code: "emphasis_volume",
        text: `The ${gap}-grade gap tilts content toward volume; this volume session stays unchanged. The limit session is trimmed to 3 problems with a cap of ${climb.hardAttemptsFrom} hard attempts and a ${climb.emphasis.backoffProblems}-problem back-off.`,
      });
    } else if (emphasis === "limit") {
      reasons.push({
        code: "emphasis_limit",
        text: `The ${gap}-grade gap tilts content toward limit; this volume session stays unchanged and the limit session gets the full 5 problems.`,
      });
    } else {
      reasons.push({
        code: "emphasis_balanced",
        text: `The ${gap}-grade gap keeps content balanced; this volume session is unchanged.`,
      });
    }
  }

  if (painHold && pain !== null) {
    reasons.push(
      painHoldReason(
        pain,
        discipline,
        level.limit,
        gradeOffset ?? climb.pain.belowLimit,
        "volume",
      ),
    );
  }

  if (step && volume) {
    if (!deload && pain === null && step.problems < climb.problems.volume.max) {
      reasons.push({
        code: "add_sends",
        text: `Send all ${step.problems} problems in the pyramid to add ${climb.volume.addSends} to the next pyramid.`,
      });
    }
    if (
      !deload &&
      pain === null &&
      step.problems >= climb.problems.volume.max &&
      step.shifts < climb.volume.maxShifts &&
      step.streak > 0
    ) {
      reasons.push({
        code: "shift_streak",
        text: `${step.streak} of ${climb.volume.sessionsToShift} full sessions at RPE ${climb.volume.easyRpe} or below toward shifting a third up one grade.`,
      });
    }
    if (step.shifts > 0) {
      reasons.push({
        code: "grades_shifted",
        text: `${step.shifts} third${step.shifts === 1 ? "" : "s"} moved up one grade after ${climb.volume.sessionsToShift} full sessions at RPE ${climb.volume.easyRpe} or below${step.steppedOn ? ` (last on ${step.steppedOn})` : ""}.`,
      });
    }
    if (step.shifts === climb.volume.maxShifts) {
      reasons.push({
        code: "band_top",
        text: `Everything is at ${gradeAt(discipline, step.volume - 1)}; the band moves when your volume grade rises.`,
      });
    }
  }

  const restUnit = format === "pyramid" ? "between problems" : "between rounds";
  reasons.push({
    code: "rest",
    text: `Rest ${restSec.min / 60}–${restSec.max / 60} minutes ${restUnit}.`,
  });

  return {
    workoutType: "volume",
    discipline,
    warmup: null,
    grades,
    problems,
    restSec,
    format,
    layout,
    rounds,
    backoff: null,
    maxHardAttempts: null,
    hardFrom: null,
    pain,
    reasons,
  };
}

/** Climbing engine v1 (SPEC §5.3), built on the level model. */
export const climbEngine: ModalityEngine<
  ClimbEngineState,
  ClimbIntent,
  ClimbPrescription,
  ClimbSessionLog
> & {
  initState(
    onboarding: Onboarding | null,
    onboardingDate?: string | null,
  ): ClimbEngineState;
} = {
  modality: "climb",
  version: CLIMB_ENGINE_VERSION,
  initState: initClimbState,
  update: updateClimbState,
  prescribe: (state, { workoutType, hold = null }, ctx) => {
    const pain = climbPain(ctx.pain ?? [], ctx.config.climb.pain);
    if (pain && pain.severity >= ctx.config.climb.pain.swapFrom) {
      const volume = prescribeVolume(state, ctx, pain, hold);
      const level = climbLevel(
        state,
        volume.discipline,
        ctx.date,
        ctx.config.climb,
      );
      return {
        ...volume,
        reasons: [
          painSwapReason(
            pain,
            volume.discipline,
            level.limit,
            ctx.config.climb.pain.easyBelowLimit,
          ),
          ...volume.reasons,
        ],
      };
    }
    if (ctx.readiness === "red") {
      const volume = prescribeVolume(
        state,
        { ...ctx, weekType: "deload" },
        pain,
        hold,
      );
      return {
        ...volume,
        reasons: [
          {
            code: "readiness_red",
            text: "Red readiness: easy volume well below limit, or take mobility or rest instead.",
          },
          ...volume.reasons,
        ],
      };
    }
    if (workoutType === "limit" && ctx.readiness === "yellow") {
      const volume = prescribeVolume(state, ctx, pain, hold);
      return {
        ...volume,
        reasons: [
          {
            code: "readiness_swap",
            text: "Yellow readiness: a volume session instead of limit.",
          },
          ...volume.reasons,
        ],
      };
    }
    return workoutType === "limit"
      ? prescribeLimit(state, ctx, pain, hold)
      : prescribeVolume(state, ctx, pain, hold);
  },
  reviewWeek: (_state, logs) => ({
    reasons: [
      {
        code: "sessions_logged",
        text: `${logs.length} climbing ${logs.length === 1 ? "session" : "sessions"} logged.`,
      },
    ],
  }),
};
