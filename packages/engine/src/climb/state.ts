import {
  addDays,
  daysBetween,
  weekStartOf,
  type Ascent,
  type ClimbDiscipline,
  type Onboarding,
  type SessionLog,
} from "@workout-app/shared";
import type { ClimbWorkoutType, EngineConfig } from "../config.js";
import { gradeAt, gradeIndex } from "../grades.js";

/** Stored with every `fitness_state` row and plan the climbing engine writes. */
export const CLIMB_ENGINE_VERSION = "climb-7";

type ClimbConfig = EngineConfig["climb"];

export type ClimbAscent = Pick<Ascent, "grade" | "style" | "attempts"> &
  Partial<Pick<Ascent, "projectId">>;

export type ClimbSessionLog = {
  session: Pick<SessionLog, "localDate"> & Partial<Pick<SessionLog, "rpe">>;
  /** The planned session's type, when the log came from one. */
  workoutType?: ClimbWorkoutType;
  deload?: true;
  held?: true;
  planned?: {
    layout: { grade: string; problems: number }[];
    rounds: number | null;
  };
  ascents: readonly ClimbAscent[];
};

/** One session's climbs on one scale, as grade indexes. */
export type ScaleEntry = {
  /** Null only for setup grades with no onboarding date. */
  date: string | null;
  setup: boolean;
  workoutType?: ClimbWorkoutType;
  deload?: true;
  held?: true;
  rpe: number | null;
  planned?: {
    layout: { index: number; problems: number }[];
    rounds: number | null;
  };
  /** Grade index of every send, hardest first. */
  sends: number[];
  /** Every climb logged, sends included. */
  climbs: { index: number; attempts: number; sent: boolean }[];
};

/** A project's progress across sessions, from the ascents logged on it. */
export type ProjectProgress = {
  grade: string;
  sessions: number;
  attempts: number;
  firstDate: string;
  lastDate: string;
  /** The first day it was sent. */
  sentOn: string | null;
};

export type ClimbEngineState = {
  /** The setup scale, for session types that haven't logged one yet. */
  discipline: ClimbDiscipline;
  /** Oldest first; setup grades are an entry on the onboarding date. */
  entries: Record<ClimbDiscipline, ScaleEntry[]>;
  /** Each session type's scale, from its latest session with graded climbs (#119). */
  sessionScales: Partial<Record<ClimbWorkoutType, ClimbDiscipline>>;
  projects: Record<string, ProjectProgress>;
};

export type GradeLevel = {
  grade: string;
  index: number;
  /** When it was set: the session, or the onboarding date for setup grades. */
  date: string | null;
  source: "logs" | "setup";
  /** True when nothing in the window qualified, so the last value stands. */
  held: boolean;
};

export type ClimbLevel = {
  discipline: ClimbDiscipline;
  limit: GradeLevel | null;
  volume: GradeLevel | null;
  /** Sends per grade in the pyramid window, hardest first. */
  pyramid: { grade: string; sends: number }[];
  /** Hard attempts so far in the date's week (Monday to Sunday). */
  weeklyHardAttempts: number;
};

const DISCIPLINES = ["boulder", "route"] as const;

/** Setup grades count as sends on the onboarding date (§5.0 cold start). */
export function initClimbState(
  onboarding: Onboarding | null,
  onboardingDate: string | null = null,
): ClimbEngineState {
  const climb = onboarding?.climb;
  const discipline = climb?.discipline ?? "boulder";
  const entries: ClimbEngineState["entries"] = { boulder: [], route: [] };
  if (climb) {
    const limit = gradeIndex(discipline, climb.limitGrade);
    const entered = gradeIndex(discipline, climb.volumeGrade);
    // A volume grade above limit would raise the limit; cap it there.
    const volume =
      entered !== null && limit !== null ? Math.min(entered, limit) : entered;
    const sends = [
      ...(limit === null ? [] : [limit]),
      ...(volume === null ? [] : [volume, volume, volume]),
    ].sort((a, b) => b - a);
    if (sends.length > 0) {
      entries[discipline] = [
        { date: onboardingDate, setup: true, rpe: null, sends, climbs: [] },
      ];
    }
  }
  return { discipline, entries, sessionScales: {}, projects: {} };
}

function plannedLayoutAt(
  discipline: ClimbDiscipline,
  planned: ClimbSessionLog["planned"],
): ScaleEntry["planned"] {
  if (!planned || planned.layout.length === 0) return undefined;
  const layout: { index: number; problems: number }[] = [];
  for (const item of planned.layout) {
    const index = gradeIndex(discipline, item.grade);
    if (index === null) return undefined;
    layout.push({ index, problems: item.problems });
  }
  return { layout, rounds: planned.rounds };
}

