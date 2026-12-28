import {
  ENGINE_CONFIG,
  groupLogs,
  toDistanceUnit,
  vdotSeries,
  type Vdot,
} from "@workout-app/engine";
import {
  localDateAt,
  weekStartOf,
  type DistanceUnit,
  type RunLog,
} from "@workout-app/shared";
import { latestRun } from "../history/history";
import { workoutName } from "../players/run-log";
import { readSettings } from "../settings/settings";
import type { LocalDb } from "../sync/local-db";
import { recentWeeks } from "./weeks";

/** How many weeks of running volume are shown, the current one included. */
export const RUN_WEEKS = 12;

export type PaceSeries = {
  /** The run's workout type. */
  type: string;
  /** Its display name, e.g. "Easy run". */
  name: string;
  /** How many runs fed the series — breaks the default pick's ties. */
  runs: number;
  /** Seconds per unit per day, oldest first. */
  points: { date: string; value: number }[];
};

export type RunningProgress = {
  unit: DistanceUnit;
  /** Mondays, oldest first; `volume` lines up. */
  weeks: string[];
  /** Weekly distance in `unit`, cross-training excluded. */
  volume: number[];
  /** Pace series per run type that has at least one paced run. */
  paces: PaceSeries[];
  /** VDOT chart points, one per date, oldest first. */
  vdot: { date: string; value: number }[];
  /** The current VDOT, for the headline. */
  current: Vdot | null;
  /** Whether any run is logged at all; without it there is one empty card. */
  hasRuns: boolean;
};

const live = <T extends { deletedAt: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

/**
 * A chartable pace needs both a distance and a duration; cross-training never
 * counts as running distance or pace (same as the log grid).
 */
const paced = (run: RunLog) =>
  run.workoutType !== "cross_train" &&
  run.distanceValue !== null &&
  run.distanceValue > 0 &&
  run.durationSec !== null &&
  run.durationSec > 0;

/** Running progress from the device's copy, unsynced sessions included (§6.6). */
export async function readRunningProgress(
  db: LocalDb,
  today: string,
): Promise<RunningProgress> {
  const tables = (
    ["session_log", "run_log", "planned_item", "settings"] as const
  ).map((name) => db.rows(name));
  const [sessions, runs, items, settings] = await db.transaction(
    "r",
    tables,
    () =>
      Promise.all([
        db.rows("session_log").toArray(),
        db.rows("run_log").toArray(),
        db.rows("planned_item").toArray(),
        readSettings(),
      ]),
  );
  const unit = settings.distanceUnit;
  const liveRuns = live(runs);
  const dated = sessions.filter(
    (s) => s.modality === "run" && s.deletedAt === null && s.localDate <= today,
  );
  const mine = dated.flatMap((s) => {
    const run = latestRun(liveRuns, s.id);
    return run === null ? [] : [{ date: s.localDate, run }];
  });

  const distance = (run: RunLog) =>
    run.distanceValue === null || run.workoutType === "cross_train"
      ? 0
      : toDistanceUnit(
          { value: run.distanceValue, unit: run.distanceUnit },
          unit,
        );

  const perDay = new Map<string, number>();
  for (const { date, run } of mine) {
    const d = distance(run);
    if (d <= 0) continue;
    perDay.set(date, (perDay.get(date) ?? 0) + d);
  }
  const firstCounted = [...perDay.keys()].sort()[0] ?? null;
  const weeks = recentWeeks(today, firstCounted, RUN_WEEKS);
  const volume = weeks.map((week) =>
    [...perDay.entries()]
      .filter(([date]) => weekStartOf(date) === week)
      .reduce((sum, [, d]) => sum + d, 0),
  );

  const byType = new Map<
    string,
    { runs: number; days: Map<string, { distance: number; sec: number }> }
  >();
  for (const { date, run } of mine) {
    if (!paced(run)) continue;
    const entry = byType.get(run.workoutType) ?? {
      runs: 0,
      days: new Map<string, { distance: number; sec: number }>(),
    };
    entry.runs++;
    const day = entry.days.get(date) ?? { distance: 0, sec: 0 };
    day.distance += distance(run);
    day.sec += run.durationSec!;
    entry.days.set(date, day);
    byType.set(run.workoutType, entry);
  }
  const paces = [...byType.entries()]
    .map(([type, { runs: count, days }]): PaceSeries => {
      const points = [...days.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, { distance: d, sec }]) => ({
          date,
          value: sec / d,
        }));
      return { type, name: workoutName(type), runs: count, points };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const logs = groupLogs({
    sessions: dated,
    sets: [],
    runs: mine.map(({ run }) => run),
    ascents: [],
    items,
  }).run;
  const series = vdotSeries(
    settings.onboarding?.run ?? null,
    logs,
    ENGINE_CONFIG.run,
  );
  const entryDate = (on: string | null) =>
    on ??
    (settings.onboarding
      ? localDateAt(settings.timezone, settings.onboarding.completedAt)
      : null);
  let entries = series.flatMap(({ vdot, on }) => {
    const date = entryDate(on);
    return date === null ? [] : [{ date, value: vdot.value }];
  });
  // A setup run dated after the first logged point was superseded; without
  // this the chart would end on it instead of the current VDOT.
  if (entries.length > 1 && entries[0]!.date > entries[1]!.date) {
    entries = entries.slice(1);
  }
  const lastOnDate = new Map<string, number>();
  for (const { date, value } of entries) lastOnDate.set(date, value);
  const vdot = [...lastOnDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));

  return {
    unit,
    weeks,
    volume,
    paces,
    vdot,
    current: series.at(-1)?.vdot ?? null,
    hasRuns: mine.length > 0,
  };
}
