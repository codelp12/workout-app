import type { WeekType } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import type { PainFlag } from "../types.js";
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
const plan = (
  over: Partial<RunHistory> = {},
  weekType: WeekType = "loading",
  pain: PainFlag[] = [],
) =>
  planRunWeek({
    history: history(over),
    weekType,
    readiness: "green",
    unit: "mi",
    config,
    pain,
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

  describe("pain flags", () => {
    const loading = { type: "loading" as const, planned: 20, actual: 20 };
    const ramping: Partial<RunHistory> = {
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
      },
      lastQualityType: "intervals",
    };

    it("freezes volume, quality and the long run at 1–3/10", () => {
      const free = plan(ramping).plan;
      const sore = plan(ramping, "loading", [
        { region: "knee", severity: 2 },
      ]).plan;
      const total = (w: typeof sore) =>
        w.easy.distance!.value +
        w.long.distance!.value +
        w.threshold.distance!.value;
      expect(total(free)).toBeGreaterThan(20);
      expect(total(sore)).toBeCloseTo(20, 1);
      expect(sore.threshold.quality?.work).toBe(3000);
      expect(sore.threshold.quality?.advances).toBe(1);
      expect(sore.long.minutes).toBeLessThanOrEqual(60);
      expect(sore.long.reasons.map((r) => r.code)).toContain("long_run_pain");
      expect(sore.easy.workoutType).toBe("easy");
    });

    it("swaps every run for cross-training at 4+/10", () => {
      const free = plan(ramping).plan;
      const { plan: sore } = plan(ramping, "loading", [
        { region: "ankle_foot", severity: 5 },
        { region: "hip", severity: 2 },
      ]);
      for (const type of ["easy", "long", "threshold"] as const) {
        const run = sore[type];
        expect(run.workoutType).toBe("cross_train");
        expect(run.distance).toBeNull();
        expect(run.quality).toBeNull();
        expect(run.minutes).toBe(free[type].minutes);
        expect(run.reasons).toEqual([
          {
            code: "pain_cross_train",
            text: "Pain 5/10 (ankle/foot): non-impact aerobic work instead (bike, elliptical or pool) at easy effort, or rest.",
          },
        ]);
      }
    });

    it("ignores pain off the lower body, low back included", () => {
      const free = plan(ramping).plan;
      const sore = plan(ramping, "loading", [
        { region: "low_back", severity: 6 },
        { region: "shoulder", severity: 8 },
        { region: "shin", severity: 0 },
      ]).plan;
      expect(sore).toEqual(free);
    });
  });

  describe("daily readiness adjustments", () => {
    it("swaps quality runs for a steady easy run on yellow readiness", () => {
      const yellow = planRunWeek({
        history: history(),
        weekType: "loading",
        readiness: "yellow",
        unit: "mi",
        config: ENGINE_CONFIG.run,
      });
      expect(yellow.plan.threshold.workoutType).toBe("easy");
      expect(yellow.plan.threshold.quality).toBeNull();
      expect(yellow.plan.threshold.reasons.map((r) => r.code)).toContain(
        "readiness_yellow",
      );
      expect(yellow.plan.intervals.workoutType).toBe("easy");
      expect(yellow.plan.long.workoutType).toBe("long");
    });

    it("swaps runs to easy aerobic cross-training on red readiness", () => {
      const red = planRunWeek({
        history: history(),
        weekType: "loading",
        readiness: "red",
        unit: "mi",
        config: ENGINE_CONFIG.run,
      });
      for (const type of ["easy", "long", "threshold", "intervals"] as const) {
        expect(red.plan[type].workoutType).toBe("cross_train");
        expect(red.plan[type].reasons.map((r) => r.code)).toContain(
          "readiness_red",
        );
      }
    });
  });
});
