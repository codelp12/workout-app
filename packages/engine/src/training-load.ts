import {
  addDays,
  MODALITIES,
  weekStartOf,
  type Modality,
  type RunLog,
  type SessionLog,
} from "@workout-app/shared";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";

export type LoadSession = Pick<
  SessionLog,
  | "id"
  | "modality"
  | "startedAt"
  | "endedAt"
  | "localDate"
  | "rpe"
  | "deletedAt"
>;

export type LoadRun = Pick<
  RunLog,
  "sessionLogId" | "durationSec" | "updatedAt" | "deletedAt"
>;

/** A Monday-to-Sunday week's session loads: RPE × minutes (SPEC §5.5). */
export type WeekLoad = {
  weekStart: string;
  total: number;
  byModality: Record<Modality, number>;
};

export type LoadWarning = {
  code: "above_average" | "rising_weeks";
  text: string;
};

export type TrainingLoad = {
  week: WeekLoad;
  /** The trailing weeks, oldest first; weeks with nothing logged are zero. */
  previous: WeekLoad[];
  /** `null` until there's enough history to compare against. */
  average: number | null;
  warnings: LoadWarning[];
};

/** Whether `value` is more than `rise` above `base`, ignoring float noise. */
const rose = (value: number, base: number, rise: number) =>
  value - base * (1 + rise) > 1e-9;

const percentAbove = (value: number, base: number) =>
  Math.round((value / base - 1) * 100);

/**
 * The load of the week starting Monday `weekStart` against the weeks before
 * it, with soft spike warnings. Only finished sessions with an RPE count. A run
 * counts its logged duration; anything else the time from start to finish.
 * The first week ever logged may be partial, so it's never a baseline. A week
 * still in progress can be assessed, since its total only grows.
 */
export function assessTrainingLoad(
  input: {
    weekStart: string;
    sessions: readonly LoadSession[];
    runs: readonly LoadRun[];
    /** The assessed week's name in warnings, e.g. "Last week's" in a review. */
    weekLabel?: string;
  },
  config: EngineConfig["load"] = ENGINE_CONFIG.load,
): TrainingLoad {
  const runSeconds = new Map<string, number>();
  for (const run of [...input.runs].sort((a, b) => a.updatedAt - b.updatedAt)) {
    if (run.deletedAt === null && run.durationSec !== null)
      runSeconds.set(run.sessionLogId, run.durationSec);
  }

  const weeks = new Map<string, WeekLoad>();
  const emptyWeek = (weekStart: string): WeekLoad => ({
    weekStart,
    total: 0,
    byModality: Object.fromEntries(MODALITIES.map((m) => [m, 0])) as Record<
      Modality,
      number
    >,
  });
  let firstWeek: string | null = null;
  for (const s of input.sessions) {
    if (s.deletedAt !== null || s.endedAt === null || s.rpe === null) continue;
    const seconds =
      (s.modality === "run" ? runSeconds.get(s.id) : undefined) ??
      (s.endedAt - s.startedAt) / 1000;
    const minutes = Math.min(
      config.maxSessionMinutes,
      Math.max(0, Math.round(seconds / 60)),
    );
    const start = weekStartOf(s.localDate);
    const week = weeks.get(start) ?? emptyWeek(start);
    week.total += s.rpe * minutes;
    week.byModality[s.modality] += s.rpe * minutes;
    weeks.set(start, week);
    if (firstWeek === null || start < firstWeek) firstWeek = start;
  }

  const weekAt = (back: number) => {
    const start = addDays(input.weekStart, -7 * back);
    return weeks.get(start) ?? emptyWeek(start);
  };
  const isBaseline = (week: WeekLoad) =>
    firstWeek !== null && week.weekStart > firstWeek;

  const week = weekAt(0);
  const previous = Array.from({ length: config.trailingWeeks }, (_, i) =>
    weekAt(config.trailingWeeks - i),
  );
  const average = isBaseline(previous[0]!)
    ? previous.reduce((sum, w) => sum + w.total, 0) / previous.length
    : null;

  const warnings: LoadWarning[] = [];
  if (
    average !== null &&
    average > 0 &&
    rose(week.total, average, config.aboveAverage)
  )
    warnings.push({
      code: "above_average",
      text: `${input.weekLabel ?? "This week's"} load is ${percentAbove(week.total, average)}% above your ${config.trailingWeeks}-week average.`,
    });

  const streak = Array.from({ length: config.consecutiveRises + 1 }, (_, i) =>
    weekAt(config.consecutiveRises - i),
  );
  if (
    isBaseline(streak[0]!) &&
    streak.every(
      (w, i) =>
        i === 0 ||
        (streak[i - 1]!.total > 0 &&
          rose(w.total, streak[i - 1]!.total, config.weeklyRise)),
    )
  )
    warnings.push({
      code: "rising_weeks",
      text: `Load has risen more than ${Math.round(config.weeklyRise * 100)}% for ${config.consecutiveRises} weeks in a row.`,
    });

  return { week, previous, average, warnings };
}
