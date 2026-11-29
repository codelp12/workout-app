import type {
  Ascent,
  ClimbDiscipline,
  Onboarding,
  SessionLog,
} from "@workout-app/shared";
import type { ClimbWorkoutType, Range } from "../config.js";
import { disciplineOf, gradeAt, gradeIndex } from "../grades.js";
import type { ModalityEngine, Reason } from "../types.js";

export type ClimbIntent = { workoutType: ClimbWorkoutType };

/** What the stub knows about one grade scale. */
export type ScaleState = {
  limitGrade: string | null;
  volumeGrade: string | null;
  /** Hardest send on this scale of the latest session that had one. */
  lastSend: { date: string; grade: string } | null;
};

export type ClimbState = {
  /** The setup scale, for session types that haven't logged one yet. */
  discipline: ClimbDiscipline;
  scales: Record<ClimbDiscipline, ScaleState>;
  /** Each session type's scale, from its latest session with graded climbs (#119). */
  sessionScales: Partial<Record<ClimbWorkoutType, ClimbDiscipline>>;
};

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

export type ClimbSessionLog = {
  session: Pick<SessionLog, "localDate">;
  /** The planned session's type, when the log came from one. */
  workoutType?: ClimbWorkoutType;
  ascents: readonly Pick<Ascent, "grade" | "style">[];
};

const emptyScale: ScaleState = {
  limitGrade: null,
  volumeGrade: null,
  lastSend: null,
};

function initState(onboarding: Onboarding | null): ClimbState {
  const climb = onboarding?.climb;
  const discipline = climb?.discipline ?? "boulder";
  const scales = { boulder: emptyScale, route: emptyScale };
  if (climb) {
    scales[discipline] = {
      limitGrade: climb.limitGrade,
      volumeGrade: climb.volumeGrade,
      lastSend: null,
    };
  }
  return { discipline, scales, sessionScales: {} };
}

function update(state: ClimbState, log: ClimbSessionLog): ClimbState {
  const date = log.session.localDate;
  let scales = state.scales;
  for (const discipline of ["boulder", "route"] as const) {
    let best: number | null = null;
    for (const ascent of log.ascents) {
      if (ascent.style === "attempt") continue;
      const index = gradeIndex(discipline, ascent.grade);
      if (index !== null && (best === null || index > best)) best = index;
    }
    const scale = scales[discipline];
    if (best === null || (scale.lastSend && scale.lastSend.date > date)) {
      continue;
    }
    scales = {
      ...scales,
      [discipline]: {
        ...scale,
        lastSend: { date, grade: gradeAt(discipline, best) },
      },
    };
  }
  // The session type keeps the scale most of its latest climbs were on.
  const counts = { boulder: 0, route: 0 };
  for (const ascent of log.ascents) {
    const discipline = disciplineOf(ascent.grade);
    if (discipline) counts[discipline]++;
  }
  const scale =
    counts.boulder === counts.route
      ? null
      : counts.boulder > counts.route
        ? "boulder"
        : "route";
  const sessionScales =
    log.workoutType && scale
      ? { ...state.sessionScales, [log.workoutType]: scale }
      : state.sessionScales;
  return scales === state.scales && sessionScales === state.sessionScales
    ? state
    : { ...state, scales, sessionScales };
}

/** Phase 1 climbing stub: fixed bands around the setup grades (SPEC §5.3). */
export const climbStub: ModalityEngine<
  ClimbState,
  ClimbIntent,
  ClimbPrescription,
  ClimbSessionLog
> = {
  modality: "climb",
  version: "stub-2",
  initState,
  prescribe: (state, { workoutType }, ctx) => {
    const discipline = state.sessionScales[workoutType] ?? state.discipline;
    const { limitGrade, volumeGrade, lastSend } = state.scales[discipline];
    const problems = ctx.config.climb.problems[workoutType];
    const maxHardAttempts =
      workoutType === "limit" ? ctx.config.climb.maxHardAttempts : null;
    const grade = workoutType === "limit" ? limitGrade : volumeGrade;
    const index = grade === null ? null : gradeIndex(discipline, grade);
    const reasons: Reason[] = [];
    let grades: ClimbPrescription["grades"] = null;
    if (grade === null || index === null) {
      reasons.push({
        code: "no_history",
        text: `No ${workoutType} grade yet: climb by feel and log your sends.`,
      });
    } else {
      // Limit: limit−1 to limit+1. Volume: volume−2 to volume−1.
      const [low, high] =
        workoutType === "limit"
          ? [index - 1, index + 1]
          : [index - 2, index - 1];
      grades = {
        min: gradeAt(discipline, low),
        max: gradeAt(discipline, high),
      };
      reasons.push({
        code: "from_setup",
        text: `${grades.min}–${grades.max}, around your ${workoutType} grade of ${grade}.`,
      });
    }
    if (maxHardAttempts !== null) {
      reasons.push({
        code: "attempt_cap",
        text: `Stop at ${maxHardAttempts} hard attempts, or sooner if quality drops.`,
      });
    }
    if (lastSend) {
      reasons.push({
        code: "last_send",
        text: `Last hardest send: ${lastSend.grade} (${lastSend.date}).`,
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
  update,
  reviewWeek: (_state, logs) => ({
    reasons: [
      {
        code: "sessions_logged",
        text: `${logs.length} climbing ${logs.length === 1 ? "session" : "sessions"} logged.`,
      },
    ],
  }),
};
