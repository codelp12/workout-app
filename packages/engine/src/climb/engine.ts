import type { ClimbDiscipline, Onboarding } from "@workout-app/shared";
import type { ClimbWorkoutType, Range } from "../config.js";
import { gradeAt } from "../grades.js";
import type { EngineContext, ModalityEngine, Reason } from "../types.js";
import { limitBand } from "./limit.js";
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
  sessionScale,
  updateClimbState,
  type ClimbEngineState,
  type ClimbSessionLog,
  type GradeLevel,
} from "./state.js";

export type GradeRange = { min: string; max: string };

export type ClimbIntent = { workoutType: ClimbWorkoutType };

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
  /** Limit sessions only. */
  maxHardAttempts: number | null;
  reasons: Reason[];
};

function gradeReason(
  kind: "limit" | "volume",
  level: GradeLevel,
  config: { limitDays: number; volumeDays: number; volumeSends: number },
): Reason {
  const what =
    kind === "limit"
      ? `hardest send in the last ${config.limitDays / 7} weeks`
      : `highest grade with ${config.volumeSends}+ sends in one session in the last ${config.volumeDays / 7} weeks`;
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

/** Limit session (§5.3): warm-up pyramid, then attempts around limit. */
function prescribeLimit(
  state: ClimbEngineState,
  ctx: EngineContext,
): ClimbPrescription {
  const climb = ctx.config.climb;
  const { warmupProblems, warmupBelowLimit, warmupSpan, restSec } = climb.limit;
  const discipline = sessionScale(state, "limit");
  const level = climbLevel(state, discipline, ctx.date, climb);
  const limit = limitBand(state, discipline, ctx.date, climb);
  const reasons: Reason[] = [];
  let grades: ClimbPrescription["grades"] = null;
  let warmup: ClimbPrescription["warmup"] = null;
  if (!level.limit || !limit) {
    reasons.push(noHistory("limit"));
  } else {
    const top = limit.limit - warmupBelowLimit;
    warmup = {
      grades: band(discipline, top - warmupSpan, top),
      problems: warmupProblems,
    };
    grades = band(discipline, limit.centre - 1, limit.centre + 1);
    reasons.push(gradeReason("limit", level.limit, climb.level), {
      code: "warmup",
      text: `Warm up with ${warmupProblems.min}–${warmupProblems.max} problems at ${warmup.grades.min}–${warmup.grades.max}, easy to harder.`,
    });
    if (limit.centre > limit.limit) {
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
  }
  reasons.push(
    {
      code: "rest",
      text: `Rest ${restSec.min / 60}–${restSec.max / 60} minutes between attempts.`,
    },
    {
      code: "attempt_cap",
      text: `Stop at ${climb.maxHardAttempts} hard attempts, or from ${climb.hardAttemptsFrom} once quality drops.`,
    },
  );
  return {
    workoutType: "limit",
    discipline,
    warmup,
    grades,
    problems: climb.problems.limit,
    restSec,
    format: null,
    layout: null,
    rounds: null,
    maxHardAttempts: climb.maxHardAttempts,
    reasons,
  };
}

/** Volume session (§5.3): alternating pyramid and 4×4 progression. */
function prescribeVolume(
  state: ClimbEngineState,
  ctx: EngineContext,
): ClimbPrescription {
  const climb = ctx.config.climb;
  const discipline = sessionScale(state, "volume");
  const { volume } = climbLevel(state, discipline, ctx.date, climb);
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
  const rounds = format === "4x4" ? fourByFour.rounds : null;
  const restSec =
    format === "pyramid" ? climb.volume.restSec : fourByFour.restSec;

  if (!volume || !step) {
    reasons.push(noHistory("volume"));
  } else {
    const targetProblems =
      format === "pyramid" ? step.problems : fourByFour.problems;
    layout = volumeLayout(step.volume, step.shifts, targetProblems, discipline);
    grades = {
      min: layout[0]!.grade,
      max: layout.at(-1)!.grade,
    };
    if (format === "pyramid") {
      problems = { min: step.problems, max: step.problems };
    }
    reasons.push(gradeReason("volume", volume, climb.level));
  }

  reasons.push({
    code: "format",
    text:
      format === "pyramid"
        ? `This week's pyramid alternates weekly with 4×4${layout ? `: ${problems.min} problems, ${layout.map((item) => `${item.problems} at ${item.grade}`).join(" and ")}` : ""}.`
        : `This week's 4×4 alternates weekly with a pyramid${layout ? `: ${fourByFour.problems} problems per round, ${layout.map((item) => `${item.problems} at ${item.grade}`).join(" and ")}` : ""}.`,
  });

  if (step && volume) {
    if (step.problems < climb.problems.volume.max) {
      reasons.push({
        code: "add_sends",
        text: `Send all ${step.problems} problems in the pyramid to add ${climb.volume.addSends} to the next pyramid.`,
      });
    }
    if (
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
    maxHardAttempts: null,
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
  prescribe: (state, { workoutType }, ctx) => {
    if (workoutType === "limit" && ctx.readiness === "yellow") {
      const volume = prescribeVolume(state, ctx);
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
      ? prescribeLimit(state, ctx)
      : prescribeVolume(state, ctx);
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
