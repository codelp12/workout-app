import {
  addDays,
  type ClimbDiscipline,
  type Onboarding,
  type ProjectStatus,
} from "@workout-app/shared";
import type { ClimbWorkoutType, EngineConfig } from "../config.js";
import { gradeAt, gradeIndex } from "../grades.js";
import { gradeWindow } from "./grade-reason.js";
import {
  hardAttempts,
  initClimbState,
  limitGradeAt,
  updateClimbState,
  volumeGradeAt,
  type ClimbEngineState,
  type ClimbSessionLog,
  type GradeLevel,
  type ScaleEntry,
} from "./state.js";

type ClimbConfig = EngineConfig["climb"];

export type GradeChange = {
  before: string | null;
  after: string | null;
  reason: string;
};

export type ClimbScaleReview = {
  discipline: ClimbDiscipline;
  sends: { last: number; before: number };
  hardest: { last: string | null; before: string | null };
  pyramid: { grade: string; last: number; before: number }[];
  limit: GradeChange;
  volume: GradeChange;
  hardAttempts: { last: number; before: number };
  projects: {
    id: string;
    name: string;
    grade: string;
    attempts: number;
    sessions: number;
    sent: boolean;
  }[];
};

export type ClimbReview = {
  sessions: { done: number; planned: number };
  scales: ClimbScaleReview[];
};

export type ClimbReviewInput = {
  weekStart: string;
  onboarding: Onboarding | null;
  onboardingDate: string | null;
  logs: readonly ClimbSessionLog[];
  planned: readonly {
    date: string;
    workoutType: ClimbWorkoutType;
    done: boolean;
  }[];
  projects: readonly {
    id: string;
    name: string;
    grade: string;
    status: ProjectStatus;
    sentAt: string | null;
  }[];
  config: ClimbConfig;
};

type Send = { index: number };

const isSend = (style: ClimbSessionLog["ascents"][number]["style"]) =>
  style !== "attempt";

function sendsFor(
  logs: readonly ClimbSessionLog[],
  discipline: ClimbDiscipline,
): Send[] {
  return logs.flatMap((log) =>
    log.ascents.flatMap((ascent) => {
      if (!isSend(ascent.style)) return [];
      const index = gradeIndex(discipline, ascent.grade);
      return index === null ? [] : [{ index }];
    }),
  );
}

function countsByGrade(sends: readonly Send[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const send of sends) {
    counts.set(send.index, (counts.get(send.index) ?? 0) + 1);
  }
  return counts;
}

function gradeChangeReason(
  kind: "limit" | "volume",
  discipline: ClimbDiscipline,
  before: GradeLevel | null,
  after: GradeLevel | null,
  limitBefore: GradeLevel | null,
  limitAfter: GradeLevel | null,
  logs: readonly ClimbSessionLog[],
  through: string,
  config: ClimbConfig,
): string {
  if (after === null) return "No grade yet.";

  const window = gradeWindow(kind, config.level);
  if (before === null || after.index > before.index) {
    if (kind === "limit") {
      const from = addDays(through, -(config.level.limitDays - 1));
      const count = sendsFor(
        logs.filter((log) => {
          const date = log.session.localDate;
          return date >= from && date <= through;
        }),
        discipline,
      ).filter((send) => send.index === after.index).length;
      return `Up to ${after.grade}: ${count} ${count === 1 ? "send" : "sends"} at ${after.grade} in ${window}.`;
    }
    if (
      before !== null &&
      limitBefore !== null &&
      limitAfter !== null &&
      before.index === limitBefore.index &&
      limitAfter.index > limitBefore.index
    ) {
      return `Up to ${after.grade}: your limit grade rose, and volume can go up to it.`;
    }
    return `Up to ${after.grade}: ${config.level.volumeSends}+ sends at ${after.grade} or harder in one session in ${window}.`;
  }
  if (after.index < before.index) {
    const nextGrade = gradeAt(discipline, after.index + 1);
    return kind === "limit"
      ? `Down to ${after.grade}: no send at ${nextGrade} in ${window}.`
      : `Down to ${after.grade}: no session with ${config.level.volumeSends}+ sends at ${nextGrade} or harder in ${window}.`;
  }
  return `Held at ${after.grade}.`;
}

function gradeChange(
  kind: "limit" | "volume",
  discipline: ClimbDiscipline,
  state: ClimbEngineState,
  beforeDate: string,
  afterDate: string,
  logs: readonly ClimbSessionLog[],
  config: ClimbConfig,
): GradeChange {
  const before =
    kind === "limit"
      ? limitGradeAt(state, discipline, beforeDate, config)
      : volumeGradeAt(state, discipline, beforeDate, config);
  const after =
    kind === "limit"
      ? limitGradeAt(state, discipline, afterDate, config)
      : volumeGradeAt(state, discipline, afterDate, config);
  const limitBefore =
    kind === "volume"
      ? limitGradeAt(state, discipline, beforeDate, config)
      : null;
  const limitAfter =
    kind === "volume"
      ? limitGradeAt(state, discipline, afterDate, config)
      : null;
  return {
    before: before?.grade ?? null,
    after: after?.grade ?? null,
    reason: gradeChangeReason(
      kind,
      discipline,
      before,
      after,
      limitBefore,
      limitAfter,
      logs,
      afterDate,
      config,
    ),
  };
}