/** Fold one logged session into the state. */
export function updateClimbState(
  state: ClimbEngineState,
  log: ClimbSessionLog,
): ClimbEngineState {
  const date = log.session.localDate;
  const entries = { ...state.entries };
  const counts = { boulder: 0, route: 0 };
  for (const discipline of DISCIPLINES) {
    const planned = plannedLayoutAt(discipline, log.planned);
    const entry: ScaleEntry = {
      date,
      setup: false,
      ...(log.workoutType ? { workoutType: log.workoutType } : {}),
      ...(log.deload ? { deload: true as const } : {}),
      ...(log.held ? { held: true as const } : {}),
      rpe: log.session.rpe ?? null,
      ...(planned ? { planned } : {}),
      sends: [],
      climbs: [],
    };
    for (const ascent of log.ascents) {
      const index = gradeIndex(discipline, ascent.grade);
      if (index === null) continue;
      counts[discipline]++;
      const sent = ascent.style !== "attempt";
      entry.climbs.push({ index, attempts: ascent.attempts, sent });
      if (sent) entry.sends.push(index);
    }
    if (entry.climbs.length === 0) continue;
    entry.sends.sort((a, b) => b - a);
    const list = [...entries[discipline], entry];
    list.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
    entries[discipline] = list;
  }
  // The session type keeps the scale most of its latest climbs were on.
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
  return {
    ...state,
    entries,
    sessionScales,
    projects: updateProjects(state.projects, log),
  };
}

function updateProjects(
  projects: ClimbEngineState["projects"],
  log: ClimbSessionLog,
): ClimbEngineState["projects"] {
  const date = log.session.localDate;
  const next = { ...projects };
  const seen = new Set<string>();
  for (const ascent of log.ascents) {
    if (!ascent.projectId) continue;
    const prev = next[ascent.projectId];
    const sent = ascent.style !== "attempt";
    const firstVisit = !seen.has(ascent.projectId);
    seen.add(ascent.projectId);
    next[ascent.projectId] = {
      grade: prev && prev.lastDate > date ? prev.grade : ascent.grade,
      sessions: (prev?.sessions ?? 0) + (firstVisit ? 1 : 0),
      attempts: (prev?.attempts ?? 0) + ascent.attempts,
      firstDate: prev && prev.firstDate < date ? prev.firstDate : date,
      lastDate: prev && prev.lastDate > date ? prev.lastDate : date,
      sentOn:
        sent && (prev?.sentOn == null || date < prev.sentOn)
          ? date
          : (prev?.sentOn ?? null),
    };
  }
  return next;
}

const inWindow = (entry: ScaleEntry, date: string, days: number) =>
  entry.date !== null &&
  entry.date <= date &&
  daysBetween(entry.date, date) < days;

const level = (
  discipline: ClimbDiscipline,
  index: number,
  entry: ScaleEntry,
  held: boolean,
): GradeLevel => ({
  grade: gradeAt(discipline, index),
  index,
  date: entry.date,
  source: entry.setup ? "setup" : "logs",
  held,
});

/**
 * The best value of `score` over entries in the window ending on `date`.
 * With none, the value on the last day the latest scoring entry was still in
 * the window stands, so a break never moves a grade on its own; undated setup
 * grades come last.
 */
function windowBest(
  discipline: ClimbDiscipline,
  entries: readonly ScaleEntry[],
  date: string,
  days: number,
  score: (entry: ScaleEntry) => number | null,
): GradeLevel | null {
  let best: { index: number; entry: ScaleEntry } | null = null;
  for (const entry of entries) {
    if (!inWindow(entry, date, days)) continue;
    const index = score(entry);
    if (index === null) continue;
    // Ties go to the latest session.
    if (best === null || index >= best.index) best = { index, entry };
  }
  if (best) return level(discipline, best.index, best.entry, false);
  const before = entries.filter(
    (e) => e.date !== null && e.date <= date && score(e) !== null,
  );
  const last = before.at(-1);
  if (last?.date) {
    const lastIn = addDays(last.date, days - 1);
    const held = windowBest(discipline, entries, lastIn, days, score);
    return held && { ...held, held: true };
  }
  const undated = entries.find((e) => e.date === null);
  const index = undated ? score(undated) : null;
  return undated && index !== null
    ? level(discipline, index, undated, false)
    : null;
}

