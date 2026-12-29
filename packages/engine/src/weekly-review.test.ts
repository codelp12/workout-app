import { addDays, type Goals } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "./config.js";
import type { RunSessionLog } from "./stubs/run.js";
import {
  blockOutline,
  deloadCountdown,
  reviewRunWeek,
  weekCompliance,
  type ComplianceSession,
} from "./weekly-review.js";

const MONDAY = "2026-01-19";

const session = (fields: Partial<ComplianceSession>): ComplianceSession => ({
  modality: "lift",
  date: MONDAY,
  doneOn: null,
  skipped: false,
  ...fields,
});

describe("weekCompliance", () => {
  it("counts planned and done per modality, plus extras", () => {
    const compliance = weekCompliance({
      from: null,
      sessions: [
        session({ modality: "lift", doneOn: MONDAY }),
        session({ modality: "lift", date: addDays(MONDAY, 2) }),
        session({ modality: "run", doneOn: addDays(MONDAY, 3) }),
      ],
      extras: [{ modality: "climb" }, { modality: "climb" }],
    });
    expect(compliance.lift).toEqual({
      planned: 2,
      done: 1,
      dropped: 0,
      extra: 0,
    });
    expect(compliance.run).toEqual({
      planned: 1,
      done: 1,
      dropped: 0,
      extra: 0,
    });
    expect(compliance.climb).toEqual({
      planned: 0,
      done: 0,
      dropped: 0,
      extra: 2,
    });
  });

  it("counts a skipped session only as dropped", () => {
    const compliance = weekCompliance({
      from: null,
      sessions: [
        session({ modality: "run", skipped: true }),
        session({ modality: "run", skipped: true, doneOn: MONDAY }),
      ],
      extras: [],
    });
    expect(compliance.run).toEqual({
      planned: 0,
      done: 0,
      dropped: 2,
      extra: 0,
    });
  });

  it("ignores undone sessions before `from` in a partial week", () => {
    const compliance = weekCompliance({
      from: addDays(MONDAY, 2),
      sessions: [
        // Planned before tracking began and never done: ignored.
        session({ modality: "lift", date: MONDAY }),
        session({ modality: "run", date: addDays(MONDAY, 1) }),
        // Done before `from` still counts: it happened.
        session({ modality: "lift", date: MONDAY, doneOn: MONDAY }),
        session({ modality: "lift", date: addDays(MONDAY, 3) }),
        session({
          modality: "lift",
          date: addDays(MONDAY, 4),
          doneOn: addDays(MONDAY, 4),
        }),
        // A skip before `from` isn't dropped either.
        session({ modality: "climb", date: MONDAY, skipped: true }),
      ],
      extras: [],
    });
    expect(compliance.lift).toEqual({
      planned: 3,
      done: 2,
      dropped: 0,
      extra: 0,
    });
    expect(compliance.run).toEqual({
      planned: 0,
      done: 0,
      dropped: 0,
      extra: 0,
    });
    expect(compliance.climb).toEqual({
      planned: 0,
      done: 0,
      dropped: 0,
      extra: 0,
    });
  });
});

const run = (fields: Partial<RunSessionLog["run"]>, date: string) => ({
  session: { localDate: date },
  run: {
    workoutType: "easy",
    distanceValue: 5,
    distanceUnit: "mi" as const,
    durationSec: 2700,
    ...fields,
  },
});

