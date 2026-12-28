import {
  liftCombinations,
  type Ascent,
  type ClimbDiscipline,
  type RunLog,
  type SessionLog,
  type SetLog,
} from "@workout-app/shared";
import { modalityStyles } from "../modality";
import { sessionTitle } from "../plan/sessions";
import {
  disciplineOf,
  hardestSend,
  isSend,
  plural,
} from "../players/climb-log";
import { isBodyweight, isTimedHold } from "../players/lift-log";
import { runFacts } from "../players/run-log";
import type { LocalDb } from "../sync/local-db";

/** One logged session, as the Log list shows it. */
export type HistoryEntry = {
  log: SessionLog;
  title: string;
  /** One line about what was done, e.g. "4 exercises · 12 sets · 52 min". */
  summary: string;
};

/** An exercise of a logged lift session, in the order it was done. */
export type LoggedExercise = {
  exerciseId: string;
  name: string;
  /** Whether weight logged on it is added to bodyweight. */
  bodyweight: boolean;
  /** Whether a set's count is seconds held, not reps. */
  timed: boolean;
  sets: SetLog[];
  warmups: SetLog[];
};

/** A logged session with everything logged in it. */
export type HistoryDetail = HistoryEntry & {
  exercises: LoggedExercise[];
  run: RunLog | null;
  /** Oldest first. */
  ascents: Ascent[];
  /** Names of the ascents' projects, by id. */
  projectNames: Map<string, string>;
};

