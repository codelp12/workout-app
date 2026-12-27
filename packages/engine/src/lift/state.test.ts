import {
  addDays,
  DEFAULT_EQUIPMENT,
  MAIN_LIFTS,
  type Onboarding,
} from "@workout-app/shared";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { isLoadable } from "../loads.js";
import type { LiftSessionLog, LiftSet } from "../stubs/lift.js";
import {
  e1rmOf,
  e1rmSeries,
  initLiftEngineState,
  isCalibrating,
  loadFor,
  prescribedLoad,
  sessionEstimate,
  sessionEstimates,
  smoothE1rm,
  updateLiftEngineState,
  type LiftEngineState,
} from "./state.js";

const config = ENGINE_CONFIG.lift;
const [squat = "", bench = ""] = MAIN_LIFTS.map((l) => l.exerciseId);

const set = (
  value: number | null,
  reps: number,
  rir: number | null,
): LiftSet => ({
  load: value === null ? null : { value, unit: "lb" },
  band: null,
  reps,
  rir,
});

const onboarding: Onboarding = {
  completedAt: 0,
  lifts: [
    { exerciseId: squat, load: { value: 50, unit: "lb" }, reps: 8, rir: 2 },
  ],
  run: null,
  climb: null,
};

let index = 0;
const session = (
  localDate: string,
  exerciseId: string,
  sets: {
    load: number | null;
    reps: number;
    rir: number | null;
    warmup?: boolean;
  }[],
): LiftSessionLog => ({
  session: { localDate },
  sets: sets.map((s) => ({
    exerciseId,
    index: index++,
    loadValue: s.load,
    loadUnit: s.load === null ? null : "lb",
    band: null,
    reps: s.reps,
    rir: s.rir,
    isWarmup: s.warmup ?? false,
  })),
});

describe("e1RM formulas", () => {
  it.each([
    [100, 10, 0, 133.333],
    [50, 8, 2, 66.667],
    [60, 5, 3, 76],
    [100, 1, 0, 103.333],
  ])("%d lb × %d at %d RIR is an e1RM of %d", (load, reps, rir, e1rm) => {
    expect(e1rmOf(load, reps, rir)).toBeCloseTo(e1rm, 3);
    expect(loadFor(e1rm, reps, rir)).toBeCloseTo(load, 2);
  });

  it("rounds prescribed e1RM loads down to the rack", () => {
    // 80 ÷ (1 + 10/30) = 60 exactly.
    expect(
      prescribedLoad(
        { value: 80, unit: "lb" },
        8,
        2,
        "lb",
        DEFAULT_EQUIPMENT,
        "dumbbell",
      ),
    ).toEqual({ value: 60, unit: "lb" });
    // 80 ÷ (1 + 11/30) ≈ 58.5, so use 55 rather than 60.
    expect(
      prescribedLoad(
        { value: 80, unit: "lb" },
        8,
        3,
        "lb",
        DEFAULT_EQUIPMENT,
        "dumbbell",
      ),
    ).toEqual({ value: 55, unit: "lb" });
    // 75 ÷ 1.3333 = 56.25 → 55.
    expect(
      prescribedLoad(
        { value: 75, unit: "lb" },
        8,
        2,
        "lb",
        DEFAULT_EQUIPMENT,
        "dumbbell",
      ),
    ).toEqual({ value: 55, unit: "lb" });
    // Below the rack's lightest 5 lb dumbbell, use that lightest weight.
    expect(
      prescribedLoad(
        { value: 6.5, unit: "lb" },
        8,
        3,
        "lb",
        DEFAULT_EQUIPMENT,
        "dumbbell",
      ),
    ).toEqual({ value: 5, unit: "lb" });
  });

  it("converts an e1RM to the prescription's unit", () => {
    const load = prescribedLoad(
      { value: 40, unit: "kg" },
      8,
      2,
      "lb",
      DEFAULT_EQUIPMENT,
      "dumbbell",
    );
    // 40 kg = 88.2 lb, ÷ 1.3333 = 66.1 → 65.
    expect(load).toEqual({ value: 65, unit: "lb" });
  });

  it("returns null when the equipment can't make a load", () => {
    expect(
      prescribedLoad(
        { value: 80, unit: "lb" },
        8,
        2,
        "lb",
        { ...DEFAULT_EQUIPMENT, dumbbells: null },
        "dumbbell",
      ),
    ).toBeNull();
  });

  it("always prescribes a loadable dumbbell", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 7, max: 150, noNaN: true }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 0, max: 4 }),
        (e1rm, reps, rir) => {
          const load = prescribedLoad(
            { value: e1rm, unit: "lb" },
            reps,
            rir,
            "lb",
            DEFAULT_EQUIPMENT,
            "dumbbell",
          );
          return (
            load === null ||
            isLoadable(DEFAULT_EQUIPMENT, "dumbbell", load.value)
          );
        },
      ),
    );
  });
});

