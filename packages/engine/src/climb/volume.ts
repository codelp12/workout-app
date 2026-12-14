import {
  addDays,
  daysBetween,
  weekStartOf,
  type ClimbDiscipline,
} from "@workout-app/shared";
import type { EngineConfig } from "../config.js";
import { gradeAt, gradeIndex } from "../grades.js";
import { volumeGradeAt, type ClimbEngineState } from "./state.js";

type ClimbConfig = EngineConfig["climb"];

export type VolumeFormat = "pyramid" | "4x4";

function meetsLayout(
  sends: number[],
  layout: { index: number; problems: number }[],
  rounds: number,
): boolean {
  const requirements = layout.map(({ index, problems }) => ({
    index,
    problems: problems * rounds,
  }));
  return requirements.every(({ index }) => {
    const required = requirements.reduce(
      (total, requirement) =>
        requirement.index >= index ? total + requirement.problems : total,
      0,
    );
    return sends.filter((send) => send >= index).length >= required;
  });
}

export type VolumeStep = {
  volume: number;
  problems: number;
  shifts: number;
  streak: number;
  steppedOn: string | null;
};

/** Volume format alternates by week, anchored to Monday 2024-01-01. */
export function volumeFormat(date: string): VolumeFormat {
  const weeks = daysBetween("2024-01-01", weekStartOf(date)) / 7;
  return weeks % 2 === 0 ? "pyramid" : "4x4";
}

/** Volume-session progression through logs before `date`. */
export function volumeStep(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  date: string,
  config: ClimbConfig,
): VolumeStep | null {
  let problems = config.problems.volume.min;
  let shifts = 0;
  let streak = 0;
  let anchor: number | null = null;
  let steppedOn: string | null = null;

  for (const entry of state.entries[discipline]) {
    if (entry.date !== null && entry.date >= date) break;
    if (entry.workoutType !== "volume" || entry.date === null) continue;
    if (entry.deload || entry.held) continue;

    const before = volumeGradeAt(
      state,
      discipline,
      addDays(weekStartOf(entry.date), -1),
      config,
    );
    if (before === null) continue;

    if (before.index !== anchor) {
      shifts = 0;
      streak = 0;
      anchor = before.index;
    }

    const format = volumeFormat(entry.date);
    const fourByFour = format === "4x4";
    const layout =
      entry.planned?.layout ??
      volumeLayout(
        before.index,
        shifts,
        fourByFour ? config.volume.fourByFour.problems : problems,
        discipline,
      ).map(({ grade, problems }) => ({
        index: gradeIndex(discipline, grade)!,
        problems,
      }));
    const full = meetsLayout(
      entry.sends,
      layout,
      entry.planned
        ? (entry.planned.rounds ?? 1)
        : fourByFour
          ? config.volume.fourByFour.rounds
          : 1,
    );

    if (format === "pyramid" && problems < config.problems.volume.max) {
      if (full) {
        problems = Math.min(
          problems + config.volume.addSends,
          config.problems.volume.max,
        );
        steppedOn = entry.date;
      }
      streak = 0;
    } else if (problems < config.problems.volume.max) {
      streak = 0;
    } else if (
      full &&
      entry.rpe !== null &&
      entry.rpe <= config.volume.easyRpe
    ) {
      streak++;
      if (streak >= config.volume.sessionsToShift) {
        if (shifts < config.volume.maxShifts) {
          shifts++;
          steppedOn = entry.date;
        }
        streak = 0;
      }
    } else {
      streak = 0;
    }
  }

  const current = volumeGradeAt(state, discipline, date, config);
  if (current === null) return null;
  if (current.index !== anchor) {
    shifts = 0;
    streak = 0;
  }
  return {
    volume: current.index,
    problems,
    shifts,
    streak,
    steppedOn,
  };
}

/** Split problems across the base and shifted thirds, easiest grade first. */
export function volumeLayout(
  volume: number,
  shifts: number,
  problems: number,
  discipline: ClimbDiscipline,
): { grade: string; problems: number }[] {
  const top = Math.round((problems * (1 + shifts)) / 3);
  const base = problems - top;
  const buckets = [
    { index: Math.max(0, volume - 2), problems: base },
    { index: Math.max(0, volume - 1), problems: top },
  ];
  const merged = new Map<number, number>();
  for (const bucket of buckets) {
    if (bucket.problems > 0) {
      merged.set(
        bucket.index,
        (merged.get(bucket.index) ?? 0) + bucket.problems,
      );
    }
  }
  return [...merged]
    .sort(([a], [b]) => a - b)
    .map(([index, count]) => ({
      grade: gradeAt(discipline, index),
      problems: count,
    }));
}