describe("reviewRunWeek", () => {
  it("sums runs, distance, time and pace per week in the settings unit", () => {
    const { last, before } = reviewRunWeek({
      weekStart: MONDAY,
      unit: "mi",
      runs: [
        // Week before last: two runs, one with distance in km.
        run(
          { distanceValue: 5, distanceUnit: "mi", durationSec: 2400 },
          addDays(MONDAY, -13),
        ),
        run(
          { distanceValue: 8.04672, distanceUnit: "km", durationSec: 2400 },
          addDays(MONDAY, -10),
        ),
        // Last week: an easy run and a long run.
        run({ distanceValue: 4, durationSec: 2000 }, addDays(MONDAY, -6)),
        run(
          { workoutType: "long", distanceValue: 8, durationSec: 4000 },
          addDays(MONDAY, -1),
        ),
        // This week doesn't count.
        run({ distanceValue: 5, durationSec: 2700 }, MONDAY),
      ],
    });
    expect(before.runs).toBe(2);
    expect(before.distance).toBeCloseTo(10, 5);
    expect(before.seconds).toBe(4800);
    expect(before.paceSecPerUnit).toBeCloseTo(480, 5);
    expect(last.runs).toBe(2);
    expect(last.distance).toBeCloseTo(12, 5);
    expect(last.seconds).toBe(6000);
    expect(last.paceSecPerUnit).toBeCloseTo(500, 5);
    expect(last.crossTrainSeconds).toBe(0);
  });

  it("keeps cross-training out of the run totals but sums its time", () => {
    const { last } = reviewRunWeek({
      weekStart: MONDAY,
      unit: "mi",
      runs: [
        run(
          { workoutType: "cross_train", distanceValue: 10, durationSec: 3600 },
          addDays(MONDAY, -3),
        ),
        run({ distanceValue: 5, durationSec: 2700 }, addDays(MONDAY, -2)),
      ],
    });
    expect(last.runs).toBe(1);
    expect(last.distance).toBeCloseTo(5, 5);
    expect(last.seconds).toBe(2700);
    expect(last.crossTrainSeconds).toBe(3600);
  });

  it("paces only over runs that have both distance and time", () => {
    const { last } = reviewRunWeek({
      weekStart: MONDAY,
      unit: "km",
      runs: [
        run({ distanceValue: null, durationSec: 1800 }, addDays(MONDAY, -5)),
        run(
          { distanceValue: 10, distanceUnit: "km", durationSec: null },
          addDays(MONDAY, -4),
        ),
        run(
          { distanceValue: 5, distanceUnit: "km", durationSec: 1500 },
          addDays(MONDAY, -3),
        ),
      ],
    });
    expect(last.runs).toBe(3);
    expect(last.distance).toBeCloseTo(15, 5);
    expect(last.seconds).toBe(3300);
    expect(last.paceSecPerUnit).toBeCloseTo(300, 5);
  });

  it("has a null pace and zeroes for an empty week", () => {
    const { last, before } = reviewRunWeek({
      weekStart: MONDAY,
      unit: "mi",
      runs: [],
    });
    expect(last).toEqual({
      runs: 0,
      distance: 0,
      seconds: 0,
      paceSecPerUnit: null,
      crossTrainSeconds: 0,
    });
    expect(before).toEqual(last);
  });
});

const race = (startDate: string, date: string, distanceValue = 21.0975) =>
  ({
    name: "Half",
    date,
    distanceValue,
    distanceUnit: "km",
    startDate,
  }) satisfies NonNullable<Goals["race"]>;

describe("deloadCountdown", () => {
  const countdown = (fields: {
    weekStart?: string;
    week?: {
      type: "loading" | "deload" | "taper" | "test";
      index: number;
    } | null;
    blockWeekCount?: number | null;
    race?: Goals["race"];
  }) =>
    deloadCountdown({
      weekStart: fields.weekStart ?? MONDAY,
      week:
        fields.week === undefined ? { type: "loading", index: 0 } : fields.week,
      blockWeekCount:
        fields.blockWeekCount === undefined ? 4 : fields.blockWeekCount,
      race: fields.race ?? null,
      config: ENGINE_CONFIG,
    });

  it("is null without a week row, and 0 on a deload week", () => {
    expect(countdown({ week: null })).toBeNull();
    expect(countdown({ week: { type: "deload", index: 3 } })).toBe(0);
  });

  it("counts the weeks left in the block", () => {
    expect(countdown({ week: { type: "loading", index: 1 } })).toBe(2);
    expect(countdown({ week: { type: "loading", index: 2 } })).toBe(1);
    expect(
      countdown({ week: { type: "loading", index: 1 }, blockWeekCount: 6 }),
    ).toBe(4);
  });

  it("is null when the block length is unknown or already past", () => {
    expect(
      countdown({ week: { type: "loading", index: 1 }, blockWeekCount: null }),
    ).toBeNull();
    expect(
      countdown({ week: { type: "loading", index: 5 }, blockWeekCount: 4 }),
    ).toBeNull();
  });

  it("counts through the taper to the recovery week in race mode", () => {
    // A 21 km race next week with a two-week taper: this week is a taper
    // week, race week is taper, and the recovery week is the deload.
    const result = countdown({
      week: { type: "taper", index: 0 },
      race: race(addDays(MONDAY, -21), addDays(MONDAY, 7)),
    });
    expect(result).toBe(2);
  });

  it("uses the race calendar when race mode starts before the block ends", () => {
    // Block index 0 of 4 would deload in 3 weeks, but race mode starts next
    // week and its own calendar puts a deload in 2.
    const result = countdown({
      week: { type: "loading", index: 0 },
      blockWeekCount: 4,
      race: race(addDays(MONDAY, 7), addDays(MONDAY, 21), 5),
    });
    expect(result).toBe(2);
  });
});

