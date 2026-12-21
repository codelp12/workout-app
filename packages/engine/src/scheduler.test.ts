import { describe, expect, it } from "vitest";
import {
  DEFAULT_AVAILABILITY,
  type DayAvailability,
} from "@workout-app/shared";
import { ENGINE_CONFIG } from "./config.js";
import {
  evaluateSchedule,
  scheduleWeek,
  type SchedulerSession,
} from "./scheduler.js";

const FULL_WEEK_SESSIONS: readonly SchedulerSession[] = [
  {
    key: "push_a",
    modality: "lift",
    liftKind: "push",
    intent: "support",
    intensityClass: "heavy",
    label: "Push A",
  },
  {
    key: "pull_a",
    modality: "lift",
    liftKind: "pull",
    intent: "support",
    intensityClass: "moderate",
    label: "Pull A",
  },
  {
    key: "legs_a",
    modality: "lift",
    liftKind: "legs",
    intent: "key",
    intensityClass: "heavy",
    label: "Legs A",
  },
  {
    key: "push_b",
    modality: "lift",
    liftKind: "push",
    intent: "support",
    intensityClass: "moderate",
    label: "Push B",
  },
  {
    key: "pull_b",
    modality: "lift",
    liftKind: "pull",
    intent: "support",
    intensityClass: "moderate",
    label: "Pull B",
  },
  {
    key: "legs_b",
    modality: "lift",
    liftKind: "legs",
    intent: "recovery",
    intensityClass: "light",
    label: "Legs B",
  },
  {
    key: "easy",
    modality: "run",
    runKind: "easy",
    intent: "support",
    intensityClass: "light",
    label: "easy run",
  },
  {
    key: "quality",
    modality: "run",
    runKind: "quality",
    intent: "key",
    intensityClass: "heavy",
    label: "quality run",
  },
  {
    key: "long",
    modality: "run",
    runKind: "long",
    intent: "key",
    intensityClass: "heavy",
    label: "long run",
  },
  {
    key: "limit",
    modality: "climb",
    climbKind: "limit",
    intent: "key",
    intensityClass: "heavy",
    requiresGym: true,
    label: "limit climb",
  },
  {
    key: "volume",
    modality: "climb",
    climbKind: "volume",
    intent: "support",
    intensityClass: "moderate",
    requiresGym: true,
    label: "volume climb",
  },
];