function hardAttemptsFor(
  logs: readonly ClimbSessionLog[],
  discipline: ClimbDiscipline,
  state: ClimbEngineState,
  config: ClimbConfig,
): number {
  return logs.reduce((total, log) => {
    const entry: Pick<ScaleEntry, "date" | "climbs"> = {
      date: log.session.localDate,
      climbs: log.ascents.flatMap((ascent) => {
        const index = gradeIndex(discipline, ascent.grade);
        return index === null
          ? []
          : [
              {
                index,
                attempts: ascent.attempts,
                sent: isSend(ascent.style),
              },
            ];
      }),
    };
    return total + hardAttempts(state, discipline, entry, config);
  }, 0);
}

function projectsFor(
  logs: readonly ClimbSessionLog[],
  discipline: ClimbDiscipline,
  projects: ClimbReviewInput["projects"],
  lastWeekStart: string,
  lastWeekEnd: string,
): ClimbScaleReview["projects"] {
  return projects
    .flatMap((project) => {
      if (gradeIndex(discipline, project.grade) === null) return [];
      let attempts = 0;
      let sessions = 0;
      let sent =
        project.sentAt !== null &&
        project.sentAt >= lastWeekStart &&
        project.sentAt <= lastWeekEnd;
      for (const log of logs) {
        const ascents = log.ascents.filter(
          (ascent) =>
            ascent.projectId === project.id &&
            gradeIndex(discipline, ascent.grade) !== null,
        );
        if (ascents.length === 0) continue;
        sessions++;
        for (const ascent of ascents) {
          attempts += ascent.attempts;
          sent ||= isSend(ascent.style);
        }
      }
      return sessions === 0
        ? []
        : [
            {
              id: project.id,
              name: project.name,
              grade: project.grade,
              attempts,
              sessions,
              sent,
            },
          ];
    })
    .sort((a, b) =>
      a.name < b.name
        ? -1
        : a.name > b.name
          ? 1
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0,
    );
}

function scaleReview(
  discipline: ClimbDiscipline,
  lastWeek: readonly ClimbSessionLog[],
  weekBefore: readonly ClimbSessionLog[],
  logs: readonly ClimbSessionLog[],
  projects: ClimbReviewInput["projects"],
  state: ClimbEngineState,
  weekBeforeEnd: string,
  lastWeekStart: string,
  lastWeekEnd: string,
  config: ClimbConfig,
): ClimbScaleReview {
  const lastSends = sendsFor(lastWeek, discipline);
  const beforeSends = sendsFor(weekBefore, discipline);
  const lastCounts = countsByGrade(lastSends);
  const beforeCounts = countsByGrade(beforeSends);
  const grades = new Set([...lastCounts.keys(), ...beforeCounts.keys()]);
  return {
    discipline,
    sends: { last: lastSends.length, before: beforeSends.length },
    hardest: {
      last:
        lastSends.length > 0
          ? gradeAt(
              discipline,
              Math.max(...lastSends.map((send) => send.index)),
            )
          : null,
      before:
        beforeSends.length > 0
          ? gradeAt(
              discipline,
              Math.max(...beforeSends.map((send) => send.index)),
            )
          : null,
    },
    pyramid: [...grades]
      .sort((a, b) => b - a)
      .map((index) => ({
        grade: gradeAt(discipline, index),
        last: lastCounts.get(index) ?? 0,
        before: beforeCounts.get(index) ?? 0,
      })),
    limit: gradeChange(
      "limit",
      discipline,
      state,
      weekBeforeEnd,
      lastWeekEnd,
      logs,
      config,
    ),
    volume: gradeChange(
      "volume",
      discipline,
      state,
      weekBeforeEnd,
      lastWeekEnd,
      logs,
      config,
    ),
    hardAttempts: {
      last: hardAttemptsFor(lastWeek, discipline, state, config),
      before: hardAttemptsFor(weekBefore, discipline, state, config),
    },
    projects: projectsFor(
      lastWeek,
      discipline,
      projects,
      lastWeekStart,
      lastWeekEnd,
    ),
  };
}

export function reviewClimbWeek(input: ClimbReviewInput): ClimbReview {
  const lastWeekStart = addDays(input.weekStart, -7);
  const weekBeforeStart = addDays(input.weekStart, -14);
  const weekBeforeEnd = addDays(lastWeekStart, -1);
  const lastWeekEnd = addDays(input.weekStart, -1);
  const logs = [...input.logs]
    .filter((log) => log.session.localDate < input.weekStart)
    .sort((a, b) =>
      a.session.localDate < b.session.localDate
        ? -1
        : a.session.localDate > b.session.localDate
          ? 1
          : 0,
    );
  const weekBefore = logs.filter((log) => {
    const date = log.session.localDate;
    return date >= weekBeforeStart && date <= weekBeforeEnd;
  });
  const lastWeek = logs.filter((log) => {
    const date = log.session.localDate;
    return date >= lastWeekStart && date <= lastWeekEnd;
  });
  let state = initClimbState(input.onboarding, input.onboardingDate);
  for (const log of logs) state = updateClimbState(state, log);
  const disciplines = (["boulder", "route"] as const).filter((discipline) =>
    [...weekBefore, ...lastWeek].some((log) =>
      log.ascents.some(
        (ascent) => gradeIndex(discipline, ascent.grade) !== null,
      ),
    ),
  );
  const planned = input.planned.filter(
    (session) => session.date >= lastWeekStart && session.date <= lastWeekEnd,
  );
  return {
    sessions: {
      done: planned.filter((session) => session.done).length,
      planned: planned.length,
    },
    scales: disciplines.map((discipline) =>
      scaleReview(
        discipline,
        lastWeek,
        weekBefore,
        logs,
        input.projects,
        state,
        weekBeforeEnd,
        lastWeekStart,
        lastWeekEnd,
        input.config,
      ),
    ),
  };
}