const live = <T extends { deletedAt: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

/** Whole minutes from start to end, or null while it's still going. */
export function minutesOf(log: SessionLog): number | null {
  if (log.endedAt === null) return null;
  return Math.max(1, Math.round((log.endedAt - log.startedAt) / 60_000));
}

type Logged = {
  sets: SetLog[];
  runs: RunLog[];
  ascents: Ascent[];
};

async function readLogged(
  db: LocalDb,
  logIds: Set<string>,
  sets: SetLog[],
): Promise<Logged> {
  const mine = <T extends { sessionLogId: string; deletedAt: number | null }>(
    rows: T[],
  ) => live(rows).filter((r) => logIds.has(r.sessionLogId));
  return {
    sets: mine(sets),
    runs: mine(await db.rows("run_log").toArray()),
    ascents: mine(await db.rows("ascent").toArray()),
  };
}

/** The latest run logged for a session; re-logging a run adds a newer row. */
export const latestRun = (runs: RunLog[], logId: string) =>
  runs
    .filter((r) => r.sessionLogId === logId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;

/** Sends and hardest send per grade scale, e.g. "5 sends · hardest V4". */
function climbFacts(ascents: Ascent[]): string[] {
  const disciplines = new Set(
    ascents.flatMap((a) => {
      const d = disciplineOf(a.grade);
      return d ? [d] : [];
    }),
  );
  const hardest = [...disciplines].sort().flatMap((d: ClimbDiscipline) => {
    const send = hardestSend(ascents, d);
    return send ? [send] : [];
  });
  const sends = ascents.filter((a) => isSend(a.style)).length;
  return [
    plural(sends, "send"),
    ...(hardest.length > 0 ? [`hardest ${hardest.join(", ")}`] : []),
  ];
}

function summarize(log: SessionLog, logged: Logged): string {
  const minutes = minutesOf(log);
  const time = minutes === null ? [] : [`${minutes} min`];
  switch (log.modality) {
    case "run": {
      const run = latestRun(logged.runs, log.id);
      if (!run) return "No run logged";
      // The workout type is already the title.
      return runFacts(run).facts.slice(1).join(" · ");
    }
    case "climb": {
      const ascents = logged.ascents.filter((a) => a.sessionLogId === log.id);
      return [...climbFacts(ascents), ...time].join(" · ");
    }
    default: {
      const sets = logged.sets.filter(
        (s) => s.sessionLogId === log.id && !s.isWarmup,
      );
      if (sets.length === 0) return ["No sets logged", ...time].join(" · ");
      const exercises = new Set(sets.map((s) => s.exerciseId)).size;
      return [
        plural(exercises, "exercise"),
        plural(sets.length, "set"),
        ...time,
      ].join(" · ");
    }
  }
}

/** "Push A" from the planned session, else from the run's type or the modality. */
async function historyContext(
  db: LocalDb,
  logs: SessionLog[],
  runs: RunLog[],
  sets: SetLog[],
) {
  const [planned, overrides, allLogs] = await Promise.all([
    db.rows("planned_session").toArray(),
    db.rows("plan_override").toArray(),
    db.rows("session_log").toArray(),
  ]);
  const combinations = liftCombinations(overrides, planned, allLogs, sets);
  const planIds = new Set(
    logs.flatMap((l) => {
      if (!l.plannedSessionId) return [];
      return [
        l.plannedSessionId,
        ...(combinations.get(l.plannedSessionId) ?? []),
      ];
    }),
  );
  const sessions = new Map(
    planned.filter((s) => planIds.has(s.id)).map((s) => [s.id, s]),
  );
  const templates = await db
    .rows("template")
    .bulkGet(
      [...sessions.values()].flatMap((s) =>
        s.templateId ? [s.templateId] : [],
      ),
    );
  const templateNames = new Map(
    templates.flatMap((t) =>
      t && t.deletedAt === null ? [[t.id, t.name]] : [],
    ),
  );
  const names = new Map(
    logs.map((log) => {
      const session = log.plannedSessionId
        ? sessions.get(log.plannedSessionId)
        : undefined;
      const run = latestRun(runs, log.id);
      // A run logged as a different workout than planned is titled by what was run.
      const title =
        run && run.workoutType !== session?.workoutType
          ? sessionTitle(run, null)
          : session
            ? sessionTitle(
                session,
                (session.templateId && templateNames.get(session.templateId)) ||
                  null,
              )
            : `${modalityStyles[log.modality].label} session`;
      const otherIds = log.plannedSessionId
        ? (combinations.get(log.plannedSessionId) ?? [])
        : [];
      const others = otherIds.flatMap((id) => {
        const other = sessions.get(id);
        return other ? [other] : [];
      });
      return [
        log.id,
        [
          title,
          ...others.map((other) =>
            sessionTitle(
              other,
              (other.templateId && templateNames.get(other.templateId)) || null,
            ),
          ),
        ].join(" + "),
      ];
    }),
  );
  return {
    names,
    absorbed: new Set([...combinations.values()].flat()),
  };
}

/** Every logged session, newest first, including ones not finished yet. */
export async function readHistory(db: LocalDb): Promise<HistoryEntry[]> {
  const logs = live(await db.rows("session_log").toArray()).sort(
    (a, b) =>
      b.localDate.localeCompare(a.localDate) || b.startedAt - a.startedAt,
  );
  const sets = await db.rows("set_log").toArray();
  const logged = await readLogged(db, new Set(logs.map((l) => l.id)), sets);
  const { names, absorbed } = await historyContext(db, logs, logged.runs, sets);
  const withSets = new Set(logged.sets.map((s) => s.sessionLogId));
  return logs
    .filter(
      (log) =>
        log.endedAt !== null ||
        !log.plannedSessionId ||
        !absorbed.has(log.plannedSessionId) ||
        withSets.has(log.id),
    )
    .map((log) => ({
      log,
      title: names.get(log.id)!,
      summary: summarize(log, logged),
    }));
}

/** A logged session with its sets, run or climbs, or null if there's no such log. */
export async function readHistoryDetail(
  db: LocalDb,
  logId: string,
): Promise<HistoryDetail | null> {
  const log = await db.rows("session_log").get(logId);
  if (!log || log.deletedAt !== null) return null;
  const allSets = await db.rows("set_log").toArray();
  const logged = await readLogged(db, new Set([log.id]), allSets);
  const { names } = await historyContext(db, [log], logged.runs, allSets);

  const order = (s: SetLog) => s.completedAt ?? s.createdAt;
  const sets = [...logged.sets].sort((a, b) => order(a) - order(b));
  const exerciseIds = [...new Set(sets.map((s) => s.exerciseId))];
  const exercises = await db.rows("exercise").bulkGet(exerciseIds);
  const byIndex = (a: SetLog, b: SetLog) => a.index - b.index;

  const ascents = [...logged.ascents].sort((a, b) => a.createdAt - b.createdAt);
  const projects = await db
    .rows("project")
    .bulkGet([
      ...new Set(ascents.flatMap((a) => (a.projectId ? [a.projectId] : []))),
    ]);

  return {
    log,
    title: names.get(log.id)!,
    summary: summarize(log, logged),
    exercises: exerciseIds.map((exerciseId, i) => {
      const mine = sets.filter((s) => s.exerciseId === exerciseId);
      return {
        exerciseId,
        name: exercises[i]?.name ?? "Unknown exercise",
        bodyweight: isBodyweight(exercises[i] ?? null),
        timed: isTimedHold(exercises[i] ?? null),
        sets: mine.filter((s) => !s.isWarmup).sort(byIndex),
        warmups: mine.filter((s) => s.isWarmup).sort(byIndex),
      };
    }),
    run: latestRun(logged.runs, log.id),
    ascents,
    projectNames: new Map(projects.flatMap((p) => (p ? [[p.id, p.name]] : []))),
  };
}

/** The sessions an exercise was done in, newest first, with its own sets. */
export type ExerciseSession = {
  log: SessionLog;
  title: string;
  sets: SetLog[];
  warmups: SetLog[];
};

/**
 * Every session holding a live set of `exerciseId`, from the device's copy,
 * unfinished sessions included. Sets carry the exercise actually done, so a
 * swapped-in exercise shows up under itself, not the planned one.
 */
export async function readExerciseHistory(
  db: LocalDb,
  exerciseId: string,
): Promise<ExerciseSession[]> {
  const allSets = await db.rows("set_log").toArray();
  const mine = live(allSets).filter((s) => s.exerciseId === exerciseId);
  if (mine.length === 0) return [];
  const logIds = new Set(mine.map((s) => s.sessionLogId));
  const logs = live(await db.rows("session_log").toArray())
    .filter((l) => logIds.has(l.id))
    .sort(
      (a, b) =>
        b.localDate.localeCompare(a.localDate) || b.startedAt - a.startedAt,
    );
  const { names } = await historyContext(db, logs, [], allSets);
  const byIndex = (a: SetLog, b: SetLog) => a.index - b.index;
  return logs.map((log) => {
    const own = mine.filter((s) => s.sessionLogId === log.id);
    return {
      log,
      title: names.get(log.id)!,
      sets: own.filter((s) => !s.isWarmup).sort(byIndex),
      warmups: own.filter((s) => s.isWarmup).sort(byIndex),
    };
  });
}

/** "45 min · RPE 7", or "Not finished" for a session still open. */
export function sessionFacts(log: SessionLog): string {
  const minutes = minutesOf(log);
  return [
    minutes === null ? "Not finished" : `${minutes} min`,
    log.rpe !== null && `RPE ${log.rpe}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
