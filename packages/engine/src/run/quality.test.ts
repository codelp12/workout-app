import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import {
  easyStrides,
  nextQualityType,
  qualitySession,
  type QualityExposure,
  type QualityInput,
} from "./quality.js";

const config = ENGINE_CONFIG.run;
const MILE = 1609.344;
// Threshold at VDOT 50 is about 6:51/mi, so 10 minutes is about 1.46 mi.
const floor = (600 / 411) * MILE;
const plan = (over: Partial<QualityInput>) =>
  qualitySession({
    type: "threshold",
    last: null,
    weeklyDistance: 20,
    unit: "mi",
    pace: 411,
    weekType: "loading",
    readiness: "green",
    config,
    ...over,
  });
const last = (over: Partial<QualityExposure> = {}): QualityExposure => ({
  work: 2500,
  advances: 0,
  completed: true,
  rpe: 7,
  ...over,
});
const codes = (over: Partial<QualityInput>) =>
  plan(over).reasons.map((r) => r.code);

describe("qualitySession", () => {
  it("starts at 10 minutes of work as 2 × 5 min", () => {
    const session = plan({});
    expect(session.outcome).toBe("start");
    expect(session.work).toBe(Math.round(floor));
    expect(session.reps).toEqual({ count: 2, minutes: 5, recoveryMinutes: 1 });
  });

  it("advances 10% at or under target RPE", () => {
    const session = plan({ last: last() });
    expect(session.outcome).toBe("advance");
    expect(session.progress).toEqual({ work: 2750, advances: 1 });
  });

  it("repeats over target RPE or with no RPE", () => {
    for (const rpe of [8, 9, null]) {
      const session = plan({ last: last({ rpe, advances: 2 }) });
      expect(session.outcome).toBe("repeat");
      expect(session.progress).toEqual({ work: 2500, advances: 2 });
    }
  });

  it("steps back after a failed session or on a red day", () => {
    const failed = plan({
      last: last({ work: 3000, completed: false, advances: 2 }),
    });
    expect(failed.outcome).toBe("step_back");
    expect(failed.progress.work).toBeCloseTo(3000 / 1.1);
    expect(failed.progress.advances).toBe(1);
    expect(codes({ last: last(), readiness: "red" })).toContain("quality_red");
    expect(
      plan({ last: last({ advances: 0 }), readiness: "red" }).progress,
    ).toMatchObject({ advances: 0 });
  });

  it("caps threshold work at 10% of the week", () => {
    const session = plan({ last: last({ work: 3200 }) });
    expect(session.progress.work).toBeCloseTo(2 * MILE);
    expect(codes({ last: last({ work: 3200 }) })).toContain("quality_cap");
  });

  it("caps interval work at 8% of the week or 10 km", () => {
    const intervals = { type: "intervals" as const, pace: 370 };
    expect(
      plan({ ...intervals, weeklyDistance: 30, last: last({ work: 3600 }) })
        .progress.work,
    ).toBeCloseTo(2.4 * MILE);
    const big = plan({
      ...intervals,
      weeklyDistance: 100,
      last: last({ work: 11000 }),
    });
    expect(big.progress.work).toBe(10000);
    expect(big.reasons.map((r) => r.text)).toContain(
      "Capped at 10 km of work.",
    );
  });

  it("keeps 10 minutes of work over a low cap", () => {
    const session = plan({ weeklyDistance: 5, last: last({ work: 500 }) });
    expect(session.progress.work).toBeCloseTo(floor);
    expect(codes({ weeklyDistance: 5, last: last({ work: 500 }) })).toContain(
      "quality_floor",
    );
  });

  it("does 20% less in a deload without losing progress", () => {
    const session = plan({
      weeklyDistance: 30,
      last: last({ work: 3000 }),
      weekType: "deload",
    });
    expect(session.progress.work).toBeCloseTo(3300);
    expect(session.work).toBe(2640);
    expect(session.reasons.map((r) => r.code)).toContain("quality_deload");
  });

  it("lengthens reps as sessions advance", () => {
    const work = (20 * 60 * MILE) / 411;
    const reps = (advances: number) =>
      plan({ weeklyDistance: 40, last: last({ work, advances, rpe: 8 }) }).reps;
    expect(reps(0)).toEqual({ count: 3, minutes: 6.5, recoveryMinutes: 1.5 });
    expect(reps(2)).toEqual({ count: 2, minutes: 10, recoveryMinutes: 2 });
    expect(reps(4)).toEqual({ count: 1, minutes: 20, recoveryMinutes: 0 });
    expect(reps(9)).toEqual(reps(4));
  });

  it("alternates threshold and interval weeks", () => {
    expect(nextQualityType(null)).toBe("threshold");
    expect(nextQualityType("threshold")).toBe("intervals");
    expect(nextQualityType("intervals")).toBe("threshold");
  });

  it("adds strides to the easy run outside deloads", () => {
    expect(easyStrides("loading", config)).toEqual({ count: 6, seconds: 20 });
    expect(easyStrides("deload", config)).toBeNull();
  });

  it("stays between the floor and the cap, and grows at most 10%", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("threshold" as const, "intervals" as const),
        fc.double({ min: 3, max: 80, noNaN: true }),
        fc.double({ min: 240, max: 600, noNaN: true }),
        fc.option(
          fc.record({
            work: fc.double({ min: 100, max: 20000, noNaN: true }),
            advances: fc.nat(10),
            completed: fc.boolean(),
            rpe: fc.option(fc.integer({ min: 1, max: 10 })),
          }),
        ),
        fc.constantFrom("green" as const, "yellow" as const, "red" as const),
        (type, weeklyDistance, pace, previous, readiness) => {
          const session = plan({
            type,
            weeklyDistance,
            pace,
            last: previous,
            readiness,
          });
          const minFloor = (600 / pace) * MILE;
          const { share, km } = config.quality.caps[type];
          const cap = Math.min(
            share * weeklyDistance * MILE,
            km === null ? Infinity : km * 1000,
          );
          const { work } = session.progress;
          expect(work).toBeGreaterThanOrEqual(minFloor - 1e-6);
          expect(work).toBeLessThanOrEqual(Math.max(cap, minFloor) + 1e-6);
          if (previous) {
            expect(work).toBeLessThanOrEqual(
              Math.max(previous.work * 1.1, minFloor) + 1e-6,
            );
          }
          if (readiness === "red" && previous) {
            expect(session.outcome).toBe("step_back");
          }
        },
      ),
    );
  });
});
