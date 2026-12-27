import type { DayAvailability } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { replanWeek } from "./replan.js";
import { scheduleWeek, type SchedulerSession } from "./scheduler.js";

const FULL_WEEK_SESSIONS: SchedulerSession[] = [
  {
    key: "push_a",
    modality: "lift",
    liftKind: "push",
    intent: "key",
    intensityClass: "heavy",
    label: "Push A",
  },
  {
    key: "pull_a",
    modality: "lift",
    liftKind: "pull",
    intent: "key",
    intensityClass: "heavy",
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
    intent: "support",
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

const DEFAULT_AVAILABILITY: DayAvailability[] = Array.from(
  { length: 7 },
  (_, i) => ({
    weekday: i + 1,
    am: true,
    pm: true,
    gym: true,
  }),
);

describe("replanWeek", () => {
  it("pins completed sessions and drops missed sessions without stacking make-up volume", () => {
    const initial = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });
    const completed = initial.best.placements.filter((p) => p.weekday <= 2);
    const missed = initial.best.placements.find((p) => p.weekday === 3)!;

    const replanned = replanWeek({
      sessions: FULL_WEEK_SESSIONS,
      current: initial.best.placements,
      availability: DEFAULT_AVAILABILITY,
      completedKeys: completed.map((p) => p.key),
      missedKeys: [missed.key],
      fromWeekday: 4,
    });

    // Completed sessions stay in their exact slots.
    for (const c of completed) {
      const placed = replanned.placements.find((p) => p.key === c.key);
      expect(placed).toBeDefined();
      expect(placed?.weekday).toBe(c.weekday);
      expect(placed?.slot).toBe(c.slot);
    }

    // Missed session is dropped with a stated reason and not re-added.
    expect(replanned.placements.some((p) => p.key === missed.key)).toBe(false);
    const missedDrop = replanned.dropped.find((d) => d.key === missed.key);
    expect(missedDrop).toBeDefined();
    expect(missedDrop?.missed).toBe(true);
    expect(missedDrop?.reason).toMatch(/make-up volume/i);

    // Every unpinned surviving session sits on remaining days (>= 4) with no hard violations.
    const completedKeys = new Set(completed.map((p) => p.key));
    for (const p of replanned.placements) {
      if (!completedKeys.has(p.key)) {
        expect(p.weekday).toBeGreaterThanOrEqual(4);
      }
    }
    expect(replanned.evaluation.feasible).toBe(true);
  });

  it("drops support sessions before key sessions when remaining days cannot fit every workout", () => {
    const initial = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });
    // Only 2 sessions completed Mon–Thu; 9 remain for just Fri–Sun (3 days, ≤1 lift/day -> max 3 lifts).
    const completed = initial.best.placements.slice(0, 2);
    const replanned = replanWeek({
      sessions: FULL_WEEK_SESSIONS,
      current: initial.best.placements,
      availability: DEFAULT_AVAILABILITY,
      completedKeys: completed.map((p) => p.key),
      fromWeekday: 5,
    });

    expect(replanned.dropped.length).toBeGreaterThan(0);
    // Every dropped session must carry a stated reason, and support sessions are trimmed before key ones.
    for (const d of replanned.dropped) {
      expect(d.reason.length).toBeGreaterThan(10);
    }
    const droppedIntents = replanned.dropped.map((d) => d.intent);
    const firstKeyDrop = droppedIntents.indexOf("key");
    const lastSupportDrop = droppedIntents.lastIndexOf("support");
    if (firstKeyDrop !== -1 && lastSupportDrop !== -1) {
      expect(lastSupportDrop).toBeLessThan(firstKeyDrop);
    }
    // Surviving key sessions are preserved over support lifts.
    const remainingKeys = new Set(replanned.placements.map((p) => p.key));
    const keyCount = FULL_WEEK_SESSIONS.filter(
      (s) => s.intent === "key" && remainingKeys.has(s.key),
    ).length;
    const supportCount = FULL_WEEK_SESSIONS.filter(
      (s) => s.intent === "support" && remainingKeys.has(s.key),
    ).length;
    expect(keyCount).toBeGreaterThan(supportCount);
    expect(replanned.evaluation.feasible).toBe(true);
  });

  it("honors owner moves, attaches stated reasons to every moved session, and surfaces constraint warnings", () => {
    const initial = scheduleWeek({
      sessions: FULL_WEEK_SESSIONS,
      availability: DEFAULT_AVAILABILITY,
    });
    const legsA = initial.best.placements.find((p) => p.key === "legs_a")!;
    const quality = initial.best.placements.find((p) => p.key === "quality")!;
    const targetDay = legsA.weekday;
    const targetSlot = legsA.slot === "am" ? "pm" : "am";

    const replanned = replanWeek({
      sessions: FULL_WEEK_SESSIONS,
      current: initial.best.placements,
      availability: DEFAULT_AVAILABILITY,
      completedKeys: [legsA.key],
      moved: [{ key: quality.key, weekday: targetDay, slot: targetSlot }],
      fromWeekday: 1,
    });

    const movedQuality = replanned.placements.find(
      (p) => p.key === quality.key,
    )!;
    expect(movedQuality.weekday).toBe(targetDay);
    expect(movedQuality.slot).toBe(targetSlot);

    const ownerRecord = replanned.moved.find((m) => m.key === quality.key);
    expect(ownerRecord?.byOwner).toBe(true);
    expect(ownerRecord?.reason).toMatch(/Moved by owner/i);
    for (const m of replanned.moved) {
      expect(m.reason.length).toBeGreaterThan(10);
    }

    // Putting quality run on the same day as Legs A triggers a soft constraint warning.
    expect(replanned.evaluation.penalties.length).toBeGreaterThan(0);
  });
});
