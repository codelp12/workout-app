import {
  ENGINE_CONFIG,
  groupLogs,
  reviewClimbWeek,
  type ClimbReview,
  type ClimbWorkoutType,
} from "@workout-app/engine";
import {
  addDays,
  localDateAt,
  normalizeEquipment,
  SETTINGS_ID,
} from "@workout-app/shared";
import { deviceTimezone } from "../settings/settings";
import { localDb } from "../sync";

const isClimbWorkoutType = (type: string): type is ClimbWorkoutType =>
  type === "limit" || type === "volume";

export async function readWeeklyClimbReview(
  weekStart: string,
): Promise<ClimbReview> {
  const lastWeekStart = addDays(weekStart, -7);
  const lastWeekEnd = addDays(weekStart, -1);
  const tables = [
    localDb.rows("session_log"),
    localDb.rows("ascent"),
    localDb.rows("planned_item"),
    localDb.rows("planned_session"),
    localDb.rows("project"),
    localDb.rows("settings"),
  ];
  return localDb.transaction("r", tables, async () => {
    const [sessions, ascents, items, plannedSessions, projectRows, settings] =
      await Promise.all([
        localDb.rows("session_log").toArray(),
        localDb.rows("ascent").toArray(),
        localDb.rows("planned_item").toArray(),
        localDb.rows("planned_session").toArray(),
        localDb.rows("project").toArray(),
        localDb.rows("settings").get(SETTINGS_ID),
      ]);
    const normalizedSettings =
      settings && settings.deletedAt === null
        ? {
            ...settings,
            equipment: normalizeEquipment(settings.equipment),
            dietPhase: settings.dietPhase ?? "maintain",
          }
        : null;
    const timezone = normalizedSettings?.timezone ?? deviceTimezone();
    const done = new Set(
      sessions
        .filter(
          (session) =>
            session.deletedAt === null &&
            session.endedAt !== null &&
            session.plannedSessionId !== null,
        )
        .map((session) => session.plannedSessionId),
    );
    const planned = plannedSessions.flatMap((session) =>
      session.deletedAt === null &&
      session.modality === "climb" &&
      session.status !== "skipped" &&
      session.date >= lastWeekStart &&
      session.date <= lastWeekEnd &&
      isClimbWorkoutType(session.workoutType)
        ? [
            {
              date: session.date,
              workoutType: session.workoutType,
              done: done.has(session.id),
            },
          ]
        : [],
    );
    const logs = groupLogs({
      sessions,
      sets: [],
      runs: [],
      ascents,
      items,
    }).climb;
    return reviewClimbWeek({
      weekStart,
      onboarding: normalizedSettings?.onboarding ?? null,
      onboardingDate: normalizedSettings?.onboarding
        ? localDateAt(
            normalizedSettings.timezone,
            normalizedSettings.onboarding.completedAt,
          )
        : null,
      logs,
      planned,
      projects: projectRows
        .filter((project) => project.deletedAt === null)
        .map((project) => ({
          id: project.id,
          name: project.name,
          grade: project.grade,
          status: project.status,
          sentAt:
            project.sentAt === null
              ? null
              : localDateAt(timezone, project.sentAt),
        })),
      config: ENGINE_CONFIG.climb,
    });
  });
}
