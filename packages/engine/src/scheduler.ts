import type {
  DayAvailability,
  DaySlot,
  IntensityClass,
  Intent,
  Modality,
} from "@workout-app/shared";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";

export type LiftKind = "push" | "pull" | "legs";
export type RunKind = "easy" | "quality" | "long" | "race";
export type ClimbKind = "limit" | "volume";

/** One session to place on the 7-day calendar (SPEC §5.4). */
export type SchedulerSession = {
  key: string;
  modality: Modality;
  liftKind?: LiftKind;
  runKind?: RunKind;
  climbKind?: ClimbKind;
  intent: Intent;
  intensityClass: IntensityClass;
  /** Defaults to `true` for climbs, `false` otherwise. */
  requiresGym?: boolean;
  /** Human-readable name used in one-line explanations. */
  label?: string;
};

/** A completed session from the last 72 hours before Monday (daysBeforeMonday: 1 = Sun, 2 = Sat, 3 = Fri). */
export type RecentSession = {
  daysBeforeMonday: 1 | 2 | 3;
  modality: Modality;
  liftKind?: LiftKind;
  runKind?: RunKind;
  climbKind?: ClimbKind;
  intent: Intent;
};

/** Pins a session to a specific weekday (and optionally a specific slot). */
export type PinnedPlacement = {
  key: string;
  weekday: number;
  slot?: DaySlot;
};

export type SchedulerInput = {
  sessions: readonly SchedulerSession[];
  availability: readonly DayAvailability[];
  longRunDay?: number | null;
  liftFreeDay?: number | null;
  recentHistory?: readonly RecentSession[];
  pinned?: readonly PinnedPlacement[];
  config?: EngineConfig;
};

export type ScheduledSession = {
  key: string;
  weekday: number;
  slot: DaySlot;
  explanation: string;
};

export type ScheduleCandidate = {
  placements: ScheduledSession[];
  score: number;
  penalties: string[];
};

export type ScheduleResult = {
  best: ScheduleCandidate;
  alternates: ScheduleCandidate[];
  usedBeamFallback: boolean;
  nodesVisited: number;
};

