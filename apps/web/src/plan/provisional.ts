import {
  acceptedDailyReadiness,
  groupLogs,
  planWeek,
  type PlanExercise,
} from "@workout-app/engine";
import {
  addDays,
  defaultSettings,
  liftCombinations,
  localDateAt,
  normalizeEquipment,
  SETTINGS_ID,
  weekId,
  weekStartOf,
  isTemplateModality,
} from "@workout-app/shared";
import type { LocalDb } from "../sync/local-db";
import { OWNER_USER_ID } from "../sync/writes";

const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const PLAN_TABLES = [
  "block",
  "week",
  "planned_session",
  "planned_item",
] as const;

/**
 * Plans this week on the device if it has no row for it yet, so the phone
 * runs a provisional week until the server's arrives (SPEC §3.2). The rows
 * have `serverSeq` 0 and never enter the outbox; the server's version has
 * the same ids, so a pull replaces them. Returns whether it planned a week.
 */
export function planProvisionalWeek(
  db: LocalDb,
  now = Date.now(),
): Promise<boolean> {
  const tables = [
    ...PLAN_TABLES,
    "settings",
    "template",
    "exercise",
    "session_log",
    "set_log",
    "run_log",
    "ascent",
    "readiness_checkin",
    "plan_override",
  ] as const;
  return db.transaction(
    "rw",
    tables.map((name) => db.rows(name)),
    async () => {
      const saved = await db.rows("settings").get(SETTINGS_ID);
      const settings =
        saved && saved.deletedAt === null
          ? {
              ...saved,
              equipment: normalizeEquipment(saved.equipment),
              dietPhase: saved.dietPhase ?? "maintain",
            }
          : defaultSettings(deviceTimezone(), now);
      const weekStart = weekStartOf(localDateAt(settings.timezone, now));
      if (await db.rows("week").get(weekId(weekStart))) return false;

      const exercises: PlanExercise[] = (
        await db.rows("exercise").toArray()
      ).filter((e) => e.deletedAt === null && isTemplateModality(e.modality));
      const checkins = await db.rows("readiness_checkin").toArray();
      const allLogs = await db.rows("session_log").toArray();
      const allSets = await db.rows("set_log").toArray();
      const finishedIds = new Set(
        allLogs
          .filter(
            (l) =>
              l.deletedAt === null &&
              l.endedAt !== null &&
              l.plannedSessionId !== null,
          )
          .map((l) => l.plannedSessionId!),
      );
      const prevWeekId = weekId(addDays(weekStart, -7));
      const prevSessions = (await db.rows("planned_session").toArray()).filter(
        (s) => s.deletedAt === null && s.weekId === prevWeekId,
      );
      const combinations = liftCombinations(
        await db.rows("plan_override").toArray(),
        prevSessions,
        allLogs,
        allSets,
      );
      for (const [primary, others] of combinations) {
        if (finishedIds.has(primary)) {
          for (const other of others) finishedIds.add(other);
        }
      }
      const previousWeekMissed = prevSessions.filter(
        (s) => s.status !== "done" && !finishedIds.has(s.id),
      ).length;
      const plan = planWeek({
        weekStart,
        now,
        blocks: await db.rows("block").toArray(),
        weeks: await db.rows("week").toArray(),
        settings,
        onboardingDate: settings.onboarding
          ? localDateAt(settings.timezone, settings.onboarding.completedAt)
          : null,
        templates: await db.rows("template").toArray(),
        exercises,
        logs: groupLogs({
          sessions: allLogs,
          sets: await db.rows("set_log").toArray(),
          runs: await db.rows("run_log").toArray(),
          ascents: await db.rows("ascent").toArray(),
          items: await db.rows("planned_item").toArray(),
        }),
        dailyReadiness: acceptedDailyReadiness(checkins, weekStart),
        previousWeekMissed,
        checkins,
      });
      const local = <T>(row: T) => ({
        ...row,
        userId: OWNER_USER_ID,
        serverSeq: 0,
      });
      if (plan.endedBlock) await db.rows("block").put(local(plan.endedBlock));
      if (plan.block) await db.rows("block").put(local(plan.block));
      await db.rows("week").put(local(plan.week));
      await db.rows("planned_session").bulkPut(plan.sessions.map(local));
      await db.rows("planned_item").bulkPut(plan.items.map(local));
      return true;
    },
  );
}

/**
 * Replans unstarted sessions on `date` locally after a readiness check-in is
 * saved or accepted/overridden, so Today reflects daily adjustments offline
 * before the server's `replanUpcoming` arrives on sync.
 */
