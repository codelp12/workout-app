import {
  currentVdot,
  deloadCountdown,
  ENGINE_CONFIG,
  groupLogs,
  reviewRunWeek,
  toDistanceUnit,
  weekCompliance,
  type RunWeekSummary,
  type TrainingLoad,
  type Vdot,
  type WeekCompliance,
} from "@workout-app/engine";
import {
  addDays,
  localDateAt,
  weekId,
  type Modality,
  type PlannedSession,
  type WeekType,
} from "@workout-app/shared";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import {
  placedSessions,
  sessionSummary,
  weekPlan,
  weekSessionEntries,
  type RunTargets,
} from "./sessions";
import { readTrainingLoad } from "./training-load";

/** A session on this week's plan, as the review lists it. */
export type ReviewSession = {
  sessionId: string;
  date: string;
  title: string;
  summary: string;
  status: PlannedSession["status"];
  /** The session's item reasons, each once. */
  reasons: string[];
};

export type WeeklyReview = {
  /** The reviewed week's Monday. */
  lastWeekStart: string;
  /** Done versus planned last week, per modality. */
  compliance: WeekCompliance;
  /** The day the partial first week counts from; null when it isn't partial. */
  from: string | null;
  run: {
    last: RunWeekSummary;
    before: RunWeekSummary;
    vdotBefore: Vdot | null;
    vdotAfter: Vdot | null;
    /** The unit `distance` and the planned distances are in. */
    unit: "mi" | "km";
    /** Planned run distance for last week and this week, in `unit`. */
    plannedLast: number | null;
    plannedThis: number | null;
  };
  /** Last week's load against the four weeks before it. */
  load: TrainingLoad;
  /** This week's type, or null when it isn't planned yet. */
  weekType: WeekType | null;
  /** Weeks until the next deload; 0 when this week is one. */
  deloadIn: number | null;
  /** This week's run and climb sessions, by date and slot. */
  thisWeekRuns: ReviewSession[];
  thisWeekClimbs: ReviewSession[];
};

const live = <T extends { deletedAt: number | null }>(rows: readonly T[]) =>
  rows.filter((r) => r.deletedAt === null);

const inWeek = (weekStart: string, date: string) =>
  date >= weekStart && date <= addDays(weekStart, 6);

/**
 * The weekly review (SPEC §5.5) for the week before the one starting
 * `weekStart`, read only from IndexedDB so it works offline: compliance, the
 * running comparison, training load, the deload countdown and what's planned
 * this week.
 */
