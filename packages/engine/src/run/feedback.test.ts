import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { runFeedback, type LoggedRun } from "./feedback.js";

const config = ENGINE_CONFIG.run;
const easyPlan = {
  workoutType: "easy" as const,
  distance: { value: 4, unit: "mi" as const },
  minutes: 38,
  pace: { zone: "easy" as const, min: 540, max: 600 },
};
const run = (over: Partial<LoggedRun> = {}): LoggedRun => ({
  workoutType: "easy",
  distance: 4,
  unit: "mi",
  durationSec: 4 * 570,
  splits: [],
  ...over,
});
const codes = (r: ReturnType<typeof runFeedback>) => r.map((x) => x.code);

describe("runFeedback", () => {
  it("compares distance, time and pace with the plan", () => {
    const feedback = runFeedback({
      planned: easyPlan,
      run: run(),
      week: null,
      config,
    });
    expect(feedback.map((r) => r.text)).toEqual([
      "Distance: 4 mi of 4 mi planned.",
      "Time: 38 min of about 38 planned.",
      "Pace: 9:30/mi against 9:00–10:00/mi.",
    ]);
  });

  it("says slow down when an easy run is over 15 s/mi too fast", () => {
    const fast = (sec: number) =>
      codes(
        runFeedback({
          planned: easyPlan,
          run: run({ durationSec: 4 * sec }),
          week: null,
          config,
        }),
      );
    expect(fast(530)).not.toContain("slow_down");
    expect(fast(520)).toContain("slow_down");
    // Same pace on a threshold run is fine.
    expect(
      codes(
        runFeedback({
          planned: { ...easyPlan, workoutType: "threshold" },
          run: run({ workoutType: "threshold", durationSec: 4 * 520 }),
          week: null,
          config,
        }),
      ),
    ).not.toContain("slow_down");
  });

  it("compares in the logged unit", () => {
    const feedback = runFeedback({
      planned: easyPlan,
      run: run({ unit: "km", distance: 6.44, durationSec: 4 * 570 }),
      week: null,
      config,
    });
    expect(feedback[2]?.text).toBe("Pace: 5:54/km against 5:36–6:13/km.");
  });

  it("rates a quality run's rep consistency", () => {
    const reps = (...secs: number[]) =>
      runFeedback({
        planned: null,
        run: run({
          workoutType: "intervals",
          splits: secs.map((durationSec) => ({
            distanceValue: 0.5,
            durationSec,
          })),
        }),
        week: null,
        config,
      });
    expect(codes(reps(200, 202, 201))).toEqual(["reps_even"]);
    expect(reps(200, 215)[0]?.text).toBe(
      "Reps varied by 30 s/mi. Aim to hold the same pace on every rep.",
    );
  });

  it("shows the week's volume against the plan", () => {
    const feedback = runFeedback({
      planned: null,
      run: run(),
      week: { planned: 15, actual: 9.04, unit: "mi" },
      config,
    });
    expect(feedback.map((r) => r.text)).toContain(
      "This week: 9 mi of 15 mi planned. Missed runs aren't made up.",
    );
  });

  it("compares a time trial with its all-out part and goal", () => {
    const feedback = runFeedback({
      planned: {
        workoutType: "time_trial",
        distance: { value: 5, unit: "mi" },
        minutes: 40,
        pace: null,
        trial: { distance: { value: 3.11, unit: "mi" }, goalSec: 1200 },
      },
      run: run({
        workoutType: "time_trial",
        distance: 3.11,
        durationSec: 1190,
      }),
      week: null,
      config,
    });
    expect(feedback.map((r) => r.text)).toEqual([
      "Distance: 3.1 mi of the 3.1 mi time trial.",
      "Time: 19:50 against a goal of about 20:00.",
    ]);
  });

  it("compares only a quality run's reps with the target pace", () => {
    const planned = {
      workoutType: "intervals" as const,
      distance: { value: 5, unit: "mi" as const },
      pace: { zone: "interval" as const, min: 390, max: 410 },
      quality: {
        work: 3000,
        advances: 0,
        reps: { count: 3, minutes: 3, recoveryMinutes: 3 },
      },
    };
    const feedback = (splits: number) =>
      codes(
        runFeedback({
          planned,
          run: run({
            workoutType: "intervals",
            durationSec: 5 * 540,
            splits: Array.from({ length: splits }, () => ({
              distanceValue: 0.5,
              durationSec: 200,
            })),
          }),
          week: null,
          config,
        }),
      );
    expect(feedback(3)).toEqual([
      "distance_vs_plan",
      "rep_pace_vs_plan",
      "reps_even",
    ]);
    // Five mile splits for three reps aren't the reps.
    expect(feedback(5)).toEqual(["distance_vs_plan"]);
  });

  it("doesn't compare a run logged as another type with the plan", () => {
    const feedback = runFeedback({
      planned: { ...easyPlan, workoutType: "intervals" },
      run: run({ durationSec: 4 * 400 }),
      week: null,
      config,
    });
    expect(feedback).toEqual([]);
  });
});