describe("scheduleWeek", () => {
  it("places all 11 sessions, satisfies every hard constraint, and avoids all soft penalties on full availability", () => {
    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });

    expect(result.best.placements).toHaveLength(11);
    const evaluation = evaluateSchedule(
      FULL_WEEK_SESSIONS,
      result.best.placements,
      { availability: DEFAULT_AVAILABILITY },
    );
    expect(evaluation.feasible).toBe(true);
    expect(evaluation.violations).toEqual([]);
    expect(result.best.penalties).toEqual([]);
    // Long run placed on weekend earns the preferredLongRunBonus
    expect(result.best.score).toBeLessThanOrEqual(
      -ENGINE_CONFIG.scheduler.preferredLongRunBonus + 1,
    );

    const longPlacement = result.best.placements.find((p) => p.key === "long");
    expect(longPlacement?.weekday).toBeGreaterThanOrEqual(6);
  });

  it("returns best plan plus 2 distinct alternates with a one-line explanation per session", () => {
    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });

    expect(result.alternates).toHaveLength(2);
    for (const candidate of [result.best, ...result.alternates]) {
      expect(candidate.placements).toHaveLength(11);
      const evaluation = evaluateSchedule(
        FULL_WEEK_SESSIONS,
        candidate.placements,
        { availability: DEFAULT_AVAILABILITY },
      );
      expect(evaluation.feasible).toBe(true);
      for (const p of candidate.placements) {
        expect(p.explanation.length).toBeGreaterThan(10);
        expect(p.explanation).not.toContain("\n");
      }
    }

    // Best and alternates must have distinct weekday layouts
    const signature = (c: typeof result.best) =>
      c.placements
        .map((p) => `${p.key}:${p.weekday}`)
        .sort()
        .join(",");
    expect(
      new Set([result.best, ...result.alternates].map(signature)).size,
    ).toBe(3);
  });

  it("respects availability slots and gym-only days for climbing", () => {
    const availability: DayAvailability[] = [
      { weekday: 1, am: true, pm: false, gym: false },
      { weekday: 2, am: true, pm: true, gym: true },
      { weekday: 3, am: false, pm: true, gym: false },
      { weekday: 4, am: true, pm: true, gym: false },
      { weekday: 5, am: true, pm: true, gym: true },
      { weekday: 6, am: true, pm: true, gym: false },
      { weekday: 7, am: true, pm: true, gym: false },
    ];

    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability,
    });

    const evaluation = evaluateSchedule(
      FULL_WEEK_SESSIONS,
      result.best.placements,
      { availability },
    );
    expect(evaluation.feasible).toBe(true);

    // Climbs must only be on Tue (2) and Fri (5) where gym: true
    const climbs = result.best.placements.filter(
      (p) => p.key === "limit" || p.key === "volume",
    );
    expect(climbs.map((c) => c.weekday).sort()).toEqual([2, 5]);
    // No PM session on Monday, no AM session on Wednesday
    expect(
      result.best.placements.some((p) => p.weekday === 1 && p.slot === "pm"),
    ).toBe(false);
    expect(
      result.best.placements.some((p) => p.weekday === 3 && p.slot === "am"),
    ).toBe(false);
  });

  it("honors preferred longRunDay and liftFreeDay settings", () => {
    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
      longRunDay: 6, // Saturday
      liftFreeDay: 4, // Thursday
    });

    const longPlacement = result.best.placements.find((p) => p.key === "long");
    expect(longPlacement?.weekday).toBe(6);

    const thursdayLifts = result.best.placements.filter(
      (p) =>
        p.weekday === 4 &&
        FULL_WEEK_SESSIONS.find((s) => s.key === p.key)?.modality === "lift",
    );
    expect(thursdayLifts).toHaveLength(0);
  });

  it("respects recent 72-hour history before Monday", () => {
    // Sunday had heavy Legs and Pull + key session -> Monday shouldn't get quality/long run, limit climb, or key session
    const recentHistory = [
      {
        daysBeforeMonday: 1 as const,
        modality: "lift" as const,
        liftKind: "legs" as const,
        intent: "key" as const,
      },
      {
        daysBeforeMonday: 1 as const,
        modality: "lift" as const,
        liftKind: "pull" as const,
        intent: "support" as const,
      },
    ];

    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
      recentHistory,
    });

    const mondayKeys = result.best.placements
      .filter((p) => p.weekday === 1)
      .map((p) => p.key);
    expect(mondayKeys).not.toContain("quality");
    expect(mondayKeys).not.toContain("long");
    expect(mondayKeys).not.toContain("limit");
    expect(mondayKeys).not.toContain("legs_a");
  });

  it("falls back to beam search when node budget is tight and still returns a valid schedule", () => {
    const result = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
      config: {
        ...ENGINE_CONFIG,
        scheduler: {
          ...ENGINE_CONFIG.scheduler,
          maxNodes: 25,
          beamWidth: 32,
        },
      },
    });

    expect(result.usedBeamFallback).toBe(true);
    const evaluation = evaluateSchedule(
      FULL_WEEK_SESSIONS,
      result.best.placements,
      { availability: DEFAULT_AVAILABILITY },
    );
    expect(evaluation.feasible).toBe(true);
  });

  it("is deterministic and finishes well under the 300 ms budget", () => {
    const start = Date.now();
    const first = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });
    const elapsedMs = Date.now() - start;

    const second = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });

    expect(elapsedMs).toBeLessThan(300);
    expect(second.best).toEqual(first.best);
    expect(second.alternates).toEqual(first.alternates);
  });

  it("keeps availability and gym constraints intact in the last-resort fallback when no easy day is possible", () => {
    // 11 non-easy sessions across 11 available slots (1-2 per day) so no rest/easy day is possible,
    // with gym only on Wed (3) and Sat (6) and specific AM/PM slots blocked.
    const hardSessions: SchedulerSession[] = FULL_WEEK_SESSIONS.map((s) => ({
      ...s,
      intensityClass: "heavy",
    }));
    const tightAvailability: DayAvailability[] = [
      { weekday: 1, am: true, pm: false, gym: false },
      { weekday: 2, am: false, pm: true, gym: false },
      { weekday: 3, am: true, pm: true, gym: true },
      { weekday: 4, am: true, pm: false, gym: false },
      { weekday: 5, am: true, pm: true, gym: false },
      { weekday: 6, am: true, pm: true, gym: true },
      { weekday: 7, am: true, pm: true, gym: false },
    ];

    const result = scheduleWeek({
      sessions: hardSessions,
      availability: tightAvailability,
    });

    expect(result.best.placements).toHaveLength(11);
    for (const p of result.best.placements) {
      const day = tightAvailability.find((d) => d.weekday === p.weekday)!;
      expect(day[p.slot]).toBe(true);
      if (p.key === "limit" || p.key === "volume") {
        expect(day.gym).toBe(true);
      }
    }
  });
});