describe("sessionEstimate", () => {
  it("takes the best hard set", () => {
    expect(
      sessionEstimate(
        [set(50, 10, 2), set(55, 8, 1), set(55, 6, 0)],
        "lb",
        config,
      ),
    ).toBeCloseTo(e1rmOf(55, 8, 2));
  });

  it.each([
    ["over 12 reps", [set(30, 13, 0)]],
    ["no load", [set(null, 10, 2)]],
    ["no sets", []],
  ])("ignores sets with %s", (_name, sets) => {
    expect(sessionEstimate(sets, "lb", config)).toBeNull();
  });

  it("counts not-to-failure sets, at RIR min(2, 12 − reps), as a lower bound", () => {
    expect(sessionEstimates([set(35, 10, 3)], "lb", config)).toEqual({
      exact: null,
      bound: e1rmOf(35, 10, 2),
    });
    expect(sessionEstimates([set(30, 12, 1)], "lb", config).bound).toBe(
      e1rmOf(30, 12, 0),
    );
    // Older sets logged at RIR 2, 3 or 4 all read as "not to failure".
    for (const rir of [1, 2, 3, 4]) {
      expect(sessionEstimates([set(30, 6, rir)], "lb", config)).toEqual({
        exact: null,
        bound: e1rmOf(30, 6, 2),
      });
    }
    expect(sessionEstimate([set(30, 6, 2), set(30, 6, 4)], "lb", config)).toBe(
      e1rmOf(30, 6, 2),
    );
  });

  it("counts a missed session's sets as exact, so they can lower the e1RM", () => {
    expect(sessionEstimates([set(30, 6, 2)], "lb", config, true)).toEqual({
      exact: e1rmOf(30, 6, 2),
      bound: null,
    });
  });

  it("counts a to-failure set as exact at RIR 0", () => {
    expect(sessionEstimates([set(30, 6, 0)], "lb", config)).toEqual({
      exact: e1rmOf(30, 6, 0),
      bound: null,
    });
  });

  it("counts a not-to-failure set at RIR 2", () => {
    expect(sessionEstimate([set(30, 10, 2)], "lb", config)).toBeCloseTo(42);
  });

  it("counts a set with no RIR as RIR 0", () => {
    expect(sessionEstimate([set(60, 6, null)], "lb", config)).toBeCloseTo(72);
  });

  it("converts each set to the given unit", () => {
    expect(
      sessionEstimate(
        [{ ...set(null, 6, 0), load: { value: 30, unit: "kg" } }],
        "lb",
        config,
      ),
    ).toBeCloseTo(30 * 2.20462262 * 1.2, 3);
  });
});

describe("smoothE1rm", () => {
  it.each([
    // previous, estimate, calibrating, expected
    [100, 102, false, 100.6], // up: 100 + 0.3 × 2
    [100, 120, false, 103], // up 6, capped at +3%
    [100, 120, true, 101.5], // calibration caps at +1.5%
    [100, 90, false, 95], // down: 100 − 0.5 × 10, no cap
    [100, 90, true, 95],
    [100, 100, false, 100],
  ])(
    "%d toward %d (calibrating %s) is %d",
    (previous, estimate, calibrating, expected) => {
      expect(smoothE1rm(previous, estimate, calibrating, config)).toBeCloseTo(
        expected,
      );
    },
  );

  it("never rises more than the cap and never overshoots the estimate", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.boolean(),
        (previous, estimate, calibrating) => {
          const next = smoothE1rm(previous, estimate, calibrating, config);
          const cap = calibrating ? config.calibration.maxRise : config.maxRise;
          const low = Math.min(previous, estimate);
          const high = Math.max(previous, estimate);
          return (
            next <= previous * (1 + cap) + 1e-9 &&
            next >= low - 1e-9 &&
            next <= high + 1e-9
          );
        },
      ),
    );
  });
});

