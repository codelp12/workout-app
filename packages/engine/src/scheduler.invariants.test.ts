import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AVAILABILITY,
  type DayAvailability,
} from "@workout-app/shared";
import { replanWeek } from "./replan.js";
import {
  scheduleWeek,
  type ScheduledSession,
  type SchedulerSession,
} from "./scheduler.js";

// Phase 5 invariants (SPEC §5.4, §9), checked without the scheduler's own
// `evaluateSchedule`, so a bug there can't hide one in the search.

const BUDGET_MS = 300;

const lift = (
  key: string,
  liftKind: "push" | "pull" | "legs",
  intent: SchedulerSession["intent"],
  intensityClass: SchedulerSession["intensityClass"],
): SchedulerSession => ({
  key,
  modality: "lift",
  liftKind,
  intent,
  intensityClass,
});
const run = (
  runKind: "easy" | "quality" | "long",
  intent: SchedulerSession["intent"],
): SchedulerSession => ({
  key: runKind,
  modality: "run",
  runKind,
  intent,
  intensityClass: runKind === "easy" ? "light" : "heavy",
});
const climb = (
  climbKind: "limit" | "volume",
  intent: SchedulerSession["intent"],
): SchedulerSession => ({
  key: climbKind,
  modality: "climb",
  climbKind,
  intent,
  intensityClass: climbKind === "limit" ? "heavy" : "moderate",
  requiresGym: true,
});

/** The owner's week: 6 lifts, 3 runs, 2 climbs, with the default templates' classes. */
const SESSIONS: readonly SchedulerSession[] = [
  lift("push_a", "push", "support", "heavy"),
  lift("pull_a", "pull", "support", "moderate"),
  lift("legs_a", "legs", "key", "heavy"),
  lift("push_b", "push", "support", "moderate"),
  lift("pull_b", "pull", "support", "moderate"),
  lift("legs_b", "legs", "recovery", "light"),
  run("easy", "support"),
  run("quality", "key"),
  run("long", "key"),
  climb("limit", "key"),
  climb("volume", "support"),
];

type Placed = Pick<ScheduledSession, "key" | "weekday" | "slot">;

/** Every hard constraint `placements` breaks, each session expected once. */
function hardViolations(
  sessions: readonly SchedulerSession[],
  placements: readonly Placed[],
  availability: readonly DayAvailability[],
): string[] {
  const out: string[] = [];
  const placed = placements.map((p) => p.key).sort();
  const wanted = sessions.map((s) => s.key).sort();
  if (placed.join() !== wanted.join()) out.push(`placed ${placed.join()}`);
  for (const day of availability) {
    const today = placements
      .filter((p) => p.weekday === day.weekday)
      .map((p) => ({ ...p, session: sessions.find((s) => s.key === p.key)! }));
    if (today.length > 2) out.push(`${day.weekday}: ${today.length} sessions`);
    if (new Set(today.map((p) => p.slot)).size !== today.length) {
      out.push(`${day.weekday}: shared slot`);
    }
    if (new Set(today.map((p) => p.session.modality)).size !== today.length) {
      out.push(`${day.weekday}: repeated modality`);
    }
    for (const p of today) {
      if (!day[p.slot]) out.push(`${p.key}: unavailable slot`);
      if (p.session.modality === "climb" && !day.gym) {
        out.push(`${p.key}: no gym`);
      }
    }
  }
  const easyDay = availability.some((day) => {
    const today = placements.filter((p) => p.weekday === day.weekday);
    if (today.length === 0) return true;
    const only = sessions.find((s) => s.key === today[0]!.key)!;
    return (
      today.length === 1 &&
      only.intent !== "key" &&
      only.intensityClass === "light"
    );
  });
  if (!easyDay) out.push("no rest or easy day");
  return out;
}

/** Brute force over each day's modalities: can any valid week exist at all? */
function feasible(availability: readonly DayAvailability[]): boolean {
  const seen = new Set<string>();
  const place = (
    day: number,
    lifts: number,
    runs: number,
    climbs: number,
    easy: boolean,
  ): boolean => {
    if (day === 7) return easy && lifts + runs + climbs === 0;
    const key = [day, lifts, runs, climbs, easy].join();
    if (seen.has(key)) return false;
    seen.add(key);
    const { am, pm, gym } = availability[day]!;
    for (const l of lifts > 0 ? [0, 1] : [0]) {
      for (const r of runs > 0 ? [0, 1] : [0]) {
        for (const c of climbs > 0 && gym ? [0, 1] : [0]) {
          const count = l + r + c;
          if (count > Number(am) + Number(pm)) continue;
          // A lone lift or run can be the easy one (Legs B or the easy run).
          const easyHere = count === 0 || (count === 1 && c === 0);
          for (const easyNow of easyHere ? [true, false] : [false]) {
            if (
              place(day + 1, lifts - l, runs - r, climbs - c, easy || easyNow)
            )
              return true;
          }
        }
      }
    }
    return false;
  };
  return place(0, 6, 3, 2, false);
}

function week(
  change: (weekday: number) => Partial<DayAvailability> = () => ({}),
): DayAvailability[] {
  return DEFAULT_AVAILABILITY.map((day) => ({
    ...day,
    ...change(day.weekday),
  }));
}

const closed = { am: false, pm: false, gym: false };

