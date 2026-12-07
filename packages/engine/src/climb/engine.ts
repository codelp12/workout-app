import type { ClimbDiscipline, Onboarding } from "@workout-app/shared";
import type { ClimbWorkoutType, Range } from "../config.js";
import { gradeAt } from "../grades.js";
import type { ModalityEngine, Reason } from "../types.js";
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

export type ClimbIntent = { workoutType: ClimbWorkoutType };

export type ClimbPrescription = {
  workoutType: ClimbWorkoutType;
  discipline: ClimbDiscipline;
  /** Null when there are no grades to base it on. */
  grades: { min: string; max: string } | null;
  problems: Range;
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
    const climb = ctx.config.climb;
    const discipline: ClimbDiscipline = sessionScale(state, workoutType);
    const level = climbLevel(state, discipline, ctx.date, climb);
    const problems = climb.problems[workoutType];
    const maxHardAttempts =
      workoutType === "limit" ? climb.maxHardAttempts : null;
    const grade = workoutType === "limit" ? level.limit : level.volume;
    const reasons: Reason[] = [];
    let grades: ClimbPrescription["grades"] = null;
    if (grade === null) {
      reasons.push({
        code: "no_history",
        text: `No ${workoutType} grade yet: climb by feel and log your sends.`,
      });
    } else {
      // Limit: limit−1 to limit+1. Volume: volume−2 to volume−1.
      const [low, high] =
        workoutType === "limit"
          ? [grade.index - 1, grade.index + 1]
          : [grade.index - 2, grade.index - 1];
      grades = {
        min: gradeAt(discipline, low),
        max: gradeAt(discipline, high),
      };
      reasons.push(gradeReason(workoutType, grade, climb.level), {
        code: "grade_band",
        text: `${grades.min}–${grades.max}, around your ${workoutType} grade.`,
      });
    }
    if (maxHardAttempts !== null) {
      reasons.push({
        code: "attempt_cap",
        text: `Stop at ${maxHardAttempts} hard attempts, or sooner if quality drops.`,
      });
    }
    return {
      workoutType,
      discipline,
      grades,
      problems,
      maxHardAttempts,
      reasons,
    };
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