export async function readWeeklyReview(
  weekStart: string,
): Promise<WeeklyReview> {
  const lastWeekStart = addDays(weekStart, -7);
  const [settings, logs, plannedSessions, items, runRows, weekRow, plan] =
    await Promise.all([
      readSettings(),
      localDb.rows("session_log").toArray(),
      localDb.rows("planned_session").toArray(),
      localDb.rows("planned_item").toArray(),
      localDb.rows("run_log").toArray(),
      localDb.rows("week").get(weekId(weekStart)),
      weekPlan(weekStart),
    ]);
  const liveLogs = live(logs);
  const liveItems = live(items);
  const livePlannedIds = new Set(live(plannedSessions).map((s) => s.id));
  const finished = liveLogs.filter((l) => l.endedAt !== null);

  // Extras are finished logs in the reviewed week that no live planned
  // session claims; `from` is when tracking began, so a first week that
  // starts mid-week ignores the undone days before it.
  const extras = finished
    .filter(
      (l) =>
        inWeek(lastWeekStart, l.localDate) &&
        (l.plannedSessionId === null ||
          !livePlannedIds.has(l.plannedSessionId)),
    )
    .map((l) => ({ modality: l.modality }));
  const onboardingDate = settings.onboarding
    ? localDateAt(settings.timezone, settings.onboarding.completedAt)
    : null;
  const firstLogDate = finished.map((l) => l.localDate).sort()[0] ?? null;
  const earliest = [onboardingDate, firstLogDate]
    .filter((d): d is string => d !== null)
    .sort()[0];
  // Compliance drops everything before `from` whenever tracking began
  // mid-week; the note shows only when that day sits inside the reviewed week
  // (first use this week reviews an empty last week, not a partial one).
  const fromUnclamped =
    earliest !== undefined && earliest > lastWeekStart ? earliest : null;
  const from =
    fromUnclamped !== null && inWeek(lastWeekStart, fromUnclamped)
      ? fromUnclamped
      : null;

  const [lastWeekEntries, thisWeekEntries] = await Promise.all([
    weekSessionEntries(lastWeekStart, liveLogs),
    weekSessionEntries(weekStart, liveLogs),
  ]);
  const compliance = weekCompliance({
    sessions: lastWeekEntries,
    extras,
    from: fromUnclamped,
  });

  const runLogs = groupLogs({
    sessions: liveLogs,
    sets: [],
    runs: live(runRows),
    ascents: [],
    items: liveItems,
  }).run;
  const setup = settings.onboarding?.run ?? null;
  const unit = settings.distanceUnit;
  const plannedDistance = (
    entries: { sessionId: string; modality: Modality; skipped: boolean }[],
  ) => {
    const ids = new Set(
      entries
        .filter((e) => e.modality === "run" && !e.skipped)
        .map((e) => e.sessionId),
    );
    let total = 0;
    let any = false;
    for (const item of liveItems) {
      if (!ids.has(item.plannedSessionId)) continue;
      const distance = (item.targets as Partial<RunTargets>).distance;
      if (distance && typeof distance.value === "number") {
        any = true;
        total += toDistanceUnit(distance, unit);
      }
    }
    return any ? total : null;
  };
  const run = {
    ...reviewRunWeek({ weekStart, runs: runLogs, unit }),
    unit,
    vdotBefore: currentVdot(
      setup,
      runLogs.filter((l) => l.session.localDate < lastWeekStart),
      ENGINE_CONFIG.run,
    ),
    vdotAfter: currentVdot(
      setup,
      runLogs.filter((l) => l.session.localDate < weekStart),
      ENGINE_CONFIG.run,
    ),
    plannedLast: plannedDistance(lastWeekEntries),
    plannedThis: plannedDistance(thisWeekEntries),
  };

  const week = weekRow && weekRow.deletedAt === null ? weekRow : null;
  const block = week ? await localDb.rows("block").get(week.blockId) : null;
  const blockWeekCount =
    block && block.deletedAt === null ? block.weekCount : null;
  const deloadIn = deloadCountdown({
    weekStart,
    week: week ? { type: week.type, index: week.index } : null,
    blockWeekCount,
    race: settings.goals.race,
    config: ENGINE_CONFIG,
  });

  const thisWeek = (modality: Modality): ReviewSession[] =>
    plan.days.flatMap(({ date, slots }) =>
      [...slots.am, ...slots.pm]
        .filter((view) => view.session.modality === modality)
        .map((view) => ({
          sessionId: view.session.id,
          date,
          title: view.title,
          summary: sessionSummary(view),
          status: view.session.status,
          reasons: [...new Set(view.items.flatMap((i) => i.reasons))],
        })),
    );

  return {
    lastWeekStart,
    compliance,
    from,
    run,
    load: await readTrainingLoad(lastWeekStart, "Last week's"),
    weekType: week?.type ?? null,
    deloadIn,
    thisWeekRuns: thisWeek("run"),
    thisWeekClimbs: thisWeek("climb"),
  };
}

/**
 * Whether last week has anything to review: a session that was planned then,
 * or a finished log on one of its days. Used to surface the review on Today
 * at the week's rollover.
 */
export async function weeklyReviewDue(weekStart: string): Promise<boolean> {
  const lastWeekStart = addDays(weekStart, -7);
  const [placed, logs] = await Promise.all([
    placedSessions(),
    localDb.rows("session_log").toArray(),
  ]);
  return (
    placed.some((p) => inWeek(lastWeekStart, p.session.date)) ||
    logs.some(
      (l) =>
        l.deletedAt === null &&
        l.endedAt !== null &&
        inWeek(lastWeekStart, l.localDate),
    )
  );
}
