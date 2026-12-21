import type {
  DayAvailability,
  DaySlot,
  IntensityClass,
  Intent,
} from "@workout-app/shared";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";
import {
  evaluateSchedule,
  scheduleWeek,
  type PinnedPlacement,
  type RecentSession,
  type ScheduleCandidate,
  type ScheduledSession,
  type ScheduleEvaluation,
  type SchedulerSession,
} from "./scheduler.js";

export type ReplanTrigger = "miss" | "move";

export type MovedSession = {
  key: string;
  fromWeekday: number;
  fromSlot: DaySlot;
  toWeekday: number;
  toSlot: DaySlot;
  byOwner: boolean;
  reason: string;
};

export type DroppedSession = {
  key: string;
  intent: Intent;
  missed: boolean;
  reason: string;
};

export type ReplanWeekInput = {
  sessions: readonly SchedulerSession[];
  current: readonly Pick<ScheduledSession, "key" | "weekday" | "slot">[];
  availability: readonly DayAvailability[];
  /** Completed or in-progress sessions — always pinned to their current slot. */
  completedKeys: readonly string[];
  /** Missed sessions — never stacked as make-up volume; dropped with a stated reason. */
  missedKeys?: readonly string[];
  /** Owner-moved sessions — pinned to their requested weekday and slot. */
  moved?: readonly PinnedPlacement[];
  /** Earliest ISO weekday (1..7) where unpinned remaining sessions may be placed. */
  fromWeekday?: number;
  longRunDay?: number | null;
  liftFreeDay?: number | null;
  recentHistory?: readonly RecentSession[];
  config?: EngineConfig;
};

export type ReplanWeekResult = {
  placements: ScheduledSession[];
  moved: MovedSession[];
  dropped: DroppedSession[];
  evaluation: ScheduleEvaluation;
  alternates: ScheduleCandidate[];
};

const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

const SLOT_LABELS: Record<DaySlot, string> = { am: "AM", pm: "PM" };

const DROP_INTENT_ORDER: Record<Intent, number> = {
  recovery: 0,
  support: 1,
  key: 2,
};

const DROP_INTENSITY_ORDER: Record<IntensityClass, number> = {
  light: 0,
  moderate: 1,
  heavy: 2,
};

function dayName(weekday: number): string {
  return WEEKDAY_NAMES[weekday - 1] ?? `Day ${weekday}`;
}

function buildEffectiveAvailability(
  availability: readonly DayAvailability[],
  fromWeekday: number,
  pins: readonly PinnedPlacement[],
  sessionByKey: ReadonlyMap<string, SchedulerSession>,
): DayAvailability[] {
  const byDay = new Map(availability.map((d) => [d.weekday, d]));
  const result: DayAvailability[] = Array.from({ length: 7 }, (_, i) => {
    const weekday = i + 1;
    const base = byDay.get(weekday) ?? {
      weekday,
      am: true,
      pm: true,
      gym: true,
    };
    if (weekday < fromWeekday) {
      return { weekday, am: false, pm: false, gym: false };
    }
    return { ...base };
  });

  // Keep pinned past-day slots open exclusively for the pinned session itself.
  for (const pin of pins) {
    const day = result[pin.weekday - 1];
    if (!day || pin.weekday >= fromWeekday) continue;
    if (pin.slot === "am") day.am = true;
    else if (pin.slot === "pm") day.pm = true;
    else {
      day.am = true;
      day.pm = true;
    }
    const s = sessionByKey.get(pin.key);
    if (s?.modality === "climb" && s.requiresGym !== false) {
      day.gym = true;
    }
  }
  return result;
}

