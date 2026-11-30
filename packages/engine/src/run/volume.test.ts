import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import type { Readiness } from "../types.js";
import { weeklyVolume, type VolumeInput, type VolumeWeek } from "./volume.js";

const config = ENGINE_CONFIG.run;
const week = (actual: number, planned: number | null = null): VolumeWeek => ({
  type: "loading",
  planned,
  actual,
});
const plan = (over: Partial<VolumeInput>) =>
  weeklyVolume({
    history: [],
    setupWeekly: null,
    weekType: "loading",
    readiness: "green",
    config,
    ...over,
  });
const codes = (input: Partial<VolumeInput>) =>
  plan(input).reasons.map((r) => r.code);

describe("weeklyVolume", () => {
  it("starts from setup, 5% up in the first weeks", () => {
    expect(plan({ setupWeekly: 10 }).distance).toBe(10.5);
    expect(codes({ setupWeekly: 10 })).toEqual(["setup_volume", "early_rise"]);
    expect(plan({ history: [week(10)] }).distance).toBe(10.5);
  });

  it("has nothing to plan without history or setup", () => {
    expect(plan({}).distance).toBeNull();
    expect(plan({ setupWeekly: 0 }).distance).toBeNull();
  });

  it("rises up to 10% over the trailing four loading weeks", () => {
    const history = [week(4), week(10), week(10), week(12), week(8)];
    expect(plan({ history }).distance).toBe(11);
    expect(codes({ history })).toEqual(["trailing_volume", "volume_rise"]);
  });

  it("leaves deload weeks out of the base, and cuts 20% in one", () => {
    const history = [
      week(10),
      week(10),
      { ...week(8), type: "deload" as const },
    ];
    expect(plan({ history }).distance).toBe(11);
    expect(plan({ history, weekType: "deload" }).distance).toBe(8);
  });

  it("rises 5% on yellow and holds on red", () => {
    const history = [week(10), week(10), week(10)];
    expect(plan({ history, readiness: "yellow" }).distance).toBe(10.5);
    expect(plan({ history, readiness: "red" }).distance).toBe(10);
  });

  it("never rises more than the cap on last week's plan", () => {
    const history = [week(10, 10), week(10, 10), week(16, 11)];
    expect(plan({ history }).distance).toBe(12.1);
  });

  it("doesn't make up a missed week", () => {
    const missed = [week(10, 10), week(10, 10), week(0, 11)];
    const kept = [week(10, 10), week(10, 10), week(11, 11)];
    expect(plan({ history: missed }).distance).toBeLessThanOrEqual(
      plan({ history: kept }).distance!,
    );
    expect(plan({ history: [week(10), week(10), week(4)] }).distance).toBe(8.8);
  });

  const weeks = fc.array(
    fc.record({
      type: fc.constantFrom("loading" as const, "deload" as const),
      planned: fc.option(fc.double({ min: 1, max: 60, noNaN: true })),
      actual: fc.double({ min: 0, max: 60, noNaN: true }),
    }),
    { maxLength: 12 },
  );
  const readiness = fc.constantFrom<Readiness>("green", "yellow", "red");

  it("never rises over 10% of the base or the last plan", () => {
    fc.assert(
      fc.property(weeks, readiness, (history, ready) => {
        const loading = history
          .filter((w) => w.type === "loading")
          .slice(-config.volume.trailingWeeks);
        const logged = loading.filter((w) => w.actual > 0);
        const distance = plan({
          history,
          setupWeekly: 10,
          readiness: ready,
        }).distance!;
        const base = logged.length
          ? logged.reduce((s, w) => s + w.actual, 0) / logged.length
          : 10;
        expect(distance).toBeLessThanOrEqual(base * 1.1 + 0.05);
        const last = loading.at(-1)?.planned;
        if (last) expect(distance).toBeLessThanOrEqual(last * 1.1 + 0.05);
      }),
    );
  });

  it("is lower in a deload than in a loading week (past rounding)", () => {
    fc.assert(
      fc.property(weeks, (history) => {
        const deload = plan({ history, setupWeekly: 10, weekType: "deload" });
        const loading = plan({ history, setupWeekly: 10 });
        expect(deload.distance!).toBeLessThanOrEqual(loading.distance!);
        if (loading.distance! >= 1) {
          expect(deload.distance!).toBeLessThan(loading.distance!);
        }
      }),
    );
  });
});