export function replanLocalDay(
  date: string,
  db: LocalDb,
  now = Date.now(),
): Promise<number> {
  const tables = [
    ...PLAN_TABLES,
    "settings",
    "template",
    "exercise",
    "session_log",
    "set_log",
    "run_log",
    "ascent",
    "readiness_checkin",
  ] as const;
  return db.transaction(
    "rw",
    tables.map((name) => db.rows(name)),
    async () => {
      const weekStart = weekStartOf(date);
      const existingWeek = await db.rows("week").get(weekId(weekStart));
      if (!existingWeek || existingWeek.deletedAt !== null) return 0;

      const saved = await db.rows("settings").get(SETTINGS_ID);
      const settings =
        saved && saved.deletedAt === null
          ? {
              ...saved,
              equipment: normalizeEquipment(saved.equipment),
              dietPhase: saved.dietPhase ?? "maintain",
            }
          : defaultSettings(deviceTimezone(), now);
      const exercises: PlanExercise[] = (
        await db.rows("exercise").toArray()
      ).filter((e) => e.deletedAt === null && isTemplateModality(e.modality));
      const allLogs = await db.rows("session_log").toArray();
      const allItems = await db.rows("planned_item").toArray();
      const checkins = await db.rows("readiness_checkin").toArray();
      const allSessions = await db.rows("planned_session").toArray();
      const weekSessions = allSessions.filter(
        (s) => s.deletedAt === null && s.weekId === existingWeek.id,
      );
      const existingDates = Object.fromEntries(
        weekSessions.map((s) => [s.id, s.date]),
      );
      const liveLogsForMissed = new Set(
        allLogs
          .filter((l) => l.deletedAt === null && l.plannedSessionId !== null)
          .map((l) => l.plannedSessionId!),
      );
      const prevWeekId = weekId(addDays(weekStart, -7));
      const previousWeekMissed = allSessions.filter(
        (s) =>
          s.deletedAt === null &&
          s.weekId === prevWeekId &&
          s.status !== "done" &&
          !liveLogsForMissed.has(s.id),
      ).length;
      const plan = planWeek({
        weekStart,
        now,
        blocks: await db.rows("block").toArray(),
        weeks: await db.rows("week").toArray(),
        settings,
        onboardingDate: settings.onboarding
          ? localDateAt(settings.timezone, settings.onboarding.completedAt)
          : null,
        templates: await db.rows("template").toArray(),
        exercises,
        logs: groupLogs({
          sessions: allLogs,
          sets: await db.rows("set_log").toArray(),
          runs: await db.rows("run_log").toArray(),
          ascents: await db.rows("ascent").toArray(),
          items: allItems,
        }),
        dailyReadiness: acceptedDailyReadiness(checkins, weekStart),
        existingDates,
        previousWeekMissed,
        checkins,
      });
      if (
        plan.week.blockId !== existingWeek.blockId ||
        plan.week.index !== existingWeek.index ||
        plan.week.type !== existingWeek.type
      ) {
        return 0;
      }

      const liveLogs = new Set(
        allLogs
          .filter((l) => l.deletedAt === null && l.plannedSessionId !== null)
          .map((l) => l.plannedSessionId!),
      );
      const daySessions = weekSessions.filter(
        (s) => s.date === date && s.status === "planned" && !liveLogs.has(s.id),
      );
      if (daySessions.length === 0) return 0;

      const plannedBySessionId = new Map(plan.sessions.map((s) => [s.id, s]));
      let written = 0;
      for (const session of daySessions) {
        const nextSession = plannedBySessionId.get(session.id);
        if (!nextSession) continue;
        if (
          nextSession.workoutType !== session.workoutType ||
          nextSession.intent !== session.intent
        ) {
          await db.rows("planned_session").put({
            ...session,
            workoutType: nextSession.workoutType,
            intent: nextSession.intent,
            updatedAt: now,
          });
          written++;
        }
        const nextItems = plan.items.filter(
          (item) => item.plannedSessionId === session.id,
        );
        const nextIds = new Set(nextItems.map((i) => i.id));
        const existingItems = allItems.filter(
          (item) => item.plannedSessionId === session.id,
        );
        const existingById = new Map(existingItems.map((i) => [i.id, i]));
        for (const item of nextItems) {
          const existing = existingById.get(item.id);
          await db.rows("planned_item").put({
            ...item,
            userId: existing?.userId ?? OWNER_USER_ID,
            serverSeq: existing?.serverSeq ?? 0,
            updatedAt: now,
          });
          written++;
        }
        for (const item of existingItems) {
          if (item.deletedAt !== null || nextIds.has(item.id)) continue;
          await db.rows("planned_item").put({
            ...item,
            deletedAt: now,
            updatedAt: now,
          });
          written++;
        }
      }
      return written;
    },
  );
}

/**
 * After a pull, drops provisional plan rows the server's week didn't replace
 * by id: sessions and items of weeks the server has sent, and blocks no week
 * uses any more. Rows with a queued write are kept.
 */
export function dropReplacedProvisional(db: LocalDb): Promise<void> {
  return db.transaction(
    "rw",
    [...PLAN_TABLES.map((name) => db.rows(name)), db.outbox],
    async () => {
      const pending = new Set((await db.outbox.toArray()).map((o) => o.rowId));
      const provisional = (row: { id: string; serverSeq: number }) =>
        row.serverSeq === 0 && !pending.has(row.id);

      const weeks = await db.rows("week").toArray();
      const synced = new Set(
        weeks.filter((w) => w.serverSeq > 0).map((w) => w.id),
      );
      const inSynced = (weekId: string | null) =>
        weekId !== null && synced.has(weekId);

      const sessions = await db.rows("planned_session").toArray();
      const staleSessions = sessions.filter(
        (s) => provisional(s) && inSynced(s.weekId),
      );
      const syncedSessions = new Set(
        sessions.filter((s) => inSynced(s.weekId)).map((s) => s.id),
      );
      const staleItems = (await db.rows("planned_item").toArray()).filter(
        (i) => provisional(i) && syncedSessions.has(i.plannedSessionId),
      );
      const usedBlocks = new Set(weeks.map((w) => w.blockId));
      const staleBlocks = (await db.rows("block").toArray()).filter(
        (b) => provisional(b) && !usedBlocks.has(b.id),
      );

      await db
        .rows("planned_session")
        .bulkDelete(staleSessions.map((s) => s.id));
      await db.rows("planned_item").bulkDelete(staleItems.map((i) => i.id));
      await db.rows("block").bulkDelete(staleBlocks.map((b) => b.id));
    },
  );
}
