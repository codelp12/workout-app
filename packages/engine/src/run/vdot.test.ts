import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import type { RunSessionLog } from "../stubs/run.js";
import {
  currentVdot,
  formatPace,
  paceAt,
  PACE_ZONES,
  trainingPaces,
  vdotFromRace,
  vdotFromSetup,
  vdotSeries,
  velocityAtVo2,
  vo2AtVelocity,
} from "./vdot.js";

const config = ENGINE_CONFIG.run;
const time = (h: number, m: number, s: number) => h * 3600 + m * 60 + s;

describe("vdotFromRace", () => {
  it("gives about 49.8 for a 20:00 5K (SPEC §5.2 fixture)", () => {
    expect(vdotFromRace(5000, time(0, 20, 0))).toBeCloseTo(49.8, 1);
  });

  // Race equivalents from Daniels' published VDOT tables.
  it.each([
    [40, 5000, time(0, 24, 8)],
    [40, 42195, time(3, 49, 45)],
    [50, 5000, time(0, 19, 57)],
    [50, 10000, time(0, 41, 21)],
    [50, 21097.5, time(1, 31, 35)],
    [50, 42195, time(3, 10, 49)],
    [60, 5000, time(0, 17, 3)],
    [60, 10000, time(0, 35, 22)],
    [60, 42195, time(2, 43, 25)],
  ])("matches the VDOT %i table for %i m", (vdot, metres, seconds) => {
    expect(Math.abs(vdotFromRace(metres, seconds) - vdot)).toBeLessThan(0.2);
  });

  it("rises as the same distance gets faster", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1500, max: 42195, noNaN: true }),
        fc.double({ min: 240, max: 18000, noNaN: true }),
        fc.double({ min: 1, max: 600, noNaN: true }),
        (metres, seconds, faster) => {
          fc.pre(seconds - faster > 120);
          expect(vdotFromRace(metres, seconds - faster)).toBeGreaterThan(
            vdotFromRace(metres, seconds),
          );
        },
      ),
    );
  });
});

describe("velocityAtVo2", () => {
  it("inverts the oxygen cost", () => {
    fc.assert(
      fc.property(fc.double({ min: 50, max: 500, noNaN: true }), (v) => {
        expect(velocityAtVo2(vo2AtVelocity(v))).toBeCloseTo(v, 6);
      }),
    );
  });
});

describe("trainingPaces", () => {
  const byZone = (vdot: number, unit: "mi" | "km") =>
    Object.fromEntries(
      trainingPaces(vdot, unit, config).map((p) => [p.zone, p]),
    );

  // VDOT 50 in Daniels' tables: easy 8:15–9:04/mi, threshold 6:51/mi.
  it("matches published paces for VDOT 50", () => {
    const paces = byZone(50, "mi");
    expect(Math.abs(paces.easy!.pace.min - time(0, 8, 15))).toBeLessThan(3);
    expect(Math.abs(paces.easy!.pace.max - time(0, 9, 4))).toBeLessThan(3);
    expect(Math.abs(paceAt(50, 0.88, "mi") - time(0, 6, 51))).toBeLessThan(3);
    expect(paces.threshold!.pace.min).toBeLessThan(time(0, 6, 51));
    expect(paces.threshold!.pace.max).toBeGreaterThan(time(0, 6, 51));
  });

  it("converts between miles and kilometres", () => {
    expect(paceAt(50, 0.88, "mi") / paceAt(50, 0.88, "km")).toBeCloseTo(
      1.609344,
      6,
    );
  });

  it("gives every zone a cue, and gets faster zone by zone", () => {
    fc.assert(
      fc.property(fc.double({ min: 25, max: 85, noNaN: true }), (vdot) => {
        const paces = trainingPaces(vdot, "km", config);
        expect(paces.map((p) => p.zone)).toEqual(PACE_ZONES);
        for (const [i, p] of paces.entries()) {
          expect(p.pace.min).toBeLessThan(p.pace.max);
          expect(p.talk).not.toBe("");
          expect(p.rpe.min).toBeLessThanOrEqual(p.rpe.max);
          const next = paces[i + 1];
          if (next) expect(next.pace.max).toBeLessThanOrEqual(p.pace.max);
        }
      }),
    );
  });

  it("is faster at a higher VDOT", () => {
    expect(byZone(55, "mi").threshold!.pace.min).toBeLessThan(
      byZone(50, "mi").threshold!.pace.min,
    );
  });
});