describe("calibration", () => {
  it("lasts 14 days from the first logged session", () => {
    const first = { firstLoggedDate: "2026-11-02" };
    expect(isCalibrating({ firstLoggedDate: null }, "2026-11-02", config)).toBe(
      true,
    );
    expect(isCalibrating(first, "2026-11-02", config)).toBe(true);
    expect(isCalibrating(first, "2026-11-15", config)).toBe(true);
    expect(isCalibrating(first, "2026-11-16", config)).toBe(false);
  });
});

describe("lift engine state", () => {
  it("starts from the onboarding answers", () => {
    const state = initLiftEngineState(onboarding, config);
    expect(state.exercises[squat]).toEqual({
      e1rm: {
        value: expect.closeTo(e1rmOf(50, 8, 2), 3) as number,
        unit: "lb",
      },
      confidence: 0.3,
      exposures: [{ date: "", source: "onboarding", sets: [set(50, 8, 2)] }],
      firstLoggedDate: null,
      stallCount: 0,
      lastStallDate: null,
      lastIncreaseDate: null,
      lastOutcome: null,
      missStreak: 0,
      plateaus: 0,
      plateau: null,
      blockStall: null,
      blockProgress: null,
    });
    expect(initLiftEngineState(null, config)).toEqual({ exercises: {} });
  });

  it("starts from logged history when there are no answers", () => {
    const state = updateLiftEngineState(
      initLiftEngineState(null, config),
      session("2026-11-02", bench, [
        { load: 20, reps: 10, rir: null, warmup: true },
        { load: 45, reps: 8, rir: 2 },
      ]),
      config,
    );
    const bench1 = state.exercises[bench];
    expect(bench1?.e1rm?.value).toBeCloseTo(60);
    expect(bench1?.confidence).toBeCloseTo(0.3);
    expect(bench1?.firstLoggedDate).toBe("2026-11-02");
    expect(bench1?.exposures).toHaveLength(1);
    expect(bench1?.exposures[0]?.sets).toHaveLength(1);
    expect(bench1?.lastIncreaseDate).toBeNull();
  });

  it("smooths toward each session, capped tighter while calibrating", () => {
    let state = initLiftEngineState(onboarding, config);
    // e1RM 66.7; a strong first session bounds 80 but calibration caps +1.5%.
    state = updateLiftEngineState(
      state,
      session("2026-11-02", squat, [{ load: 60, reps: 8, rir: 2 }]),
      config,
    );
    const day1 = e1rmOf(50, 8, 2) * 1.015;
    expect(state.exercises[squat]?.e1rm?.value).toBeCloseTo(day1);
    expect(state.exercises[squat]?.lastIncreaseDate).toBe("2026-11-02");
    expect(state.exercises[squat]?.confidence).toBeCloseTo(0.51);
    // Past calibration the cap is +3%.
    state = updateLiftEngineState(
      state,
      session("2026-11-16", squat, [{ load: 60, reps: 8, rir: 2 }]),
      config,
    );
    expect(state.exercises[squat]?.e1rm?.value).toBeCloseTo(day1 * 1.03);
    // A bad day to failure drops it by half the gap.
    const before = state.exercises[squat]?.e1rm?.value ?? 0;
    state = updateLiftEngineState(
      state,
      session("2026-11-23", squat, [{ load: 40, reps: 8, rir: 0 }]),
      config,
    );
    expect(state.exercises[squat]?.e1rm?.value).toBeCloseTo(
      before - 0.5 * (before - e1rmOf(40, 8, 0)),
    );
    expect(state.exercises[squat]?.lastIncreaseDate).toBe("2026-11-16");
  });

  it("recalibrates to a weaker session after 14+ days off", () => {
    const after = (gap: number, rir: number | null = 0) => {
      let state = initLiftEngineState(null, config);
      state = updateLiftEngineState(
        state,
        session("2026-11-02", squat, [{ load: 60, reps: 8, rir: 2 }]),
        config,
      );
      return updateLiftEngineState(
        state,
        session(addDays("2026-11-02", gap), squat, [
          { load: 40, reps: 8, rir },
        ]),
        config,
      ).exercises[squat]?.e1rm?.value;
    };
    expect(after(14)).toBeCloseTo(e1rmOf(40, 8, 0));
    expect(after(13)).toBeCloseTo(
      e1rmOf(60, 8, 2) - 0.5 * (e1rmOf(60, 8, 2) - e1rmOf(40, 8, 0)),
    );
    // A session not to failure only bounds the e1RM, so it can't recalibrate
    // downward after a layoff.
    expect(after(14, 2)).toBeCloseTo(e1rmOf(60, 8, 2));
  });

  it("never lowers the e1RM below a session's lower bound", () => {
    const start = initLiftEngineState(onboarding, config);
    const before = start.exercises[squat]!.e1rm!.value;
    const state = updateLiftEngineState(
      start,
      session("2026-11-02", squat, [
        { load: 40, reps: 8, rir: 0 },
        { load: 45, reps: 9, rir: 3 },
      ]),
      config,
    );
    expect(state.exercises[squat]?.e1rm?.value).toBeCloseTo(
      before - 0.5 * (before - e1rmOf(45, 9, 2)),
    );
  });

  it("takes the capped rise when every set tops the range at 3+", () => {
    const start = initLiftEngineState(onboarding, config);
    const before = start.exercises[squat]!.e1rm!.value;
    const logged = session("2026-11-02", squat, [
      { load: 40, reps: 8, rir: 3 },
    ]);
    const target = {
      load: { value: 40, unit: "lb" as const },
      band: null,
      sets: 1,
      repMin: 6,
      repMax: 8,
      targetRir: 3,
    };
    const state = updateLiftEngineState(
      start,
      { ...logged, targets: { [squat]: target } },
      config,
    );
    // e1rmOf(40, 8, 3) is below the e1RM, but the lifter outgrew the load.
    expect(state.exercises[squat]?.e1rm?.value).toBeCloseTo(
      before * (1 + config.calibration.maxRise),
    );
  });

  it("keeps the e1RM when a session has no loaded hard set", () => {
    const start = initLiftEngineState(onboarding, config);
    const state = updateLiftEngineState(
      start,
      session("2026-11-02", squat, [{ load: 20, reps: 15, rir: 2 }]),
      config,
    );
    expect(state.exercises[squat]?.e1rm).toEqual(start.exercises[squat]?.e1rm);
    expect(state.exercises[squat]?.confidence).toBe(0.3);
    expect(state.exercises[squat]?.exposures).toHaveLength(2);
  });

  it("does not let a deload top reset stall bookkeeping", () => {
    const initial = initLiftEngineState(onboarding, config).exercises[squat]!;
    const start: LiftEngineState = {
      exercises: {
        [squat]: {
          ...initial,
          stallCount: 2,
          lastStallDate: "2026-11-02",
          lastOutcome: "stalled",
          missStreak: 1,
          plateau: { action: "back_off", startedOn: "2026-10-20" },
        },
      },
    };
    const target = {
      sets: 1,
      repMin: 8,
      repMax: 12,
      targetRir: 2,
      load: { value: 60, unit: "lb" as const },
      band: null,
    };
    const state = updateLiftEngineState(
      start,
      {
        ...session("2026-11-09", squat, [{ load: 60, reps: 12, rir: 2 }]),
        targets: { [squat]: target },
      },
      config,
      { weekTypeOf: () => "deload" },
    );
    const updated = updateLiftEngineState(
      state,
      {
        ...session("2026-11-16", squat, [{ load: 60, reps: 10, rir: 2 }]),
        targets: { [squat]: target },
      },
      config,
      { weekTypeOf: () => "deload" },
    );
    expect(state.exercises[squat]).toMatchObject({
      stallCount: 2,
      lastStallDate: "2026-11-02",
      lastOutcome: "stalled",
      missStreak: 1,
      plateau: { action: "back_off", startedOn: "2026-10-20" },
    });
    expect(state.exercises[squat]?.exposures.at(-1)?.deload).toBe(true);
    expect(updated.exercises[squat]?.e1rm?.value).toBeGreaterThan(
      initial.e1rm!.value,
    );
  });

  it("does not start a miss streak from a deload miss", () => {
    const start = initLiftEngineState(null, config);
    const target = {
      sets: 1,
      repMin: 8,
      repMax: 12,
      targetRir: 2,
      load: { value: 60, unit: "lb" as const },
      band: null,
    };
    const state = updateLiftEngineState(
      start,
      {
        ...session("2026-11-09", squat, [{ load: 60, reps: 6, rir: 0 }]),
        targets: { [squat]: target },
      },
      config,
      { weekTypeOf: () => "deload" },
    );
    expect(state.exercises[squat]).toMatchObject({
      missStreak: 0,
      stallCount: 0,
      lastOutcome: null,
      lastStallDate: null,
    });
  });

  it("keeps the last few exposures", () => {
    let state = initLiftEngineState(onboarding, config);
    for (let day = 10; day < 20; day++) {
      state = updateLiftEngineState(
        state,
        session(`2026-11-${day}`, squat, [{ load: 50, reps: 8, rir: 2 }]),
        config,
      );
    }
    const exposures = state.exercises[squat]?.exposures ?? [];
    expect(exposures).toHaveLength(config.exposuresKept);
    expect(exposures.at(-1)?.date).toBe("2026-11-19");
  });

  it("ignores a session older than the latest exposure", () => {
    const later = updateLiftEngineState(
      initLiftEngineState(null, config),
      session("2026-11-09", bench, [{ load: 45, reps: 8, rir: 2 }]),
      config,
    );
    expect(
      updateLiftEngineState(
        later,
        session("2026-11-02", bench, [{ load: 60, reps: 8, rir: 2 }]),
        config,
      ),
    ).toEqual(later);
  });

  it("is deterministic and never mutates its input", () => {
    const start = initLiftEngineState(onboarding, config);
    const copy = JSON.parse(JSON.stringify(start)) as typeof start;
    const log = session("2026-11-02", squat, [{ load: 55, reps: 8, rir: 2 }]);
    expect(updateLiftEngineState(start, log, config)).toEqual(
      updateLiftEngineState(start, log, config),
    );
    expect(start).toEqual(copy);
  });
});

describe("e1rmSeries", () => {
  it("has a point per exercise per day trained, after that day's sessions", () => {
    const points = e1rmSeries(
      onboarding,
      "2026-11-01",
      [
        session("2026-11-04", squat, [{ load: 50, reps: 8, rir: 2 }]),
        session("2026-11-02", bench, [{ load: 45, reps: 8, rir: 2 }]),
        session("2026-11-02", bench, [{ load: 50, reps: 8, rir: 2 }]),
        session("2026-11-03", bench, [
          { load: 10, reps: 12, rir: null, warmup: true },
        ]),
      ],
      config,
    );
    expect(
      points.map((p) => [p.date, p.exerciseId === squat ? "squat" : "bench"]),
    ).toEqual([
      ["2026-11-01", "squat"],
      ["2026-11-02", "bench"],
      ["2026-11-04", "squat"],
    ]);
    // Bench: 60 from the first session, then +1.5% toward 66.7 in calibration.
    expect(points[1]?.e1rm.value).toBeCloseTo(60 * 1.015);
    expect(points[1]?.confidence).toBeCloseTo(0.51);
  });

  it("leaves out the onboarding point without a date", () => {
    expect(e1rmSeries(onboarding, null, [], config)).toEqual([]);
  });
});