describe("blockOutline", () => {
  const outline = (fields: {
    weekStart?: string;
    block?: {
      startDate: string;
      weekCount: number;
      name: string | null;
    } | null;
    race?: Goals["race"];
    stored?: readonly {
      startDate: string;
      type: "loading" | "deload" | "taper" | "test";
      deletedAt: number | null;
    }[];
  }) =>
    blockOutline({
      weekStart: fields.weekStart ?? MONDAY,
      block:
        fields.block === undefined
          ? { startDate: addDays(MONDAY, -14), weekCount: 4, name: "Block A" }
          : fields.block,
      race: fields.race ?? null,
      stored: fields.stored ?? [],
      config: ENGINE_CONFIG,
    });

  it("is null without a block and without race mode", () => {
    expect(outline({ block: null })).toBeNull();
  });

  it("lists the block's weeks, deload last, and where the week sits", () => {
    const result = outline({});
    expect(result).toMatchObject({
      name: "Block A",
      index: 2,
      phase: null,
      weeksToRace: null,
    });
    expect(result?.weeks).toEqual([
      { startDate: addDays(MONDAY, -14), type: "loading" },
      { startDate: addDays(MONDAY, -7), type: "loading" },
      { startDate: MONDAY, type: "loading" },
      { startDate: addDays(MONDAY, 7), type: "deload" },
    ]);
  });

  it("has no deload for a one-week block", () => {
    const result = outline({
      block: { startDate: MONDAY, weekCount: 1, name: null },
    });
    expect(result?.name).toBeNull();
    expect(result?.weeks).toEqual([{ startDate: MONDAY, type: "loading" }]);
  });

  it("lets a stored row speak for a past or current week only", () => {
    const stored = (startDate: string, deletedAt: number | null = null) => ({
      startDate,
      type: "test" as const,
      deletedAt,
    });
    const result = outline({
      stored: [
        stored(addDays(MONDAY, -7)),
        stored(MONDAY),
        stored(addDays(MONDAY, 7)),
      ],
    });
    expect(result?.weeks.map((w) => w.type)).toEqual([
      "loading",
      "test",
      "test",
      "deload",
    ]);
    // Tombstoned rows don't override.
    const gone = outline({ stored: [stored(MONDAY, 3)] });
    expect(gone?.weeks.map((w) => w.type)).toEqual([
      "loading",
      "loading",
      "loading",
      "deload",
    ]);
  });

  it("truncates the block where a saved race takes over", () => {
    // Race mode starts next Monday: the four-week block's last (deload)
    // week is where the race calendar takes over, so it never shows.
    const result = outline({
      race: race(addDays(MONDAY, 7), addDays(MONDAY, 28), 5),
    });
    expect(result?.weeks).toEqual([
      { startDate: addDays(MONDAY, -14), type: "loading" },
      { startDate: addDays(MONDAY, -7), type: "loading" },
      { startDate: MONDAY, type: "loading" },
    ]);
    expect(result?.phase).toBeNull();
  });

  it("shows the race's own block, phase and weeks-to-race in race mode", () => {
    // 5 km in 6 weeks starting this Monday: one block ending in a deload,
    // then the taper.
    const result = outline({
      race: race(MONDAY, addDays(MONDAY, 35), 5),
    });
    expect(result).toMatchObject({ phase: "base", weeksToRace: 5 });
    expect(result?.weeks.length).toBeGreaterThan(0);
    expect(
      result?.weeks.every((w, i) => w.startDate === addDays(MONDAY, 7 * i)),
    ).toBe(true);
    expect(result?.weeks[result.weeks.length - 1]?.type).toBe("deload");

    // Taper week and recovery week get their own blocks and labels.
    const taper = outline({
      weekStart: addDays(MONDAY, 35),
      block: null,
      race: race(MONDAY, addDays(MONDAY, 35), 5),
    });
    expect(taper).toMatchObject({
      name: "Half: taper",
      phase: "taper",
      weeksToRace: 0,
    });
    expect(taper?.weeks[0]?.type).toBe("taper");

    const recovery = outline({
      weekStart: addDays(MONDAY, 42),
      block: null,
      race: race(MONDAY, addDays(MONDAY, 35), 5),
    });
    expect(recovery).toMatchObject({
      name: "Half: recovery",
      phase: "recovery",
      weeksToRace: -1,
    });
    expect(recovery?.weeks).toEqual([
      { startDate: addDays(MONDAY, 42), type: "deload" },
    ]);
  });
});
