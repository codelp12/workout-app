import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { longRun, type LongRunInput } from "./long-run.js";

const config = ENGINE_CONFIG.run;
const plan = (over: Partial<LongRunInput>) =>
  longRun({
    weeklyDistance: 20,
    easyPace: 600,
    lastMinutes: null,
    othersRamping: false,
    config,
    ...over,
  });
const codes = (over: Partial<LongRunInput>) =>
  plan(over).reasons.map((r) => r.code);

describe("longRun", () => {
  it("is 40% of the week at easy pace", () => {
    expect(plan({})).toMatchObject({ distance: 8, minutes: 80 });
    expect(codes({})).toEqual(["long_run_share"]);
  });

  it("has no time without a pace", () => {
    expect(plan({ easyPace: null })).toMatchObject({
      distance: 8,
      minutes: null,
    });
    expect(codes({ easyPace: null })).toContain("long_run_untimed");
  });

  it("is capped at 150 minutes", () => {
    const run = plan({ weeklyDistance: 50 });
    expect(run).toMatchObject({ distance: 15, minutes: 150 });
    expect(codes({ weeklyDistance: 50 })).toContain("long_run_time_cap");
  });

  it("grows at most 10 minutes over last week's", () => {
    expect(plan({ lastMinutes: 60 })).toMatchObject({
      distance: 7,
      minutes: 70,
    });
    expect(codes({ lastMinutes: 60 })).toContain("long_run_increase_cap");
    expect(plan({ lastMinutes: 90 }).minutes).toBe(80);
  });

  it("checks the cap after rounding", () => {
    // 37.42 × 40% = 14.97, which rounds up to 15.0 = 150.25 min at 10:01.
    const run = plan({ weeklyDistance: 37.42, easyPace: 601 });
    expect(run.distance).toBe(14.9);
    expect((run.distance * 601) / 60).toBeLessThanOrEqual(150);
  });

  it("holds when volume and quality both ramp", () => {
    expect(plan({ lastMinutes: 60, othersRamping: true }).minutes).toBe(60);
    expect(codes({ lastMinutes: 60, othersRamping: true })).toContain(
      "long_run_hold",
    );
    // Shorter is still fine, e.g. in a deload.
    expect(plan({ lastMinutes: 120, othersRamping: true }).minutes).toBe(80);
  });

  it("never breaks a cap or the share", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 80, noNaN: true }),
        fc.double({ min: 240, max: 900, noNaN: true }),
        fc.option(fc.double({ min: 1, max: 200, noNaN: true })),
        fc.boolean(),
        (weeklyDistance, easyPace, lastMinutes, othersRamping) => {
          const run = plan({
            weeklyDistance,
            easyPace,
            lastMinutes,
            othersRamping,
          });
          const minutes = (run.distance * easyPace) / 60;
          expect(minutes).toBeLessThanOrEqual(150 + 1e-9);
          if (lastMinutes !== null) {
            const grow = othersRamping ? 0 : 10;
            expect(minutes).toBeLessThanOrEqual(
              Math.max(lastMinutes + grow, 0) + 1e-9,
            );
          }
          expect(run.distance).toBeLessThanOrEqual(
            weeklyDistance * config.longRun.share.max + 0.05,
          );
        },
      ),
    );
  });
});