/** Limit grade on `date`: the hardest send in the last `limitDays`. */
export function limitGradeAt(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  date: string,
  config: ClimbConfig,
): GradeLevel | null {
  return windowBest(
    discipline,
    state.entries[discipline],
    date,
    config.level.limitDays,
    (entry) => entry.sends[0] ?? null,
  );
}

/**
 * Volume grade on `date`: the highest grade with `volumeSends` sends at it or
 * harder in one session in the last `volumeDays`, never above limit.
 */
export function volumeGradeAt(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  date: string,
  config: ClimbConfig,
): GradeLevel | null {
  const { volumeSends, volumeDays } = config.level;
  const volume = windowBest(
    discipline,
    state.entries[discipline],
    date,
    volumeDays,
    (entry) => entry.sends[volumeSends - 1] ?? null,
  );
  const limit = limitGradeAt(state, discipline, date, config);
  return volume && limit && volume.index > limit.index
    ? { ...volume, index: limit.index, grade: limit.grade }
    : volume;
}

/** Hard attempts in one session: attempts at limit − `hardBelowLimit` or harder, against the limit the day before. */
export function hardAttempts(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  entry: Pick<ScaleEntry, "date" | "climbs">,
  config: ClimbConfig,
): number {
  if (entry.date === null) return 0;
  const limit = limitGradeAt(
    state,
    discipline,
    addDays(entry.date, -1),
    config,
  );
  if (!limit) return 0;
  const floor = limit.index - config.level.hardBelowLimit;
  return entry.climbs
    .filter((climb) => climb.index >= floor)
    .reduce((sum, climb) => sum + climb.attempts, 0);
}

/** The scale's level on `date` (§5.3 State). */
export function climbLevel(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  date: string,
  config: ClimbConfig,
): ClimbLevel {
  const entries = state.entries[discipline];
  const counts = new Map<number, number>();
  for (const entry of entries) {
    if (entry.setup || !inWindow(entry, date, config.level.pyramidDays)) {
      continue;
    }
    for (const index of entry.sends) {
      counts.set(index, (counts.get(index) ?? 0) + 1);
    }
  }
  const weekStart = weekStartOf(date);
  const weeklyHardAttempts = entries
    .filter(
      (e) =>
        !e.setup && e.date !== null && e.date >= weekStart && e.date <= date,
    )
    .reduce((sum, e) => sum + hardAttempts(state, discipline, e, config), 0);
  return {
    discipline,
    limit: limitGradeAt(state, discipline, date, config),
    volume: volumeGradeAt(state, discipline, date, config),
    pyramid: [...counts.entries()]
      .sort(([a], [b]) => b - a)
      .map(([index, sends]) => ({ grade: gradeAt(discipline, index), sends })),
    weeklyHardAttempts,
  };
}

export type ClimbGradeMetric =
  | "limit_grade_boulder"
  | "limit_grade_route"
  | "volume_grade_boulder"
  | "volume_grade_route";

export type ClimbGradePoint = {
  metric: ClimbGradeMetric;
  date: string;
  /** The grade's index on its scale (`gradeAt` turns it back into a grade). */
  value: number;
};

/**
 * Limit and volume grades per scale after each day climbed on that scale,
 * oldest first, plus the setup grades on the onboarding date when it's known.
 */
export function climbGradeSeries(
  onboarding: Onboarding | null,
  onboardingDate: string | null,
  logs: readonly ClimbSessionLog[],
  config: ClimbConfig,
): ClimbGradePoint[] {
  let state = initClimbState(onboarding, onboardingDate);
  const ordered = [...logs].sort((a, b) =>
    a.session.localDate.localeCompare(b.session.localDate),
  );
  for (const log of ordered) state = updateClimbState(state, log);
  const points = new Map<string, ClimbGradePoint>();
  for (const discipline of DISCIPLINES) {
    for (const entry of state.entries[discipline]) {
      const date = entry.date;
      if (date === null) continue;
      const limit = limitGradeAt(state, discipline, date, config);
      const volume = volumeGradeAt(state, discipline, date, config);
      for (const [metric, grade] of [
        [`limit_grade_${discipline}`, limit],
        [`volume_grade_${discipline}`, volume],
      ] as const) {
        if (grade) {
          points.set(`${metric}:${date}`, { metric, date, value: grade.index });
        }
      }
    }
  }
  return [...points.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.metric.localeCompare(b.metric),
  );
}

/** The scale a session type uses: its last logged scale, else setup's. */
export const sessionScale = (
  state: ClimbEngineState,
  workoutType: ClimbWorkoutType,
): ClimbDiscipline => state.sessionScales[workoutType] ?? state.discipline;
