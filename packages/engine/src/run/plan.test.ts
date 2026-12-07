import type { WeekType } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { planRunWeek, type RunHistory } from "./plan.js";
import { vdotFromRace } from "./vdot.js";

const config = ENGINE_CONFIG.run;
const history = (over: Partial<RunHistory> = {}): RunHistory => ({
  vdot: { value: vdotFromRace(5000, 20 * 60), date: null, source: "setup" },
  setupWeekly: 20,
  weeks: [],
  quality: {},
  lastLongMinutes: null,
  lastQualityType: null,
  fitnessCheckDue: null,
  ...over,
});
const plan = (over: Partial<RunHistory> = {}, weekType: WeekType = "loading") =>
  planRunWeek({
    history: history(over),
    weekType,
    readiness: "green",
    unit: "mi",
    config,
  });

describe("planRunWeek", () => {
  it("splits the week into long, quality and easy runs", () => {
    const { plan: week, qualityType } = plan();
    expect(qualityType).toBe("threshold");
    // 20 mi, up 5% early on: 21 mi.
    const total =
      week.easy.distance!.value +
      week.long.distance!.value +
      week.threshold.distance!.value;
    expect(total).toBeCloseTo(21, 1);
    expect(week.long.distance!.value).toBeCloseTo(8.4, 1);
    expect(week.long.pace?.zone).toBe("easy");
    expect(week.threshold.pace?.zone).toBe("threshold");
    expect(week.threshold.quality?.reps.count).toBeGreaterThan(0);
    expect(week.easy.strides).toEqual(config.quality.strides);
    expect(week.easy.minutes).toBeGreaterThan(0);
  });

  it("alternates from the last quality session done", () => {
    expect(plan({ lastQualityType: "threshold" }).qualityType).toBe(
      "intervals",
    );
    expect(plan({ lastQualityType: "intervals" }).qualityType).toBe(
      "threshold",
    );
    // Without a VDOT there's no planned W, but the types still alternate.
    expect(plan({ vdot: null, lastQualityType: "threshold" }).qualityType).toBe(
      "intervals",
    );
  });

  it("advances quality from the last session's RPE", () => {
    const week = plan({
      quality: {
        threshold: {
          work: 3000,
          advances: 1,
          completed: true,
          rpe: 7,
          date: "2026-11-20",
        },
        intervals: {
          work: 2500,
          advances: 0,
          completed: true,
          rpe: 8,
          date: "2026-11-27",
        },
      },
    }).plan;
    expect(week.threshold.quality?.work).toBeCloseTo(3300);
    expect(week.threshold.quality?.advances).toBe(2);
  });

  it("holds the long run when volume and quality both ramp", () => {
    const loading = { type: "loading" as const, planned: null, actual: 20 };
    const week = plan({
      weeks: [loading, loading, loading],
      lastLongMinutes: 60,
      quality: {
        threshold: {
          work: 3000,
          advances: 1,
          completed: true,
          rpe: 6,
          date: "2026-11-27",
        },
        intervals: {
          work: 3000,
          advances: 1,
          completed: true,
          rpe: 6,
          date: "2026-11-20",
        },
      },
    }).plan;
    expect(week.long.minutes).toBeLessThanOrEqual(60);
    expect(week.long.reasons.map((r) => r.code)).toContain("long_run_hold");
  });

  it("plans by RPE without a VDOT, and nothing without volume", () => {
    const noPace = plan({ vdot: null }).plan;
    expect(noPace.easy.pace).toBeNull();
    expect(noPace.threshold.quality).toBeNull();
    expect(noPace.threshold.distance).not.toBeNull();
    expect(noPace.easy.reasons.map((r) => r.code)).toContain("no_vdot");
    const none = plan({ vdot: null, setupWeekly: null }).plan;
    expect(none.long.distance).toBeNull();
  });

  it("leaves strides off in a deload", () => {
    expect(plan({}, "deload").plan.easy.strides).toBeNull();
  });

  it("keeps a low-mileage taper week inside its cut", () => {
    const week = planRunWeek({
      history: history({
        setupWeekly: 4,
        lastLongMinutes: 90,
        quality: {
          threshold: {
            work: 6000,
            advances: 3,
            completed: true,
            rpe: 7,
            date: "2026-12-28",
          },
        },
      }),
      weekType: "taper",
      readiness: "green",
      unit: "mi",
      config,
      race: {
        race: {
          name: "Half",
          date: "2027-01-17",
          distanceValue: 13.1,
          distanceUnit: "mi",
          startDate: "2026-11-02",
        },
        metres: 21082,
        phase: "taper",
        weekType: "taper",
        block: {
          startDate: "2027-01-04",
          index: 0,
          weekCount: 2,
          name: "Half: taper",
        },
        weeksToRace: 1,
        taperCut: 0.4,
      },
    });
    const { long, easy, threshold } = week.plan;
    expect(week.qualityType).toBe("threshold");
    expect(
      long.distance!.value + easy.distance!.value + threshold.distance!.value,
    ).toBeLessThanOrEqual(2.4 + 0.05);
    expect(long.reasons.map((r) => r.code)).toContain("long_run_quality");
  });

  it("fits a fitness check into a low-mileage week", () => {
    const due = { code: "fitness_check_due", text: "Fitness check." };
    const week = plan({ setupWeekly: 6, fitnessCheckDue: due });
    expect(week.qualityType).toBe("time_trial");
    const { long, easy, time_trial: trial } = week.plan;
    expect(
      long.distance!.value + easy.distance!.value + trial.distance!.value,
    ).toBeLessThanOrEqual(6.3 + 0.05);
    expect(trial.trial?.distance).toEqual({ value: 3.11, unit: "mi" });
    expect(trial.trial?.goalSec).toBeCloseTo(20 * 60, -1);
    expect(trial.pace).toBeNull();
  });
});