function hasBlockingViolation(
  evaluation: ScheduleEvaluation,
  ownerPinKeys: ReadonlySet<string>,
  sessions: readonly SchedulerSession[],
  placements: readonly Pick<ScheduledSession, "key" | "weekday" | "slot">[],
  effectiveAvail: readonly DayAvailability[],
): boolean {
  if (evaluation.feasible) return false;
  // If there are no owner-moved overrides, any hard violation means remaining sessions don't fit.
  if (ownerPinKeys.size === 0) return true;

  // Check whether every unpinned session respects availability, gym, slot uniqueness, and ≤1/modality/day.
  const byKey = new Map(sessions.map((s) => [s.key, s]));
  const availByDay = new Map(effectiveAvail.map((d) => [d.weekday, d]));
  const slotCounts = new Map<string, number>();
  const dayCounts = new Map<number, number>();
  const dayMods = new Map<string, number>();

  for (const p of placements) {
    const s = byKey.get(p.key);
    if (!s) continue;
    slotCounts.set(
      `${p.weekday}:${p.slot}`,
      (slotCounts.get(`${p.weekday}:${p.slot}`) ?? 0) + 1,
    );
    dayCounts.set(p.weekday, (dayCounts.get(p.weekday) ?? 0) + 1);
    dayMods.set(
      `${p.weekday}:${s.modality}`,
      (dayMods.get(`${p.weekday}:${s.modality}`) ?? 0) + 1,
    );
  }

  for (const p of placements) {
    if (ownerPinKeys.has(p.key)) continue;
    const s = byKey.get(p.key);
    if (!s) continue;
    const da = availByDay.get(p.weekday);
    if (!da || !da[p.slot]) return true;
    if (s.modality === "climb" && s.requiresGym !== false && !da.gym)
      return true;
    if ((slotCounts.get(`${p.weekday}:${p.slot}`) ?? 0) > 1) return true;
    if ((dayCounts.get(p.weekday) ?? 0) > 2) return true;
    if ((dayMods.get(`${p.weekday}:${s.modality}`) ?? 0) > 1) return true;
  }
  return false;
}

/**
 * Re-optimizes the remaining days of a week after a missed or moved session (SPEC §5.4).
 *
 * - Completed sessions stay pinned to their current slot.
 * - Missed sessions are dropped with a stated reason; make-up volume is never stacked.
 * - When remaining days cannot fit every uncompleted session within hard limits,
 *   support/recovery sessions are dropped before key sessions, each with a stated reason.
 * - Every moved session carries a stated reason explaining why it shifted.
 */
