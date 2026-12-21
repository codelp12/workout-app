import {
  evaluateSchedule,
  scheduleWeek,
  type LiftKind,
  type PinnedPlacement,
  type ScheduleCandidate,
  type ScheduleEvaluation,
  type SchedulerSession,
} from "@workout-app/engine";
import {
  addDays,
  DEFAULT_AVAILABILITY,
  isoWeekday,
  type DayAvailability,
  type Settings,
  type Template,
} from "@workout-app/shared";
import type { LocalDb } from "../sync/local-db";
import { moveSession, type Placement } from "./moves";
import type { SessionView } from "./sessions";

export type ScheduleSettings = Pick<
  Settings,
  "availability" | "longRunDay" | "liftFreeDay"
> | null;

const liftKindOf = (workoutType: string): LiftKind => {
  if (workoutType.startsWith("push")) return "push";
  if (workoutType.startsWith("pull")) return "pull";
  return "legs";
};

export function toSchedulerSessions(
  views: readonly SessionView[],
  templates: readonly Template[],
): SchedulerSession[] {
  const tplById = new Map(
    templates.filter((t) => t.deletedAt === null).map((t) => [t.id, t]),
  );
  return views.map((v): SchedulerSession => {
    const s = v.session;
    if (s.modality === "lift") {
      const tpl = s.templateId ? tplById.get(s.templateId) : undefined;
      return {
        key: s.id,
        modality: "lift",
        liftKind: liftKindOf(s.workoutType),
        intent: s.intent,
        intensityClass: tpl?.intensityClass ?? "moderate",
        requiresGym: false,
        label: v.title,
      };
    }
    if (s.modality === "run") {
      const runKind =
        s.workoutType === "long"
          ? "long"
          : s.workoutType === "easy" || s.workoutType === "cross_train"
            ? "easy"
            : "quality";
      return {
        key: s.id,
        modality: "run",
        runKind,
        intent: s.intent,
        intensityClass: runKind === "easy" ? "light" : "heavy",
        requiresGym: false,
        label: v.title,
      };
    }
    const climbKind = s.workoutType === "limit" ? "limit" : "volume";
    return {
      key: s.id,
      modality: "climb",
      climbKind,
      intent: s.intent,
      intensityClass: climbKind === "limit" ? "heavy" : "moderate",
      requiresGym: true,
      label: v.title,
    };
  });
}

function availabilityOf(
  settings: ScheduleSettings,
): readonly DayAvailability[] {
  return settings?.availability ?? DEFAULT_AVAILABILITY;
}

/** Evaluates moving `sessionId` to `to` against all hard and soft constraints (SPEC §5.4). */
export function evaluateMove(
  views: readonly SessionView[],
  templates: readonly Template[],
  settings: ScheduleSettings,
  sessionId: string,
  to: Placement,
): ScheduleEvaluation {
  const sessions = toSchedulerSessions(views, templates);
  const placements = views.map((v) => ({
    key: v.session.id,
    weekday: isoWeekday(v.session.id === sessionId ? to.date : v.session.date),
    slot: v.session.id === sessionId ? to.slot : v.session.slot,
  }));
  return evaluateSchedule(sessions, placements, {
    availability: availabilityOf(settings),
    longRunDay: settings?.longRunDay ?? null,
    liftFreeDay: settings?.liftFreeDay ?? null,
  });
}

export type WeekScheduleContext = {
  explanations: Map<string, string>;
  options: ScheduleCandidate[];
};

/**
 * Computes the scheduler's best + up to 2 alternate plans for the current week
 * (with completed/in-progress sessions pinned) and per-session explanations.
 */
export function computeWeekSchedules(
  views: readonly SessionView[],
  templates: readonly Template[],
  settings: ScheduleSettings,
): WeekScheduleContext {
  if (views.length === 0) {
    return { explanations: new Map(), options: [] };
  }
  const sessions = toSchedulerSessions(views, templates);
  const pinned: PinnedPlacement[] = views
    .filter((v) => v.session.status !== "planned" || v.inProgress)
    .map((v) => ({
      key: v.session.id,
      weekday: isoWeekday(v.session.date),
      slot: v.session.slot,
    }));
  const result = scheduleWeek({
    sessions,
    availability: availabilityOf(settings),
    longRunDay: settings?.longRunDay ?? null,
    liftFreeDay: settings?.liftFreeDay ?? null,
    pinned,
  });
  const explanations = new Map<string, string>();
  for (const p of result.best.placements) {
    explanations.set(p.key, p.explanation);
  }
  return {
    explanations,
    options: [result.best, ...result.alternates],
  };
}

/** Applies a chosen schedule candidate by writing `move` overrides for each movable session. */
export async function applyScheduleOption(
  db: LocalDb,
  views: readonly SessionView[],
  weekStart: string,
  candidate: ScheduleCandidate,
  now = Date.now(),
): Promise<void> {
  const byKey = new Map(candidate.placements.map((p) => [p.key, p]));
  for (const v of views) {
    if (v.session.status !== "planned" || v.inProgress) continue;
    const target = byKey.get(v.session.id);
    if (!target) continue;
    const to: Placement = {
      date: addDays(weekStart, target.weekday - 1),
      slot: target.slot,
    };
    await moveSession(db, v.session, v.planned, to, now);
  }
}