export type ScheduleEvaluation = {
  feasible: boolean;
  violations: string[];
  score: number;
  penalties: string[];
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

const MODALITY_BIT: Record<Modality, number> = {
  lift: 1,
  run: 2,
  climb: 4,
  mobility: 8,
};

const SLOT_INDEX: Record<DaySlot, 0 | 1> = { am: 0, pm: 1 };

const isEasySession = (s: SchedulerSession) =>
  s.intent !== "key" && s.intensityClass === "light";

const isLongOrRaceRun = (s: SchedulerSession) =>
  s.modality === "run" && (s.runKind === "long" || s.runKind === "race");

const isQualityOrLongRun = (s: SchedulerSession) =>
  s.modality === "run" &&
  (s.runKind === "quality" || s.runKind === "long" || s.runKind === "race");

const requiresGym = (s: SchedulerSession) =>
  s.requiresGym ?? s.modality === "climb";

function normalizeAvailability(
  availability: readonly DayAvailability[],
): DayAvailability[] {
  const byDay = new Map(availability.map((d) => [d.weekday, d]));
  return [1, 2, 3, 4, 5, 6, 7].map(
    (weekday) =>
      byDay.get(weekday) ?? { weekday, am: true, pm: true, gym: true },
  );
}

/**
 * Computes consecutive-key-day penalty across the 9-day window:
 * indices 0 = Sat(-2), 1 = Sun(-1), 2..8 = Mon(1)..Sun(7).
 * Only penalties whose ending day falls in the current week (indices 2..8) are counted.
 */
function keyStreakPenalty(
  keyFlags: readonly boolean[],
  mediumPenalty: number,
  highPenalty: number,
): number {
  let total = 0;
  for (let i = 2; i < 9; i++) {
    if (keyFlags[i] && keyFlags[i - 1]) {
      total += keyFlags[i - 2] ? highPenalty : mediumPenalty;
    }
  }
  return total;
}

/** Returns the best valid slot assignment for 1 or 2 sessions on a single day, plus its same-day slot-dependent penalty. */
function bestSlotsForDay(
  sessions: readonly SchedulerSession[],
  dayAvail: DayAvailability,
  pins: readonly (DaySlot | undefined)[],
  weights: EngineConfig["scheduler"],
): { slots: DaySlot[]; extraPenalty: number } | null {
  if (sessions.length === 0) return { slots: [], extraPenalty: 0 };

  if (sessions.length === 1) {
    const pin = pins[0];
    if (pin) {
      return dayAvail[pin] ? { slots: [pin], extraPenalty: 0 } : null;
    }
    if (dayAvail.am) return { slots: ["am"], extraPenalty: 0 };
    if (dayAvail.pm) return { slots: ["pm"], extraPenalty: 0 };
    return null;
  }

  // Two sessions on the same day require both AM and PM available
  if (!dayAvail.am || !dayAvail.pm) return null;
  const [a, b] = [sessions[0]!, sessions[1]!];
  const [pinA, pinB] = [pins[0], pins[1]];

  const scorePairing = (am: SchedulerSession, pm: SchedulerSession): number => {
    let pen = 0;
    const run = am.modality === "run" ? am : pm.modality === "run" ? pm : null;
    const legs =
      am.modality === "lift" && am.liftKind === "legs"
        ? am
        : pm.modality === "lift" && pm.liftKind === "legs"
          ? pm
          : null;
    if (run && legs) {
      pen +=
        run === am && run.runKind === "easy" && legs === pm
          ? weights.lowPenalty
          : weights.mediumPenalty;
    }
    if (am.modality === "lift" && pm.modality === "run") {
      pen += 1;
    } else if (
      am.intent !== "key" &&
      pm.intent === "key" &&
      !(run === am && run.runKind === "easy" && legs === pm)
    ) {
      pen += 1;
    }
    return pen;
  };

  const canAB =
    (pinA === undefined || pinA === "am") &&
    (pinB === undefined || pinB === "pm");
  const canBA =
    (pinA === undefined || pinA === "pm") &&
    (pinB === undefined || pinB === "am");

  if (!canAB && !canBA) return null;
  if (canAB && !canBA) {
    return { slots: ["am", "pm"], extraPenalty: scorePairing(a, b) };
  }
  if (!canAB && canBA) {
    return { slots: ["pm", "am"], extraPenalty: scorePairing(b, a) };
  }
  const scoreAB = scorePairing(a, b);
  const scoreBA = scorePairing(b, a);
  return scoreAB <= scoreBA
    ? { slots: ["am", "pm"], extraPenalty: scoreAB }
    : { slots: ["pm", "am"], extraPenalty: scoreBA };
}

/**
 * Evaluates a complete schedule against all hard and soft constraints (SPEC §5.4).
 * Useful both for verifying scheduler output and for interactive Week move warnings.
 */
export function evaluateSchedule(
  sessions: readonly SchedulerSession[],
  placements: readonly Pick<ScheduledSession, "key" | "weekday" | "slot">[],
  input: Pick<
    SchedulerInput,
    "availability" | "longRunDay" | "liftFreeDay" | "recentHistory" | "pinned"
  >,
  config: EngineConfig = ENGINE_CONFIG,
): ScheduleEvaluation {
  const weights = config.scheduler;
  const avail = normalizeAvailability(input.availability);
  const byKey = new Map(sessions.map((s) => [s.key, s]));
  const violations: string[] = [];
  const penalties: string[] = [];

  const daySessions: { session: SchedulerSession; slot: DaySlot }[][] =
    Array.from({ length: 7 }, () => []);
  const slotTaken = new Set<string>();

  for (const p of placements) {
    const session = byKey.get(p.key);
    if (!session) continue;
    const d = p.weekday - 1;
    if (d < 0 || d > 6) {
      violations.push(`${p.key} placed on invalid weekday ${p.weekday}.`);
      continue;
    }
    const dayAvail = avail[d]!;
    if (!dayAvail[p.slot]) {
      violations.push(
        `${session.label ?? p.key} placed in unavailable ${WEEKDAY_NAMES[d]} ${p.slot.toUpperCase()} slot.`,
      );
    }
    if (requiresGym(session) && !dayAvail.gym) {
      violations.push(
        `${session.label ?? p.key} requires gym access on ${WEEKDAY_NAMES[d]}.`,
      );
    }
    const slotKey = `${d}:${p.slot}`;
    if (slotTaken.has(slotKey)) {
      violations.push(
        `Two sessions placed in ${WEEKDAY_NAMES[d]} ${p.slot.toUpperCase()}.`,
      );
    }
    slotTaken.add(slotKey);
    daySessions[d]!.push({ session, slot: p.slot });
  }

  for (const pin of input.pinned ?? []) {
    const found = placements.find((p) => p.key === pin.key);
    if (!found || found.weekday !== pin.weekday) {
      violations.push(
        `${pin.key} must be placed on ${WEEKDAY_NAMES[pin.weekday - 1]}.`,
      );
    } else if (pin.slot && found.slot !== pin.slot) {
      violations.push(
        `${pin.key} must be placed in ${pin.slot.toUpperCase()}.`,
      );
    }
  }

  let hasEasyOrRestDay = false;
  for (let d = 0; d < 7; d++) {
    const list = daySessions[d]!;
    if (list.length > 2) {
      violations.push(`${WEEKDAY_NAMES[d]} has more than 2 sessions.`);
    }
    const seenMod = new Set<Modality>();
    for (const item of list) {
      if (seenMod.has(item.session.modality)) {
        violations.push(
          `${WEEKDAY_NAMES[d]} has more than one ${item.session.modality} session.`,
        );
      }
      seenMod.add(item.session.modality);
    }
    if (
      list.length === 0 ||
      (list.length === 1 && isEasySession(list[0]!.session))
    ) {
      hasEasyOrRestDay = true;
    }
  }
  if (!hasEasyOrRestDay) {
    violations.push(
      "At least one day per week must be rest or have at most one easy session.",
    );
  }

  // Soft scoring
  let score = 0;
  const recent = input.recentHistory ?? [];
  const sunHistory = recent.filter((r) => r.daysBeforeMonday === 1);
  const satHistory = recent.filter((r) => r.daysBeforeMonday === 2);

  const dayHasLegs = (d: number) =>
    d === -1
      ? sunHistory.some((r) => r.modality === "lift" && r.liftKind === "legs")
      : d >= 0 &&
        daySessions[d]!.some(
          (x) => x.session.modality === "lift" && x.session.liftKind === "legs",
        );

  const dayHasLongRun = (d: number) =>
    d === -1
      ? sunHistory.some(
          (r) =>
            r.modality === "run" &&
            (r.runKind === "long" || r.runKind === "race"),
        )
      : d >= 0 && daySessions[d]!.some((x) => isLongOrRaceRun(x.session));

  const dayHasPull = (d: number) =>
    d === -1
      ? sunHistory.some((r) => r.modality === "lift" && r.liftKind === "pull")
      : d >= 0 &&
        daySessions[d]!.some(
          (x) => x.session.modality === "lift" && x.session.liftKind === "pull",
        );

  const dayHasLiftKind = (d: number, kind: LiftKind) =>
    d === -1
      ? sunHistory.some((r) => r.modality === "lift" && r.liftKind === kind)
      : d >= 0 &&
        daySessions[d]!.some(
          (x) => x.session.modality === "lift" && x.session.liftKind === kind,
        );

  const keyFlags: boolean[] = [
    satHistory.some((r) => r.intent === "key"),
    sunHistory.some((r) => r.intent === "key"),
    ...daySessions.map((list) => list.some((x) => x.session.intent === "key")),
  ];

  const longRunDay = input.longRunDay ?? null;
  const liftFreeDay = input.liftFreeDay ?? null;
  const longRunBonus =
    longRunDay !== null
      ? Math.max(weights.preferredLongRunBonus, weights.mediumPenalty + 5)
      : weights.preferredLongRunBonus;

  for (let d = 0; d < 7; d++) {
    const list = daySessions[d]!;
    const lift = list.find((x) => x.session.modality === "lift");
    const run = list.find((x) => x.session.modality === "run");
    const climb = list.find((x) => x.session.modality === "climb");

    // 1. Quality or long run within 24h after Legs
    if (run && isQualityOrLongRun(run.session) && dayHasLegs(d - 1)) {
      score += weights.highPenalty;
      penalties.push(
        `${WEEKDAY_NAMES[d]}: ${run.session.runKind} run is the day after Legs.`,
      );
    }
    // 2. Legs day immediately after a long run
    if (lift && lift.session.liftKind === "legs" && dayHasLongRun(d - 1)) {
      score += weights.highPenalty;
      penalties.push(`${WEEKDAY_NAMES[d]}: Legs is the day after a long run.`);
    }
    // 3. Run and Legs on the same day
    if (run && lift && lift.session.liftKind === "legs") {
      if (
        run.session.runKind === "easy" &&
        run.slot === "am" &&
        lift.slot === "pm"
      ) {
        score += weights.lowPenalty;
        penalties.push(`${WEEKDAY_NAMES[d]}: easy AM run paired with Legs PM.`);
      } else {
        score += weights.mediumPenalty;
        penalties.push(`${WEEKDAY_NAMES[d]}: run paired with Legs.`);
      }
    }
    // 4. Limit climb on a Pull day or the day after one
    if (climb && climb.session.climbKind === "limit") {
      if (dayHasPull(d) || dayHasPull(d - 1)) {
        score += weights.highPenalty;
        penalties.push(
          `${WEEKDAY_NAMES[d]}: limit climb is on or right after a Pull day.`,
        );
      }
    }
    // 5. Volume climb on a Pull day
    if (climb && climb.session.climbKind === "volume" && dayHasPull(d)) {
      score += weights.mediumPenalty;
      penalties.push(`${WEEKDAY_NAMES[d]}: volume climb is on a Pull day.`);
    }
    // 6. Preferred long-run day bonus (default weekend: Sat or Sun)
    if (run && isLongOrRaceRun(run.session)) {
      const weekday = d + 1;
      const onPreferred =
        longRunDay !== null
          ? weekday === longRunDay
          : weekday === 6 || weekday === 7;
      if (onPreferred) {
        score -= longRunBonus;
      } else {
        penalties.push(
          `${WEEKDAY_NAMES[d]}: long run is off the preferred day.`,
        );
      }
    }
    // 7. Preferred lift-free day bonus
    if (liftFreeDay !== null && d + 1 === liftFreeDay) {
      if (!lift) {
        score -= weights.preferredLiftFreeBonus;
      } else {
        penalties.push(
          `${WEEKDAY_NAMES[d]}: lift placed on preferred lift-free day.`,
        );
      }
    }
    // 8. Same lift group on consecutive days
    if (
      lift &&
      lift.session.liftKind &&
      dayHasLiftKind(d - 1, lift.session.liftKind)
    ) {
      score += weights.sameLiftGroupConsecutive;
      penalties.push(
        `${WEEKDAY_NAMES[d]}: back-to-back ${lift.session.liftKind} lift days.`,
      );
    }
    // 9. Slot-order tie-breaker on double days
    if (list.length === 2) {
      const am = list.find((x) => x.slot === "am");
      const pm = list.find((x) => x.slot === "pm");
      if (am && pm) {
        if (am.session.modality === "lift" && pm.session.modality === "run") {
          score += 1;
        } else if (
          am.session.intent !== "key" &&
          pm.session.intent === "key" &&
          !(
            am.session.modality === "run" &&
            am.session.runKind === "easy" &&
            pm.session.modality === "lift" &&
            pm.session.liftKind === "legs"
          )
        ) {
          score += 1;
        }
      }
    }
  }

  // 10. Consecutive key days
  for (let i = 2; i < 9; i++) {
    if (keyFlags[i] && keyFlags[i - 1]) {
      if (keyFlags[i - 2]) {
        score += weights.highPenalty;
        penalties.push(`${WEEKDAY_NAMES[i - 2]}: third key day in a row.`);
      } else {
        score += weights.mediumPenalty;
        penalties.push(`${WEEKDAY_NAMES[i - 2]}: consecutive key days.`);
      }
    }
  }

  return {
    feasible: violations.length === 0,
    violations,
    score,
    penalties,
  };
}

/**
 * Generates a crisp one-line explanation for a scheduled session (SPEC §5.4),
 * e.g. "Tuesday AM: easy run is 36 hours before Legs."
 */
function explainSession(
  session: SchedulerSession,
  weekday: number,
  slot: DaySlot,
  all: readonly { session: SchedulerSession; weekday: number; slot: DaySlot }[],
  input: Pick<SchedulerInput, "longRunDay" | "liftFreeDay" | "pinned">,
): string {
  const dayName = WEEKDAY_NAMES[weekday - 1]!;
  const slotLabel = slot.toUpperCase();
  const prefix = `${dayName} ${slotLabel}`;
  const label = session.label ?? session.key;

  const isPinned = (input.pinned ?? []).some((p) => p.key === session.key);
  if (isPinned) {
    return `${prefix}: ${label} pinned to ${dayName}.`;
  }

  const sameDayOther = all.find(
    (x) => x.weekday === weekday && x.session.key !== session.key,
  );
  const legsDays = all.filter(
    (x) => x.session.modality === "lift" && x.session.liftKind === "legs",
  );
  const pullDays = all.filter(
    (x) => x.session.modality === "lift" && x.session.liftKind === "pull",
  );

  if (session.modality === "run") {
    if (isLongOrRaceRun(session)) {
      const longRunDay = input.longRunDay ?? null;
      const onPreferred =
        longRunDay !== null
          ? weekday === longRunDay
          : weekday === 6 || weekday === 7;
      const legsAfter = legsDays.some((l) => l.weekday === weekday + 1);
      const legsBefore = legsDays.some((l) => l.weekday === weekday - 1);
      if (onPreferred && !legsBefore && !legsAfter) {
        return longRunDay !== null
          ? `${prefix}: preferred ${dayName} long run, clear of Legs.`
          : `${prefix}: weekend long run, clear of Legs.`;
      }
      if (!legsBefore && !legsAfter) {
        return `${prefix}: long run spaced clear of Legs.`;
      }
      return `${prefix}: long run placed to fit availability.`;
    }
    if (session.runKind === "quality") {
      const legsBefore = legsDays.some((l) => l.weekday === weekday - 1);
      const legsSame = legsDays.some((l) => l.weekday === weekday);
      if (!legsBefore && !legsSame) {
        return `${prefix}: quality run is 24+ hours clear of Legs.`;
      }
      return `${prefix}: quality run placed to fit availability.`;
    }
    // Easy run
    const nextLegs = legsDays
      .filter((l) => l.weekday > weekday)
      .sort((a, b) => a.weekday - b.weekday)[0];
    if (sameDayOther?.session.liftKind === "legs") {
      return slot === "am" && sameDayOther.slot === "pm"
        ? `${prefix}: easy run in AM ahead of PM Legs.`
        : `${prefix}: easy run paired with Legs to fit availability.`;
    }
    if (nextLegs) {
      const hours =
        (nextLegs.weekday - weekday) * 24 +
        (nextLegs.slot === "pm" ? 12 : 0) -
        (slot === "pm" ? 12 : 0);
      return `${prefix}: easy run is ${hours} hours before Legs.`;
    }
    return `${prefix}: easy run spaced away from heavy lower-body work.`;
  }

  if (session.modality === "climb") {
    const pullSame = pullDays.some((p) => p.weekday === weekday);
    const pullPrev = pullDays.some((p) => p.weekday === weekday - 1);
    if (session.climbKind === "limit") {
      if (!pullSame && !pullPrev) {
        return `${prefix}: limit climb is clear of Pull days.`;
      }
      return `${prefix}: limit climb placed to fit gym availability.`;
    }
    if (!pullSame) {
      return `${prefix}: volume climb is clear of Pull days.`;
    }
    return `${prefix}: volume climb paired with Pull to fit gym availability.`;
  }

  // Lift session
  if (session.liftKind === "legs") {
    const runConflict = all.some(
      (x) =>
        x.session.modality === "run" &&
        ((isQualityOrLongRun(x.session) && x.weekday === weekday + 1) ||
          (isLongOrRaceRun(x.session) && x.weekday === weekday - 1)),
    );
    if (!runConflict) {
      return session.intent === "key"
        ? `${prefix}: ${label} is clear of quality and long runs.`
        : `${prefix}: ${label} recovery lift spaced from hard runs.`;
    }
    return `${prefix}: ${label} placed to fit availability.`;
  }
  if (session.liftKind === "pull") {
    const limitConflict = all.some(
      (x) =>
        x.session.modality === "climb" &&
        x.session.climbKind === "limit" &&
        (x.weekday === weekday || x.weekday === weekday + 1),
    );
    return limitConflict
      ? `${prefix}: ${label} placed to fit availability.`
      : `${prefix}: ${label} is clear of limit climbing.`;
  }
  return sameDayOther
    ? `${prefix}: ${label} paired with ${sameDayOther.session.label ?? sameDayOther.session.key}.`
    : `${prefix}: ${label} on an open lifting day.`;
}

function orderSessions(
  sessions: readonly SchedulerSession[],
  pinnedKeys: ReadonlySet<string>,
): SchedulerSession[] {
  const priority = (s: SchedulerSession): number => {
    if (pinnedKeys.has(s.key)) return 0;
    if (isLongOrRaceRun(s)) return 1;
    if (s.modality === "lift" && s.liftKind === "legs" && s.intent === "key")
      return 2;
    if (s.modality === "run" && s.runKind === "quality") return 3;
    if (s.modality === "climb" && s.climbKind === "limit") return 4;
    if (s.modality === "lift" && s.liftKind === "legs") return 5;
    if (s.modality === "lift" && s.liftKind === "pull") return 6;
    if (s.modality === "climb") return 7;
    if (s.modality === "lift") return 8;
    return 9;
  };
  return [...sessions].sort(
    (a, b) => priority(a) - priority(b) || a.key.localeCompare(b.key),
  );
}

function isDistinctSchedule(
  aWeekdays: readonly number[],
  bWeekdays: readonly number[],
  isKey: readonly boolean[],
): boolean {
  let diffDays = 0;
  for (let i = 0; i < aWeekdays.length; i++) {
    if (aWeekdays[i] !== bWeekdays[i]) {
      if (isKey[i]) return true;
      diffDays++;
      if (diffDays >= 2) return true;
    }
  }
  return false;
}

type RawCandidate = {
  weekdays: number[]; // 0..6 indexed by ordered session index
  slots: DaySlot[];
  shiftedScore: number;
};

/**
 * Pure, deterministic weekly scheduler (SPEC §5.4).
 *
 * Searches weekday assignments with exact O(1) optimal slot pairing per day
 * (eliminating AM/PM symmetry blowup), using branch-and-bound pruning with a
 * deterministic node budget and beam-search fallback. Returns the best plan
 * plus up to 2 distinct alternates with a one-line explanation per session.
 */
export function scheduleWeek(input: SchedulerInput): ScheduleResult {
  const config = input.config ?? ENGINE_CONFIG;
  const weights = config.scheduler;
  const avail = normalizeAvailability(input.availability);

  if (input.sessions.length === 0) {
    const empty: ScheduleCandidate = {
      placements: [],
      score: 0,
      penalties: [],
    };
    return {
      best: empty,
      alternates: [],
      usedBeamFallback: false,
      nodesVisited: 0,
    };
  }

  const pinMap = new Map((input.pinned ?? []).map((p) => [p.key, p]));
  const ordered = orderSessions(input.sessions, new Set(pinMap.keys()));
  const n = ordered.length;
  const isKey = ordered.map((s) => s.intent === "key");
  const isEasy = ordered.map((s) => isEasySession(s));
  const modBits = ordered.map((s) => MODALITY_BIT[s.modality]);
  const pinSlots = ordered.map((s) => pinMap.get(s.key)?.slot);

  const recent = input.recentHistory ?? [];
  const sunHistory = recent.filter((r) => r.daysBeforeMonday === 1);
  const satHistory = recent.filter((r) => r.daysBeforeMonday === 2);
  const histSatKey = satHistory.some((r) => r.intent === "key");
  const histSunKey = sunHistory.some((r) => r.intent === "key");
  const histSunLegs = sunHistory.some(
    (r) => r.modality === "lift" && r.liftKind === "legs",
  );
  const histSunLong = sunHistory.some(
    (r) =>
      r.modality === "run" && (r.runKind === "long" || r.runKind === "race"),
  );
  const histSunPull = sunHistory.some(
    (r) => r.modality === "lift" && r.liftKind === "pull",
  );
  const histSunLiftKinds = new Set<LiftKind>(
    sunHistory
      .filter((r): r is RecentSession & { liftKind: LiftKind } =>
        Boolean(r.modality === "lift" && r.liftKind),
      )
      .map((r) => r.liftKind),
  );

  const longRunDay = input.longRunDay ?? null;
  const liftFreeDay = input.liftFreeDay ?? null;
  const longRunBonus =
    longRunDay !== null
      ? Math.max(weights.preferredLongRunBonus, weights.mediumPenalty + 5)
      : weights.preferredLongRunBonus;
  const maxPool = 1 + Math.max(0, weights.alternates);

  // Max sessions allowed per day given availability
  const dayCap = avail.map((d) => (d.am ? 1 : 0) + (d.pm ? 1 : 0));

  // Suffix counts of remaining lifts / runs / climbs for quick feasibility pruning
  const remLifts = new Int8Array(n + 1);
  const remRuns = new Int8Array(n + 1);
  const remClimbs = new Int8Array(n + 1);
  for (let i = n - 1; i >= 0; i--) {
    remLifts[i] = remLifts[i + 1]! + (ordered[i]!.modality === "lift" ? 1 : 0);
    remRuns[i] = remRuns[i + 1]! + (ordered[i]!.modality === "run" ? 1 : 0);
    remClimbs[i] =
      remClimbs[i + 1]! + (ordered[i]!.modality === "climb" ? 1 : 0);
  }

  // Valid weekdays 0..6 for each session
  const validDaysFor: number[][] = ordered.map((s) => {
    const pin = pinMap.get(s.key);
    const days: number[] = [];
    for (let d = 0; d < 7; d++) {
      if (pin && pin.weekday !== d + 1) continue;
      const da = avail[d]!;
      if (dayCap[d]! === 0) continue;
      if (pin?.slot && !da[pin.slot]) continue;
      if (requiresGym(s) && !da.gym) continue;
      days.push(d);
    }
    return days;
  });

  const placedDay = new Int8Array(n).fill(-1);
  const dayCount = new Int8Array(7);
  const dayFirstIdx = new Int8Array(7).fill(-1);
  const dayModMask = new Int8Array(7);
  const dayEasyOnly = new Uint8Array(7).fill(1);
  const keyDayCount = new Int8Array(7);
  const keyFlags: boolean[] = [
    histSatKey,
    histSunKey,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ];
  let currentKeyPenalty = 0;

  function deltaForDay(idx: number, d: number): number | null {
    const s = ordered[idx]!;
    let delta = 0;

    // Validate slot pairing when a 2nd session joins day d
    if (dayCount[d] === 1) {
      const firstIdx = dayFirstIdx[d]!;
      const paired = bestSlotsForDay(
        [ordered[firstIdx]!, s],
        avail[d]!,
        [pinSlots[firstIdx], pinSlots[idx]],
        weights,
      );
      if (!paired) return null;
      delta += paired.extraPenalty;
    }

    if (isLongOrRaceRun(s)) {
      const weekday = d + 1;
      const onPreferred =
        longRunDay !== null
          ? weekday === longRunDay
          : weekday === 6 || weekday === 7;
      if (!onPreferred) delta += longRunBonus;
    }

    if (
      liftFreeDay !== null &&
      s.modality === "lift" &&
      d + 1 === liftFreeDay
    ) {
      delta += weights.preferredLiftFreeBonus;
    }

    if (d === 0) {
      if (isQualityOrLongRun(s) && histSunLegs) delta += weights.highPenalty;
      if (s.modality === "lift" && s.liftKind === "legs" && histSunLong)
        delta += weights.highPenalty;
      if (s.modality === "climb" && s.climbKind === "limit" && histSunPull)
        delta += weights.highPenalty;
      if (
        s.modality === "lift" &&
        s.liftKind &&
        histSunLiftKinds.has(s.liftKind)
      )
        delta += weights.sameLiftGroupConsecutive;
    }

    for (let j = 0; j < idx; j++) {
      const od = placedDay[j]!;
      const other = ordered[j]!;
      if (od === d) {
        if (
          (s.modality === "climb" &&
            s.climbKind === "limit" &&
            other.modality === "lift" &&
            other.liftKind === "pull") ||
          (other.modality === "climb" &&
            other.climbKind === "limit" &&
            s.modality === "lift" &&
            s.liftKind === "pull")
        ) {
          delta += weights.highPenalty;
        }
        if (
          (s.modality === "climb" &&
            s.climbKind === "volume" &&
            other.modality === "lift" &&
            other.liftKind === "pull") ||
          (other.modality === "climb" &&
            other.climbKind === "volume" &&
            s.modality === "lift" &&
            s.liftKind === "pull")
        ) {
          delta += weights.mediumPenalty;
        }
      } else if (od === d - 1) {
        if (
          isQualityOrLongRun(s) &&
          other.modality === "lift" &&
          other.liftKind === "legs"
        )
          delta += weights.highPenalty;
        if (
          s.modality === "lift" &&
          s.liftKind === "legs" &&
          isLongOrRaceRun(other)
        )
          delta += weights.highPenalty;
        if (
          s.modality === "climb" &&
          s.climbKind === "limit" &&
          other.modality === "lift" &&
          other.liftKind === "pull"
        )
          delta += weights.highPenalty;
        if (
          s.modality === "lift" &&
          other.modality === "lift" &&
          s.liftKind &&
          s.liftKind === other.liftKind
        )
          delta += weights.sameLiftGroupConsecutive;
      } else if (od === d + 1) {
        if (
          isQualityOrLongRun(other) &&
          s.modality === "lift" &&
          s.liftKind === "legs"
        )
          delta += weights.highPenalty;
        if (
          other.modality === "lift" &&
          other.liftKind === "legs" &&
          isLongOrRaceRun(s)
        )
          delta += weights.highPenalty;
        if (
          other.modality === "climb" &&
          other.climbKind === "limit" &&
          s.modality === "lift" &&
          s.liftKind === "pull"
        )
          delta += weights.highPenalty;
        if (
          s.modality === "lift" &&
          other.modality === "lift" &&
          s.liftKind &&
          s.liftKind === other.liftKind
        )
          delta += weights.sameLiftGroupConsecutive;
      }
    }

    if (isKey[idx] && keyDayCount[d] === 0) {
      keyFlags[d + 2] = true;
      const nextKeyPenalty = keyStreakPenalty(
        keyFlags,
        weights.mediumPenalty,
        weights.highPenalty,
      );
      keyFlags[d + 2] = false;
      delta += nextKeyPenalty - currentKeyPenalty;
    }

    return delta;
  }

  function assignSlots(weekdays: readonly number[]): DaySlot[] | null {
    const slots = Array<DaySlot>(n).fill("am");
    const byDay: number[][] = Array.from({ length: 7 }, () => []);
    for (let i = 0; i < n; i++) byDay[weekdays[i]!]!.push(i);
    for (let d = 0; d < 7; d++) {
      const idxs = byDay[d]!;
      if (idxs.length === 0) continue;
      const res = bestSlotsForDay(
        idxs.map((i) => ordered[i]!),
        avail[d]!,
        idxs.map((i) => pinSlots[i]),
        weights,
      );
      if (!res) return null;
      idxs.forEach((i, k) => {
        slots[i] = res.slots[k]!;
      });
    }
    return slots;
  }

  const pool: RawCandidate[] = [];
  let cutoff = Number.POSITIVE_INFINITY;

  function recordCandidate(weekdays: number[], shiftedScore: number) {
    const slots = assignSlots(weekdays);
    if (!slots) return;
    for (let i = 0; i < pool.length; i++) {
      if (!isDistinctSchedule(pool[i]!.weekdays, weekdays, isKey)) {
        if (shiftedScore < pool[i]!.shiftedScore) {
          pool[i] = { weekdays: [...weekdays], slots, shiftedScore };
          pool.sort((a, b) => a.shiftedScore - b.shiftedScore);
          if (pool.length === maxPool) {
            cutoff = pool[maxPool - 1]!.shiftedScore;
          }
        }
        return;
      }
    }
    if (pool.length < maxPool) {
      pool.push({ weekdays: [...weekdays], slots, shiftedScore });
      pool.sort((a, b) => a.shiftedScore - b.shiftedScore);
      if (pool.length === maxPool) {
        cutoff = pool[maxPool - 1]!.shiftedScore;
      }
    } else if (shiftedScore < pool[maxPool - 1]!.shiftedScore) {
      pool[maxPool - 1] = { weekdays: [...weekdays], slots, shiftedScore };
      pool.sort((a, b) => a.shiftedScore - b.shiftedScore);
      cutoff = pool[maxPool - 1]!.shiftedScore;
    }
  }

  let nodesVisited = 0;
  let budgetExceeded = false;
  const maxNodes = Math.max(1, weights.maxNodes);

  function dfs(idx: number, score: number) {
    if (budgetExceeded) return;
    if (idx === n) {
      let hasEasyDay = false;
      for (let d = 0; d < 7; d++) {
        if (dayEasyOnly[d]) {
          hasEasyDay = true;
          break;
        }
      }
      if (!hasEasyDay) return;
      recordCandidate(Array.from(placedDay), score);
      return;
    }

    let easyDaysPossible = 0;
    let openLiftDays = 0;
    let openRunDays = 0;
    let openClimbDays = 0;
    for (let d = 0; d < 7; d++) {
      if (dayEasyOnly[d]) easyDaysPossible++;
      if (dayCount[d]! < dayCap[d]!) {
        if ((dayModMask[d]! & 1) === 0) openLiftDays++;
        if ((dayModMask[d]! & 2) === 0) openRunDays++;
        if ((dayModMask[d]! & 4) === 0 && avail[d]!.gym) openClimbDays++;
      }
    }
    if (easyDaysPossible === 0) return;
    if (
      openLiftDays < remLifts[idx]! ||
      openRunDays < remRuns[idx]! ||
      openClimbDays < remClimbs[idx]!
    ) {
      return;
    }

    const modBit = modBits[idx]!;
    const candidates: { day: number; delta: number }[] = [];
    for (const d of validDaysFor[idx]!) {
      if (dayCount[d]! >= dayCap[d]!) continue;
      if (dayModMask[d]! & modBit) continue;
      const delta = deltaForDay(idx, d);
      if (delta === null) continue;
      if (score + delta > cutoff) continue;
      candidates.push({ day: d, delta });
    }
    candidates.sort((a, b) => a.delta - b.delta || a.day - b.day);

    for (const c of candidates) {
      if (score + c.delta > cutoff) break;
      nodesVisited++;
      if (nodesVisited > maxNodes) {
        budgetExceeded = true;
        return;
      }

      const d = c.day;
      const prevEasy = dayEasyOnly[d]!;
      const prevFirst = dayFirstIdx[d]!;
      const prevKeyPenalty = currentKeyPenalty;

      placedDay[idx] = d;
      if (dayCount[d] === 0) dayFirstIdx[d] = idx;
      dayCount[d] = dayCount[d]! + 1;
      dayModMask[d] = dayModMask[d]! | modBit;
      dayEasyOnly[d] = dayCount[d] === 1 && isEasy[idx] ? 1 : 0;
      if (isKey[idx]) {
        keyDayCount[d] = keyDayCount[d]! + 1;
        if (keyDayCount[d] === 1) {
          keyFlags[d + 2] = true;
          currentKeyPenalty = keyStreakPenalty(
            keyFlags,
            weights.mediumPenalty,
            weights.highPenalty,
          );
        }
      }

      dfs(idx + 1, score + c.delta);

      if (isKey[idx]) {
        keyDayCount[d] = keyDayCount[d]! - 1;
        if (keyDayCount[d] === 0) {
          keyFlags[d + 2] = false;
          currentKeyPenalty = prevKeyPenalty;
        }
      }
      dayEasyOnly[d] = prevEasy;
      dayModMask[d] = dayModMask[d] & ~modBit;
      dayCount[d] = dayCount[d] - 1;
      dayFirstIdx[d] = prevFirst;
      placedDay[idx] = -1;

      if (budgetExceeded) return;
      if (pool.length === maxPool && cutoff === 0) return;
    }
  }

  dfs(0, 0);

  let usedBeamFallback = false;
  if (budgetExceeded || pool.length === 0) {
    usedBeamFallback = true;
    runBeamSearch(
      ordered,
      validDaysFor,
      avail,
      dayCap,
      pinSlots,
      isKey,
      isEasy,
      modBits,
      {
        longRunDay,
        liftFreeDay,
        longRunBonus,
        histSatKey,
        histSunKey,
        histSunLegs,
        histSunLong,
        histSunPull,
        histSunLiftKinds,
      },
      weights,
      recordCandidate,
    );
  }

  // Last-resort graceful fallback if tight availability prevents satisfying all hard constraints
  // (e.g. no day can remain rest/single-easy): still respect availability, gym, and modality limits first.
  if (pool.length === 0) {
    const fallbackDays: number[] = [];
    const fallbackSlots: DaySlot[] = [];
    const used = new Set<string>();
    const modUsed = Array.from({ length: 7 }, () => new Set<Modality>());
    for (let i = 0; i < n; i++) {
      const s = ordered[i]!;
      const pin = pinMap.get(s.key);
      const tryPick = (
        requireAvail: boolean,
        requireGym: boolean,
        requireDistinctMod: boolean,
      ): { d: number; sl: DaySlot } | null => {
        for (let d = 0; d < 7; d++) {
          if (pin && pin.weekday !== d + 1) continue;
          if (requireDistinctMod && modUsed[d]!.has(s.modality)) continue;
          if (requireGym && requiresGym(s) && !avail[d]!.gym) continue;
          for (const sl of ["am", "pm"] as const) {
            if (pin?.slot && pin.slot !== sl) continue;
            if (requireAvail && !avail[d]![sl]) continue;
            if (!used.has(`${d}:${sl}`)) return { d, sl };
          }
        }
        return null;
      };
      const picked =
        tryPick(true, true, true) ??
        tryPick(true, true, false) ??
        tryPick(true, false, true) ??
        tryPick(true, false, false) ??
        tryPick(false, false, true) ??
        tryPick(false, false, false) ?? {
          d: pin ? pin.weekday - 1 : i % 7,
          sl: pin?.slot ?? ("am" as DaySlot),
        };
      used.add(`${picked.d}:${picked.sl}`);
      modUsed[picked.d]!.add(s.modality);
      fallbackDays.push(picked.d);
      fallbackSlots.push(picked.sl);
    }
    pool.push({
      weekdays: fallbackDays,
      slots: fallbackSlots,
      shiftedScore: 0,
    });
  }

  const buildCandidate = (raw: RawCandidate): ScheduleCandidate => {
    const placedAll = ordered.map((session, i) => ({
      session,
      weekday: raw.weekdays[i]! + 1,
      slot: raw.slots[i]!,
    }));
    placedAll.sort(
      (a, b) =>
        a.weekday - b.weekday || SLOT_INDEX[a.slot] - SLOT_INDEX[b.slot],
    );
    const placements: ScheduledSession[] = placedAll.map((p) => ({
      key: p.session.key,
      weekday: p.weekday,
      slot: p.slot,
      explanation: explainSession(
        p.session,
        p.weekday,
        p.slot,
        placedAll,
        input,
      ),
    }));
    const evaluation = evaluateSchedule(ordered, placements, input, config);
    return {
      placements,
      score: evaluation.score,
      penalties: evaluation.penalties,
    };
  };

  const built = pool.map(buildCandidate).sort((a, b) => a.score - b.score);
  return {
    best: built[0]!,
    alternates: built.slice(1, 1 + weights.alternates),
    usedBeamFallback,
    nodesVisited,
  };
}

type BeamState = {
  weekdays: number[];
  dayCount: number[];
  dayFirstIdx: number[];
  dayModMask: number[];
  dayEasyOnly: number[];
  keyDayCount: number[];
  shiftedScore: number;
};

function runBeamSearch(
  ordered: readonly SchedulerSession[],
  validDaysFor: readonly number[][],
  avail: readonly DayAvailability[],
  dayCap: readonly number[],
  pinSlots: readonly (DaySlot | undefined)[],
  isKey: readonly boolean[],
  isEasy: readonly boolean[],
  modBits: readonly number[],
  ctx: {
    longRunDay: number | null;
    liftFreeDay: number | null;
    longRunBonus: number;
    histSatKey: boolean;
    histSunKey: boolean;
    histSunLegs: boolean;
    histSunLong: boolean;
    histSunPull: boolean;
    histSunLiftKinds: ReadonlySet<LiftKind>;
  },
  weights: EngineConfig["scheduler"],
  recordCandidate: (weekdays: number[], shiftedScore: number) => void,
) {
  const n = ordered.length;
  const beamWidth = Math.max(8, weights.beamWidth);
  let beam: BeamState[] = [
    {
      weekdays: [],
      dayCount: [0, 0, 0, 0, 0, 0, 0],
      dayFirstIdx: [-1, -1, -1, -1, -1, -1, -1],
      dayModMask: [0, 0, 0, 0, 0, 0, 0],
      dayEasyOnly: [1, 1, 1, 1, 1, 1, 1],
      keyDayCount: [0, 0, 0, 0, 0, 0, 0],
      shiftedScore: 0,
    },
  ];

  for (let idx = 0; idx < n; idx++) {
    const s = ordered[idx]!;
    const modBit = modBits[idx]!;
    const nextBeam: BeamState[] = [];

    for (const state of beam) {
      const prevFlags = [
        ctx.histSatKey,
        ctx.histSunKey,
        ...state.keyDayCount.map((c) => c > 0),
      ];
      const prevKeyPen = keyStreakPenalty(
        prevFlags,
        weights.mediumPenalty,
        weights.highPenalty,
      );

      for (const d of validDaysFor[idx]!) {
        if (state.dayCount[d]! >= dayCap[d]!) continue;
        if (state.dayModMask[d]! & modBit) continue;

        let delta = 0;
        if (state.dayCount[d] === 1) {
          const firstIdx = state.dayFirstIdx[d]!;
          const paired = bestSlotsForDay(
            [ordered[firstIdx]!, s],
            avail[d]!,
            [pinSlots[firstIdx], pinSlots[idx]],
            weights,
          );
          if (!paired) continue;
          delta += paired.extraPenalty;
        }
        if (isLongOrRaceRun(s)) {
          const weekday = d + 1;
          const onPref =
            ctx.longRunDay !== null
              ? weekday === ctx.longRunDay
              : weekday === 6 || weekday === 7;
          if (!onPref) delta += ctx.longRunBonus;
        }
        if (
          ctx.liftFreeDay !== null &&
          s.modality === "lift" &&
          d + 1 === ctx.liftFreeDay
        ) {
          delta += weights.preferredLiftFreeBonus;
        }
        if (d === 0) {
          if (isQualityOrLongRun(s) && ctx.histSunLegs)
            delta += weights.highPenalty;
          if (s.modality === "lift" && s.liftKind === "legs" && ctx.histSunLong)
            delta += weights.highPenalty;
          if (
            s.modality === "climb" &&
            s.climbKind === "limit" &&
            ctx.histSunPull
          )
            delta += weights.highPenalty;
          if (
            s.modality === "lift" &&
            s.liftKind &&
            ctx.histSunLiftKinds.has(s.liftKind)
          ) {
            delta += weights.sameLiftGroupConsecutive;
          }
        }
        for (let j = 0; j < idx; j++) {
          const od = state.weekdays[j]!;
          const other = ordered[j]!;
          if (od === d) {
            if (
              (s.modality === "climb" &&
                s.climbKind === "limit" &&
                other.modality === "lift" &&
                other.liftKind === "pull") ||
              (other.modality === "climb" &&
                other.climbKind === "limit" &&
                s.modality === "lift" &&
                s.liftKind === "pull")
            )
              delta += weights.highPenalty;
            if (
              (s.modality === "climb" &&
                s.climbKind === "volume" &&
                other.modality === "lift" &&
                other.liftKind === "pull") ||
              (other.modality === "climb" &&
                other.climbKind === "volume" &&
                s.modality === "lift" &&
                s.liftKind === "pull")
            )
              delta += weights.mediumPenalty;
          } else if (od === d - 1) {
            if (
              isQualityOrLongRun(s) &&
              other.modality === "lift" &&
              other.liftKind === "legs"
            )
              delta += weights.highPenalty;
            if (
              s.modality === "lift" &&
              s.liftKind === "legs" &&
              isLongOrRaceRun(other)
            )
              delta += weights.highPenalty;
            if (
              s.modality === "climb" &&
              s.climbKind === "limit" &&
              other.modality === "lift" &&
              other.liftKind === "pull"
            )
              delta += weights.highPenalty;
            if (
              s.modality === "lift" &&
              other.modality === "lift" &&
              s.liftKind &&
              s.liftKind === other.liftKind
            )
              delta += weights.sameLiftGroupConsecutive;
          } else if (od === d + 1) {
            if (
              isQualityOrLongRun(other) &&
              s.modality === "lift" &&
              s.liftKind === "legs"
            )
              delta += weights.highPenalty;
            if (
              other.modality === "lift" &&
              other.liftKind === "legs" &&
              isLongOrRaceRun(s)
            )
              delta += weights.highPenalty;
            if (
              other.modality === "climb" &&
              other.climbKind === "limit" &&
              s.modality === "lift" &&
              s.liftKind === "pull"
            )
              delta += weights.highPenalty;
            if (
              s.modality === "lift" &&
              other.modality === "lift" &&
              s.liftKind &&
              s.liftKind === other.liftKind
            )
              delta += weights.sameLiftGroupConsecutive;
          }
        }

        const nextKeyCount = [...state.keyDayCount];
        if (isKey[idx]) {
          nextKeyCount[d] = nextKeyCount[d]! + 1;
          if (state.keyDayCount[d] === 0) {
            const nextFlags = [...prevFlags];
            nextFlags[d + 2] = true;
            delta +=
              keyStreakPenalty(
                nextFlags,
                weights.mediumPenalty,
                weights.highPenalty,
              ) - prevKeyPen;
          }
        }

        const nextDayCount = [...state.dayCount];
        nextDayCount[d] = nextDayCount[d]! + 1;
        const nextEasyOnly = [...state.dayEasyOnly];
        nextEasyOnly[d] = nextDayCount[d] === 1 && isEasy[idx] ? 1 : 0;
        if (!nextEasyOnly.some((v) => v === 1)) continue;

        const nextFirst = [...state.dayFirstIdx];
        if (state.dayCount[d] === 0) nextFirst[d] = idx;
        const nextModMask = [...state.dayModMask];
        nextModMask[d] = nextModMask[d]! | modBit;

        nextBeam.push({
          weekdays: [...state.weekdays, d],
          dayCount: nextDayCount,
          dayFirstIdx: nextFirst,
          dayModMask: nextModMask,
          dayEasyOnly: nextEasyOnly,
          keyDayCount: nextKeyCount,
          shiftedScore: state.shiftedScore + delta,
        });
      }
    }

    nextBeam.sort((a, b) => a.shiftedScore - b.shiftedScore);
    beam = nextBeam.slice(0, beamWidth);
    if (beam.length === 0) break;
  }

  for (const state of beam) {
    if (state.weekdays.length === n && state.dayEasyOnly.some((v) => v === 1)) {
      recordCandidate(state.weekdays, state.shiftedScore);
    }
  }
}