export function replanWeek(input: ReplanWeekInput): ReplanWeekResult {
  const config = input.config ?? ENGINE_CONFIG;
  const fromWeekday = Math.max(1, Math.min(7, input.fromWeekday ?? 1));
  const sessionByKey = new Map(input.sessions.map((s) => [s.key, s]));
  const currentByKey = new Map(input.current.map((c) => [c.key, c]));
  const completedSet = new Set(input.completedKeys);
  const missedSet = new Set(
    (input.missedKeys ?? []).filter((k) => !completedSet.has(k)),
  );
  const ownerMoves = (input.moved ?? []).filter(
    (m) => !completedSet.has(m.key) && !missedSet.has(m.key),
  );
  const ownerMoveByKey = new Map(ownerMoves.map((m) => [m.key, m]));
  const ownerPinKeys = new Set(ownerMoves.map((m) => m.key));

  const dropped: DroppedSession[] = [];
  for (const key of missedSet) {
    const s = sessionByKey.get(key);
    if (!s) continue;
    dropped.push({
      key,
      intent: s.intent,
      missed: true,
      reason: "Missed — skipped instead of stacking make-up volume.",
    });
  }

  const pins: PinnedPlacement[] = [];
  for (const key of completedSet) {
    const cur = currentByKey.get(key);
    if (cur && sessionByKey.has(key)) {
      pins.push({ key, weekday: cur.weekday, slot: cur.slot });
    }
  }
  for (const m of ownerMoves) {
    if (sessionByKey.has(m.key)) {
      pins.push({
        key: m.key,
        weekday: m.weekday,
        ...(m.slot ? { slot: m.slot } : {}),
      });
    }
  }
  const pinnedKeys = new Set(pins.map((p) => p.key));

  const effectiveAvail = buildEffectiveAvailability(
    input.availability,
    fromWeekday,
    pins,
    sessionByKey,
  );

  // Active sessions start with everything except explicitly missed sessions.
  const active = input.sessions.filter((s) => !missedSet.has(s.key));
  const droppable = active
    .filter((s) => !pinnedKeys.has(s.key))
    .sort((a, b) => {
      const intentDiff =
        DROP_INTENT_ORDER[a.intent] - DROP_INTENT_ORDER[b.intent];
      if (intentDiff !== 0) return intentDiff;
      const intensityDiff =
        DROP_INTENSITY_ORDER[a.intensityClass] -
        DROP_INTENSITY_ORDER[b.intensityClass];
      if (intensityDiff !== 0) return intensityDiff;
      return a.key.localeCompare(b.key);
    });

  const droppedKeys = new Set<string>(missedSet);

  const runAttempt = () => {
    const remaining = input.sessions.filter((s) => !droppedKeys.has(s.key));
    const result = scheduleWeek({
      sessions: remaining,
      availability: effectiveAvail,
      longRunDay: input.longRunDay ?? null,
      liftFreeDay: input.liftFreeDay ?? null,
      recentHistory: input.recentHistory ?? [],
      pinned: pins,
      config,
    });
    const evalEffective = evaluateSchedule(
      remaining,
      result.best.placements,
      {
        availability: effectiveAvail,
        longRunDay: input.longRunDay ?? null,
        liftFreeDay: input.liftFreeDay ?? null,
        recentHistory: input.recentHistory ?? [],
        pinned: pins,
      },
      config,
    );
    return { remaining, result, evalEffective };
  };

  let attempt = runAttempt();
  for (const candidate of droppable) {
    if (
      !hasBlockingViolation(
        attempt.evalEffective,
        ownerPinKeys,
        attempt.remaining,
        attempt.result.best.placements,
        effectiveAvail,
      )
    ) {
      break;
    }
    droppedKeys.add(candidate.key);
    dropped.push({
      key: candidate.key,
      intent: candidate.intent,
      missed: false,
      reason:
        candidate.intent === "key"
          ? "Dropped because remaining days cannot fit all sessions within daily limits."
          : `Dropped ${candidate.intent} session to keep key workouts without stacking volume.`,
    });
    attempt = runAttempt();
  }

  // Evaluate final schedule against full week availability for UI warnings.
  const finalEvaluation = evaluateSchedule(
    attempt.remaining,
    attempt.result.best.placements,
    {
      availability: input.availability,
      longRunDay: input.longRunDay ?? null,
      liftFreeDay: input.liftFreeDay ?? null,
      recentHistory: input.recentHistory ?? [],
      pinned: pins,
    },
    config,
  );

  const triggerLabel =
    missedSet.size > 0 && ownerMoves.length > 0
      ? "missed and moved sessions"
      : missedSet.size > 0
        ? "missed session"
        : "schedule move";

  const moved: MovedSession[] = [];
  const placements = attempt.result.best.placements.map((p) => {
    const prev = currentByKey.get(p.key);
    if (!prev || (prev.weekday === p.weekday && prev.slot === p.slot)) {
      return p;
    }
    const byOwner = ownerMoveByKey.has(p.key);
    const reason = byOwner
      ? `Moved by owner from ${dayName(prev.weekday)} ${SLOT_LABELS[prev.slot]} to ${dayName(p.weekday)} ${SLOT_LABELS[p.slot]}.`
      : `Moved from ${dayName(prev.weekday)} ${SLOT_LABELS[prev.slot]} to ${dayName(p.weekday)} ${SLOT_LABELS[p.slot]} after ${triggerLabel} (${p.explanation})`;
    moved.push({
      key: p.key,
      fromWeekday: prev.weekday,
      fromSlot: prev.slot,
      toWeekday: p.weekday,
      toSlot: p.slot,
      byOwner,
      reason,
    });
    return { ...p, explanation: reason };
  });

  return {
    placements,
    moved,
    dropped,
    evaluation: finalEvaluation,
    alternates: attempt.result.alternates,
  };
}
