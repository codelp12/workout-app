import {
  evaluateSchedule,
  replanWeek,
  type LiftKind,
  type PinnedPlacement,
  type ReplanWeekResult,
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
import { saveRow } from "../sync/writes";
import { moveSession, samePlacement, type Placement } from "./moves";
import type { SessionView } from "./sessions";

export type ScheduleSettings = Pick<
  Settings,
  "availability" | "longRunDay" | "liftFreeDay" | "goals"
> | null;

const liftKindOf = (workoutType: string): LiftKind => {
  if (workoutType.startsWith("push")) return "push";
  if (workoutType.startsWith("pull")) return "pull";
  return "legs";
};

export function isRaceSession(
  view: SessionView,
  settings: ScheduleSettings,
): boolean {
  const goal = settings?.goals?.race;
  if (!goal || view.session.modality !== "run") return false;
  return (
    view.session.date === goal.date &&
    (view.session.workoutType === "time_trial" ||
      view.session.workoutType === "long")
  );
}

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
        intent: v.combinedIntent ?? s.intent,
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

function fromWeekdayFor(weekStart: string, today: string): number {
  const weekEnd = addDays(weekStart, 6);
  if (today <= weekStart) return 1;
  if (today > weekEnd) return 8;
  return isoWeekday(today);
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
  replan: ReplanWeekResult | null;
};

/**
 * Computes the replanned schedule + up to 2 distinct alternates for the
 * remaining days of `weekStart` via `replanWeek`:
 * - Completed, in-progress, past-day, and scheduled race sessions stay pinned.
 * - Upcoming sessions are never backdated before `today`.
 * - Explicitly skipped sessions are excluded (never stacked as make-up volume).
 */
export function computeWeekSchedules(
  views: readonly SessionView[],
  templates: readonly Template[],
  settings: ScheduleSettings,
  weekStart: string,
  today: string,
  extraPinned: readonly PinnedPlacement[] = [],
): WeekScheduleContext {
  if (views.length === 0) {
    return { explanations: new Map(), options: [], replan: null };
  }
  const sessions = toSchedulerSessions(views, templates);
  const current = views.map((v) => ({
    key: v.session.id,
    weekday: isoWeekday(v.session.date),
    slot: v.session.slot,
  }));
  const fromWeekday = fromWeekdayFor(weekStart, today);
  const missedKeys = views
    .filter(
      (v) =>
        v.session.status === "skipped" ||
        (v.session.status === "planned" &&
          !v.inProgress &&
          !isRaceSession(v, settings) &&
          v.session.date < today),
    )
    .map((v) => v.session.id);
  const missedSet = new Set(missedKeys);
  const completedKeys = views
    .filter(
      (v) =>
        !missedSet.has(v.session.id) &&
        (v.session.status === "done" ||
          v.inProgress ||
          isRaceSession(v, settings) ||
          v.session.date < today),
    )
    .map((v) => v.session.id);
  const completedSet = new Set(completedKeys);
  const extraPinnedMap = new Map(extraPinned.map((p) => [p.key, p]));
  const moved: PinnedPlacement[] = [
    ...extraPinned,
    ...views
      .filter(
        (v) =>
          !extraPinnedMap.has(v.session.id) &&
          !missedSet.has(v.session.id) &&
          !completedSet.has(v.session.id) &&
          !samePlacement(v.session, v.planned),
      )
      .map((v) => ({
        key: v.session.id,
        weekday: isoWeekday(v.session.date),
        slot: v.session.slot,
      })),
  ];

  const replan = replanWeek({
    sessions,
    current,
    availability: availabilityOf(settings),
    completedKeys,
    missedKeys,
    moved,
    fromWeekday: Math.min(fromWeekday, 7),
    longRunDay: settings?.longRunDay ?? null,
    liftFreeDay: settings?.liftFreeDay ?? null,
  });

  // For the alternate-plan picker, allow re-optimizing owner-moved upcoming sessions too
  // (while keeping completed, in-progress, past-day, and race sessions pinned).
  const altResult =
    moved.length > 0
      ? replanWeek({
          sessions,
          current,
          availability: availabilityOf(settings),
          completedKeys,
          missedKeys,
          fromWeekday: Math.min(fromWeekday, 7),
          longRunDay: settings?.longRunDay ?? null,
          liftFreeDay: settings?.liftFreeDay ?? null,
        })
      : replan;

  const explanations = new Map<string, string>();
  for (const p of altResult.placements) {
    explanations.set(p.key, p.explanation);
  }
  const bestCandidate: ScheduleCandidate = {
    placements: altResult.placements,
    score: altResult.evaluation.score,
    penalties: altResult.evaluation.penalties,
  };
  return {
    explanations,
    options: [bestCandidate, ...altResult.alternates],
    replan,
  };
}

/**
 * Re-optimizes remaining days around a specific owner move via `replanWeek`
 * and persists the resulting `move` overrides (and any dropped sessions).
 */
export async function applyReplanForMove(
  db: LocalDb,
  views: readonly SessionView[],
  templates: readonly Template[],
  settings: ScheduleSettings,
  weekStart: string,
  today: string,
  movedSessionId: string,
  to: Placement,
  now = Date.now(),
): Promise<ReplanWeekResult> {
  const movedView = views.find((v) => v.session.id === movedSessionId);
  const canMove =
    movedView != null &&
    movedView.session.status === "planned" &&
    !movedView.inProgress &&
    !isRaceSession(movedView, settings);
  const updatedViews = canMove
    ? views.map((v) =>
        v.session.id === movedSessionId
          ? { ...v, session: { ...v.session, date: to.date, slot: to.slot } }
          : v,
      )
    : views;
  const { replan } = computeWeekSchedules(
    updatedViews,
    templates,
    settings,
    weekStart,
    today,
    canMove
      ? [{ key: movedSessionId, weekday: isoWeekday(to.date), slot: to.slot }]
      : [],
  );
  if (!replan) {
    throw new Error("Cannot replan an empty week");
  }
  if (canMove) {
    await moveSession(db, movedView.session, movedView.planned, to, now);
  }
  await applyReplanResult(
    db,
    canMove ? views.filter((v) => v.session.id !== movedSessionId) : views,
    settings,
    weekStart,
    today,
    replan,
    now,
  );
  return replan;
}

/**
 * Applies a full `replanWeek` result: writes `move` overrides for placed
 * upcoming sessions and marks any newly dropped (non-missed) upcoming sessions
 * as `"skipped"`.
 */
export async function applyReplanResult(
  db: LocalDb,
  views: readonly SessionView[],
  settings: ScheduleSettings,
  weekStart: string,
  today: string,
  replan: ReplanWeekResult,
  now = Date.now(),
): Promise<void> {
  await applyScheduleOption(
    db,
    views,
    settings,
    weekStart,
    today,
    {
      placements: replan.placements,
      score: replan.evaluation.score,
      penalties: replan.evaluation.penalties,
    },
    now,
  );
  for (const dropped of replan.dropped) {
    if (dropped.missed) continue;
    const view = views.find((v) => v.session.id === dropped.key);
    if (
      !view ||
      view.session.status !== "planned" ||
      view.inProgress ||
      view.session.date < today ||
      isRaceSession(view, settings)
    ) {
      continue;
    }
    for (const id of [dropped.key, ...(view.combinedWith ?? [])]) {
      const existing = await db.rows("planned_session").get(id);
      if (!existing || existing.deletedAt !== null) continue;
      const { userId, serverSeq, ...data } = existing;
      void userId;
      void serverSeq;
      await saveRow(
        db,
        "planned_session",
        { ...data, status: "skipped", updatedAt: now },
        now,
      );
    }
  }
}

/** Applies a chosen schedule candidate by writing `move` overrides for each movable upcoming session. */
export async function applyScheduleOption(
  db: LocalDb,
  views: readonly SessionView[],
  settings: ScheduleSettings,
  weekStart: string,
  today: string,
  candidate: ScheduleCandidate,
  now = Date.now(),
): Promise<void> {
  const byKey = new Map(candidate.placements.map((p) => [p.key, p]));
  for (const v of views) {
    if (
      v.session.status !== "planned" ||
      v.inProgress ||
      v.session.date < today ||
      isRaceSession(v, settings)
    ) {
      continue;
    }
    const target = byKey.get(v.session.id);
    if (!target) continue;
    const to: Placement = {
      date: addDays(weekStart, target.weekday - 1),
      slot: target.slot,
    };
    if (to.date < today) continue;
    await moveSession(db, v.session, v.planned, to, now);
  }
}