const MATRICES: readonly [string, DayAvailability[]][] = [
  ["everything open", week()],
  ["no gym on weekends", week((d) => (d >= 6 ? { gym: false } : {}))],
  ["Sunday off", week((d) => (d === 7 ? closed : {}))],
  ["Thursday off", week((d) => (d === 4 ? closed : {}))],
  [
    "gym Monday, Wednesday, Friday and Saturday",
    week((d) => ({ gym: [1, 3, 5, 6].includes(d) })),
  ],
  ["gym Tuesday and Saturday only", week((d) => ({ gym: d === 2 || d === 6 }))],
  [
    "Wednesday morning and Friday evening only",
    week((d) => (d === 3 ? { pm: false } : d === 5 ? { am: false } : {})),
  ],
  [
    "Sunday off and no gym Friday to Saturday",
    week((d) => (d === 7 ? closed : d >= 5 ? { gym: false } : {})),
  ],
];

/** Too few slots or gym days for the 11 sessions: only the budget applies. */
const OVERFULL: readonly [string, DayAvailability[]][] = [
  ["weekdays only", week((d) => (d >= 6 ? closed : {}))],
  ["one slot a day", week(() => ({ pm: false }))],
  ["gym on Saturday only", week((d) => ({ gym: d === 6 }))],
  ["nothing open", week(() => closed)],
];

const timed = (availability: DayAvailability[], longRunDay?: number) => {
  const start = Date.now();
  const result = scheduleWeek({
    sessions: SESSIONS,
    availability,
    longRunDay: longRunDay ?? null,
  });
  return { result, ms: Date.now() - start };
};

const availabilityArbitrary = fc
  .array(
    fc.record({
      am: fc.integer({ min: 0, max: 9 }).map((n) => n > 0),
      pm: fc.integer({ min: 0, max: 9 }).map((n) => n > 0),
      gym: fc.integer({ min: 0, max: 9 }).map((n) => n > 2),
    }),
    { minLength: 7, maxLength: 7 },
  )
  .map((days) => days.map((day, i) => ({ weekday: i + 1, ...day })));

describe("scheduler invariants (SPEC §5.4)", () => {
  it.each(MATRICES)("%s: a valid week in under 300 ms", (_, availability) => {
    expect(feasible(availability)).toBe(true);
    for (const longRunDay of [undefined, 3]) {
      const { result, ms } = timed(availability, longRunDay);
      expect(
        hardViolations(SESSIONS, result.best.placements, availability),
      ).toEqual([]);
      expect(ms).toBeLessThan(BUDGET_MS);
    }
  });

  it.each(OVERFULL)("%s: still returns in under 300 ms", (_, availability) => {
    expect(feasible(availability)).toBe(false);
    expect(timed(availability).ms).toBeLessThan(BUDGET_MS);
  });

  it("finds a valid week, with a reason per session, whenever one exists", () => {
    fc.assert(
      fc.property(availabilityArbitrary, (availability) => {
        fc.pre(feasible(availability));
        const { result, ms } = timed(availability);
        expect(
          hardViolations(SESSIONS, result.best.placements, availability),
        ).toEqual([]);
        for (const p of result.best.placements) {
          expect(p.explanation).not.toBe("");
        }
        expect(ms).toBeLessThan(BUDGET_MS);
      }),
      { numRuns: 300, seed: 249 },
    );
  });
});

describe("replan invariants (SPEC §5.4)", () => {
  const current = scheduleWeek({
    sessions: SESSIONS,
    availability: DEFAULT_AVAILABILITY,
  }).best.placements;

  it("keeps done sessions, never stacks make-up volume and states every reason", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 7 }),
        fc.subarray(SESSIONS.map((s) => s.key)),
        (fromWeekday, skipped) => {
          // Sessions before today are either missed or done.
          const past = current.filter((p) => p.weekday < fromWeekday);
          const missed = past
            .map((p) => p.key)
            .filter((key) => skipped.includes(key));
          const done = past.filter((p) => !missed.includes(p.key));
          const result = replanWeek({
            sessions: SESSIONS,
            current,
            availability: DEFAULT_AVAILABILITY,
            completedKeys: done.map((p) => p.key),
            missedKeys: missed,
            fromWeekday,
          });

          const dropped = result.dropped.map((d) => d.key);
          const kept = SESSIONS.filter((s) => !dropped.includes(s.key));
          expect(dropped.length + kept.length).toBe(SESSIONS.length);
          expect(
            hardViolations(kept, result.placements, DEFAULT_AVAILABILITY),
          ).toEqual([]);
          for (const p of done) {
            expect(result.placements).toContainEqual(
              expect.objectContaining({
                key: p.key,
                weekday: p.weekday,
                slot: p.slot,
              }),
            );
          }
          for (const p of result.placements) {
            if (done.some((d) => d.key === p.key)) continue;
            expect(p.weekday).toBeGreaterThanOrEqual(fromWeekday);
          }

          for (const key of missed) {
            expect(result.dropped).toContainEqual(
              expect.objectContaining({ key, missed: true }),
            );
          }
          for (const d of result.dropped) expect(d.reason).not.toBe("");

          const changed = result.placements.filter((p) =>
            current.some(
              (c) =>
                c.key === p.key &&
                (c.weekday !== p.weekday || c.slot !== p.slot),
            ),
          );
          expect(result.moved.map((m) => m.key).sort()).toEqual(
            changed.map((p) => p.key).sort(),
          );
          for (const m of result.moved) expect(m.reason).not.toBe("");

          // Support and recovery sessions are trimmed before key ones.
          if (result.dropped.some((d) => !d.missed && d.intent === "key")) {
            const pinned = new Set(done.map((p) => p.key));
            expect(
              kept.filter((s) => s.intent !== "key" && !pinned.has(s.key)),
            ).toEqual([]);
          }
        },
      ),
      { numRuns: 150, seed: 249 },
    );
  });
});
