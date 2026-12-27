import {
  addDays,
  localDateAt,
  newId,
  sessionLogId,
  type DistanceUnit,
  type RunLog,
  type RunSplit,
  type SessionLog,
  type Settings,
} from "@workout-app/shared";
import {
  formatAmount,
  toDistanceUnit,
  type WeekVolume,
} from "@workout-app/engine";
import {
  sessionTitle,
  type RunTargets,
  type SessionView,
} from "../plan/sessions";
import type { LocalDb } from "../sync/local-db";
import { saveRow } from "../sync/writes";

export type RunSession = {
  log: SessionLog | null;
  run: RunLog | null;
  /** The week's planned and logged run distance, in the run's unit. */
  week?: WeekVolume | null;
};

/** The session's log and its run, if it's been logged. */
export async function readRunSession(
  db: LocalDb,
  sessionId: string,
): Promise<RunSession> {
  const log = await db.rows("session_log").get(sessionLogId(sessionId));
  if (!log || log.deletedAt !== null) return { log: null, run: null };
  const runs = (await db.rows("run_log").toArray()).filter(
    (r) => r.deletedAt === null,
  );
  const run = runs
    .filter((r) => r.sessionLogId === log.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return {
    log,
    run: run ?? null,
    week: run ? await readRunWeek(db, sessionId, run.distanceUnit, runs) : null,
  };
}

/**
 * The planned session's week: its runs' planned distance and what was logged.
 * `through` counts only runs logged up to and including that log, so a debrief
 * describes the week as it stood when the run finished.
 */
export async function readRunWeek(
  db: LocalDb,
  sessionId: string,
  unit: DistanceUnit,
  runs: readonly RunLog[],
  through?: Pick<SessionLog, "localDate" | "startedAt">,
): Promise<WeekVolume | null> {
  const session = await db.rows("planned_session").get(sessionId);
  if (!session?.weekId) return null;
  const weekRow = await db.rows("week").get(session.weekId);
  if (!weekRow) return null;
  const end = addDays(weekRow.startDate, 7);
  const planned = (await db.rows("planned_session").toArray()).filter(
    (s) =>
      s.deletedAt === null &&
      s.weekId === session.weekId &&
      s.modality === "run",
  );
  const ids = new Set(planned.map((s) => s.id));
  const plannedDistance = (await db.rows("planned_item").toArray())
    .filter((i) => i.deletedAt === null && ids.has(i.plannedSessionId))
    .reduce((sum, i) => {
      const d = (i.targets as Partial<RunTargets>).distance;
      return sum + (d ? toDistanceUnit(d, unit) : 0);
    }, 0);
  const logs = new Set(
    (await db.rows("session_log").toArray())
      .filter(
        (l) =>
          l.deletedAt === null &&
          l.modality === "run" &&
          l.localDate >= weekRow.startDate &&
          l.localDate < end &&
          (through === undefined ||
            l.localDate < through.localDate ||
            (l.localDate === through.localDate &&
              l.startedAt <= through.startedAt)),
      )
      .map((l) => l.id),
  );
  const actual = runs
    .filter(
      (r) =>
        logs.has(r.sessionLogId) &&
        r.distanceValue !== null &&
        r.workoutType !== "cross_train",
    )
    .reduce(
      (sum, r) =>
        sum +
        toDistanceUnit({ value: r.distanceValue!, unit: r.distanceUnit }, unit),
      0,
    );
  return { planned: plannedDistance, actual, unit };
}

/** A typed number, accepting a decimal comma; null when blank or not a number. */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Whole seconds from minutes and seconds fields; null unless it's over zero. */
export function durationOf(minutes: string, seconds: string): number | null {
  const m = parseNumber(minutes) ?? 0;
  const s = parseNumber(seconds) ?? 0;
  if (m < 0 || s < 0) return null;
  const total = Math.round(m * 60 + s);
  return total > 0 ? total : null;
}

/** Seconds per distance unit, or null without a distance and a duration. */
export function paceSec(
  distance: number | null,
  durationSec: number | null,
): number | null {
  if (!distance || distance <= 0 || !durationSec || durationSec <= 0) {
    return null;
  }
  return durationSec / distance;
}

/** "45:30" or "1:05:00". */
export function formatDuration(totalSec: number): string {
  const sec = Math.round(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "8:30 /mi". */
export const formatPace = (sec: number, unit: DistanceUnit) =>
  `${formatDuration(sec)} /${unit}`;

/** "Easy run", from a run's workout type. */
export const workoutName = (workoutType: string) =>
  sessionTitle({ workoutType }, null);

/**
 * A logged run in two lines: the main facts ("Easy run · 3.1 mi · 26:21 ·
 * 8:30 /mi · RPE 4") and the extras (heart rate, elevation gain).
 */
export function runFacts(run: RunLog): { facts: string[]; extras: string[] } {
  const unit = run.distanceUnit;
  const pace = paceSec(run.distanceValue, run.durationSec);
  const facts = [
    workoutName(run.workoutType),
    run.distanceValue !== null && formatAmount(run.distanceValue, unit),
    run.durationSec !== null && formatDuration(run.durationSec),
    pace !== null && formatPace(pace, unit),
    run.rpe !== null && `RPE ${run.rpe}`,
  ].filter((f) => typeof f === "string");
  const extras = [
    run.avgHr !== null && `${run.avgHr} bpm`,
    run.elevationValue !== null &&
      `${run.elevationValue} ${run.elevationUnit ?? ""} gain`.replace(
        "  ",
        " ",
      ),
  ].filter((f) => typeof f === "string");
  return { facts, extras };
}

export const elevationUnitFor = (unit: DistanceUnit) =>
  unit === "mi" ? "ft" : "m";

export type RunEntry = {
  workoutType: string;
  distance: number | null;
  durationSec: number;
  avgHr: number | null;
  elevation: number | null;
  rpe: number;
  splits: RunSplit[];
  notes: string | null;
  /** False when the planned workout was cut short. */
  completed?: boolean;
};

/**
 * Logs a finished run: the session's log, ended now and started a duration
 * earlier, and its run. Both go through the outbox, so it works offline.
 */
export async function logRun(
  db: LocalDb,
  view: SessionView,
  entry: RunEntry,
  settings: Pick<Settings, "distanceUnit" | "timezone">,
  now = Date.now(),
): Promise<void> {
  const id = sessionLogId(view.session.id);
  const existing = await db.rows("session_log").get(id);
  const live = existing && existing.deletedAt === null ? existing : null;
  await saveRow(
    db,
    "session_log",
    {
      id,
      createdAt: live?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
      plannedSessionId: view.session.id,
      modality: "run",
      startedAt: live?.startedAt ?? now - entry.durationSec * 1000,
      endedAt: now,
      localDate: live?.localDate ?? localDateAt(settings.timezone, now),
      timezone: live?.timezone ?? settings.timezone,
      rpe: entry.rpe,
      notes: entry.notes?.trim() || null,
      checked: live?.checked ?? [],
    },
    now,
  );
  await saveRow(
    db,
    "run_log",
    {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      sessionLogId: id,
      workoutType: entry.workoutType,
      completed: entry.completed ?? true,
      distanceValue: entry.distance,
      distanceUnit: settings.distanceUnit,
      durationSec: entry.durationSec,
      avgHr: entry.avgHr,
      elevationValue: entry.elevation,
      elevationUnit:
        entry.elevation === null
          ? null
          : elevationUnitFor(settings.distanceUnit),
      rpe: entry.rpe,
      splits: entry.splits,
    },
    now,
  );
}
