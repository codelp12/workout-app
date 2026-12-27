import {
  ENGINE_CONFIG,
  climbDebrief,
  groupLogs,
  liftDebrief,
  runDebrief,
  weekStanding,
  type Reason,
  type RunTargets,
  type SlotScheme,
  type StandingSession,
} from "@workout-app/engine";
import {
  addDays,
  MAIN_LIFTS,
  sessionLogId,
  weekId,
  weekStartOf,
  type SessionLog,
} from "@workout-app/shared";
import { readRunWeek } from "../players/run-log";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import { placedSessions } from "./sessions";

const live = <T extends { deletedAt: number | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.deletedAt === null);

const byDay = (a: SessionLog, b: SessionLog) =>
  a.localDate.localeCompare(b.localDate) || a.startedAt - b.startedAt;

/**
 * The debrief lines for a finished log (SPEC §5.5): the modality's lines, then
 * where the week stands against the plan. Empty for a missing, deleted or
 * unfinished log, and for logs of kinds a debrief doesn't cover.
 */
export async function readDebrief(logId: string): Promise<Reason[]> {
  const tables = (
    [
      "session_log",
      "set_log",
      "run_log",
      "ascent",
      "project",
      "planned_session",
      "planned_item",
      "plan_override",
      "template",
      "exercise",
      "week",
      "readiness_checkin",
      "settings",
    ] as const
  ).map((name) => localDb.rows(name));
  return localDb.transaction("r", tables, async () => {
    const log = await localDb.rows("session_log").get(logId);
    if (!log || log.deletedAt !== null || log.endedAt === null) return [];

    const [
      settings,
      logs,
      sets,
      runs,
      ascents,
      projects,
      sessions,
      items,
      exercises,
      templates,
      weeks,
      checkins,
    ] = await Promise.all([
      readSettings(),
      localDb.rows("session_log").toArray(),
      localDb.rows("set_log").toArray(),
      localDb.rows("run_log").toArray(),
      localDb.rows("ascent").toArray(),
      localDb.rows("project").toArray(),
      localDb.rows("planned_session").toArray(),
      localDb.rows("planned_item").toArray(),
      localDb.rows("exercise").toArray(),
      localDb.rows("template").toArray(),
      localDb.rows("week").toArray(),
      localDb.rows("readiness_checkin").toArray(),
    ]);
    // Unfinished sessions still count as history: their sets were done.
    const liveLogs = live(logs);
    const liveSets = live(sets);
    const liveRuns = live(runs);
    const liveAscents = live(ascents);
    const liveItems = live(items);
    const liveSessions = live(sessions);
    const sessionsById = new Map(liveSessions.map((s) => [s.id, s]));
    const earlier = (other: SessionLog) =>
      other.id !== log.id &&
      (other.localDate < log.localDate ||
        (other.localDate === log.localDate && other.startedAt < log.startedAt));

    let lines: Reason[] = [];
    if (log.modality === "lift") {
      const current = groupLogs({
        sessions: [log],
        sets: liveSets,
        runs: [],
        ascents: [],
        items: liveItems,
      }).lift[0];
      if (current) {
        const history = groupLogs({
          sessions: liveLogs
            .filter((l) => l.modality === "lift" && earlier(l))
            .sort(byDay),
          sets: liveSets,
          runs: [],
          ascents: [],
          items: liveItems,
        }).lift;
        const planned = log.plannedSessionId
          ? sessionsById.get(log.plannedSessionId)
          : null;
        const template = planned?.templateId
          ? live(templates).find((t) => t.id === planned.templateId)
          : null;
        const slots: Record<string, SlotScheme> = {};
        for (const item of liveItems
          .filter(
            (i) =>
              i.plannedSessionId === planned?.id &&
              i.kind === "exercise" &&
              i.exerciseId !== null,
          )
          .sort((a, b) => a.position - b.position)) {
          const slot = template?.slots[item.position];
          if (slot && item.exerciseId && !(item.exerciseId in slots)) {
            slots[item.exerciseId] = {
              sets: slot.sets,
              repMin: slot.repMin,
              repMax: slot.repMax,
              targetRir: slot.targetRir,
            };
          }
        }
        const weekTypes = new Map(
          live(weeks).map((week) => [week.id, week.type]),
        );
        lines = liftDebrief({
          log: current,
          history,
          onboarding: settings.onboarding,
          exercises: live(exercises),
          slots,
          mainLiftIds: MAIN_LIFTS.map((lift) => lift.exerciseId),
          weekTypeOf: (date) =>
            weekTypes.get(weekId(weekStartOf(date))) ?? null,
          pain:
            live(checkins).find((checkin) => checkin.date === log.localDate)
              ?.painFlags ?? [],
          equipment: settings.equipment,
          weightUnit: settings.weightUnit,
          distanceUnit: settings.distanceUnit,
          dietPhase: settings.dietPhase,
          config: ENGINE_CONFIG,
        });
      }
    } else if (log.modality === "run") {
      const run = liveRuns
        .filter((r) => r.sessionLogId === log.id)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (run) {
        const planned = log.plannedSessionId
          ? sessionsById.get(log.plannedSessionId)
          : null;
        const targets = planned
          ? ((liveItems
              .filter((i) => i.plannedSessionId === planned.id)
              .sort((a, b) => a.position - b.position)[0]?.targets ??
              null) as Partial<RunTargets> | null)
          : null;
        lines = runDebrief({
          planned: targets,
          run: {
            workoutType: run.workoutType,
            distance: run.distanceValue,
            unit: run.distanceUnit,
            durationSec: run.durationSec,
            splits: run.splits,
            rpe: run.rpe ?? log.rpe,
            completed: run.completed,
          },
          week: planned
            ? await readRunWeek(
                localDb,
                planned.id,
                run.distanceUnit,
                liveRuns,
                log,
              )
            : null,
          config: ENGINE_CONFIG.run,
        });
      }
    } else if (log.modality === "climb") {
      const mine = liveAscents.filter((a) => a.sessionLogId === log.id);
      lines = climbDebrief({
        ascents: mine,
        history: liveLogs
          .filter((l) => l.modality === "climb" && earlier(l))
          .sort(byDay)
          .map((l) => liveAscents.filter((a) => a.sessionLogId === l.id)),
        projects: live(projects).map((p) => ({
          id: p.id,
          name: p.name,
          grade: p.grade,
        })),
      });
    }

    const standing = weekStanding(
      await weekEntries(log, liveLogs),
      log.localDate,
    );
    return standing === null ? lines : [...lines, standing];
  });
}

/**
 * One entry per live planned session sitting in the log's week (moved sessions
 * excluded by {@link placedSessions}, skipped ones here), dated where it sits
 * and marked done by the finished log covering it — the primary's for a
 * combined lift. A `done` status without a log counts as done on its own date.
 */
async function weekEntries(
  log: SessionLog,
  liveLogs: readonly SessionLog[],
): Promise<StandingSession[]> {
  const weekStart = weekStartOf(log.localDate);
  const logsById = new Map(liveLogs.map((l) => [l.id, l]));
  return (await placedSessions())
    .filter(
      (p) =>
        p.session.status !== "skipped" &&
        p.session.date >= weekStart &&
        p.session.date <= addDays(weekStart, 6),
    )
    .map((p) => {
      const primaryId = p.combinedInto ?? p.session.id;
      const covering = logsById.get(sessionLogId(primaryId));
      return {
        date: p.session.date,
        doneOn:
          covering?.endedAt != null
            ? covering.localDate
            : p.session.status === "done"
              ? p.session.date
              : null,
      };
    });
}