describe("formatPace", () => {
  it.each([
    [495, "8:15"],
    [411.4, "6:51"],
    [59.6, "1:00"],
  ])("formats %d s as %s", (seconds, text) => {
    expect(formatPace(seconds)).toBe(text);
  });
});

describe("vdotFromSetup", () => {
  const run = {
    distanceValue: 5,
    distanceUnit: "km" as const,
    durationSec: time(0, 20, 0),
    rpe: 9,
    weeklyDistance: 20,
  };

  it("reads VDOT, with its date, from the setup run", () => {
    const vdot = vdotFromSetup({ ...run, date: "2026-11-01" });
    expect(vdot?.value).toBeCloseTo(49.8, 1);
    expect(vdot).toMatchObject({ date: "2026-11-01", source: "setup" });
  });

  it("converts miles, and has no date for older answers", () => {
    const vdot = vdotFromSetup({
      ...run,
      distanceValue: 5 / 1.609344,
      distanceUnit: "mi",
    });
    expect(vdot?.value).toBeCloseTo(49.8, 1);
    expect(vdot?.date).toBeNull();
  });

  it("skips no run, or one shorter than 1500 m", () => {
    expect(vdotFromSetup(null)).toBeNull();
    expect(
      vdotFromSetup({ ...run, distanceValue: 1.4, durationSec: 300 }),
    ).toBeNull();
  });
});

describe("vdotSeries", () => {
  const setup = {
    distanceValue: 5,
    distanceUnit: "km" as const,
    durationSec: time(0, 20, 0),
    rpe: 9,
    weeklyDistance: 20,
    date: "2026-11-01",
  };
  const log = (
    localDate: string,
    run: Partial<RunSessionLog["run"]> = {},
    planned?: RunSessionLog["planned"],
  ): RunSessionLog => ({
    session: { localDate },
    run: {
      workoutType: "easy",
      distanceValue: 5,
      distanceUnit: "km",
      durationSec: 1500,
      ...run,
    },
    ...(planned ? { planned } : {}),
  });

  it("starts with the setup value, on the setup run's date", () => {
    const series = vdotSeries(setup, [], config);
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({
      on: "2026-11-01",
      vdot: { source: "setup", date: "2026-11-01" },
    });
    expect(series[0]!.vdot.value).toBeCloseTo(49.8, 1);
  });

  it("adds an entry for each time trial long enough to read", () => {
    const series = vdotSeries(
      setup,
      [
        log("2026-11-10", { workoutType: "time_trial", durationSec: 1500 }),
        log("2026-11-20", {
          workoutType: "time_trial",
          distanceValue: 1, // too short to read
          durationSec: 240,
        }),
      ],
      config,
    );
    expect(series.map((p) => p.on)).toEqual(["2026-11-01", "2026-11-10"]);
    expect(series[1]!.vdot.source).toBe("time_trial");
    expect(currentVdot(setup, [], config)).toEqual(series[0]!.vdot);
  });

  it("drops after failedSessions quality runs over target RPE, keeping the old date", () => {
    const hard = (localDate: string) =>
      log(
        localDate,
        { workoutType: "threshold", rpe: 9 },
        { work: 3, advances: 1 },
      );
    const logs = [hard("2026-11-03"), hard("2026-11-05"), hard("2026-11-07")];
    const series = vdotSeries(setup, logs, config);
    expect(series).toHaveLength(2);
    expect(series[1]).toMatchObject({
      on: "2026-11-07",
      // The date stays the setup run's — that is what "aged out" checks use.
      vdot: { source: "quality_drop", date: "2026-11-01" },
    });
    expect(series[1]!.vdot.value).toBeCloseTo(series[0]!.vdot.value - 1, 6);
    expect(currentVdot(setup, logs, config)).toEqual(series[1]!.vdot);
  });

  it("is empty without a setup run", () => {
    expect(vdotSeries(null, [], config)).toEqual([]);
    expect(currentVdot(null, [], config)).toBeNull();
  });
});
