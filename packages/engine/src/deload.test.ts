import { addDays } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "./config.js";
import { assessReactiveDeload, type ReactiveDeloadInput } from "./deload.js";
import { updateLiftEngineState, type LiftEngineState } from "./lift/state.js";
import type { LiftTarget } from "./stubs/lift.js";

const BLOCK_START = "2026-11-02";
const WEEK_3 = addDays(BLOCK_START, 14); // 2026-11-16 (index 2)

const exercises = [
  { id: "bench", progressionModel: "e1rm_rir" as const },
  { id: "squat", progressionModel: "e1rm_rir" as const },
  { id: "curl", progressionModel: "double_progression" as const },
];

const emptyLift: LiftEngineState = { exercises: {} };

const liftLog = (
  date: string,
  exerciseId: string,
  loadValue: number,
  reps: number,
  rir: number,
) => ({
  session: { localDate: date },
  sets: [
    {
      exerciseId,
      index: 0,
      loadValue,
      loadUnit: "lb" as const,
      band: null,
      reps,
      rir,
      isWarmup: false,
    },
  ],
});

const foldLifts = (logs: ReturnType<typeof liftLog>[]): LiftEngineState =>
  logs.reduce<LiftEngineState>(
    (state, log) => updateLiftEngineState(state, log, ENGINE_CONFIG.lift),
    emptyLift,
  );

const checkin = (
  date: string,
  overrides: {
    sleep?: number;
    energy?: number;
    soreness?: {
      legs: number;
      upperPush: number;
      upperPull: number;
      forearmsFingers: number;
    };
  } = {},
) => ({
  date,
  sleep: overrides.sleep ?? 4,
  energy: overrides.energy ?? 4,
  soreness: overrides.soreness ?? {
    legs: 0,
    upperPush: 0,
    upperPull: 0,
    forearmsFingers: 0,
  },
  motivation: null,
  painFlags: [],
  deletedAt: null,
});

/** 10 healthy baseline check-ins before the trailing 7-day window. */
const healthyBaseline = (weekStart: string) =>
  Array.from({ length: 10 }, (_, i) =>
    checkin(addDays(weekStart, -17 + i), {
      sleep: i % 2 === 0 ? 4 : 5,
      energy: i % 2 === 0 ? 4 : 5,
    }),
  );

const baseInput = (
  overrides: Partial<ReactiveDeloadInput> = {},
): ReactiveDeloadInput => ({
  blockId: "block-1",
  blockStart: BLOCK_START,
  blockWeekCount: 4,
  weekIndex: 2,
  weekStart: WEEK_3,
  priorWeeks: [],
  liftState: emptyLift,
  exercises,
  sessions: [],
  checkins: [],
  ...overrides,
});

describe("assessReactiveDeload", () => {
  it("does not trigger when fewer than 2 signals hold", () => {
    const checkins = [
      ...healthyBaseline(WEEK_3),
      checkin(addDays(WEEK_3, -3), { sleep: 1, energy: 1 }),
      checkin(addDays(WEEK_3, -2), { sleep: 1, energy: 1 }),
      checkin(addDays(WEEK_3, -1), { sleep: 1, energy: 1 }),
    ];
    const res = assessReactiveDeload(baseInput({ checkins }));
    expect(res.signals.map((s) => s.code)).toEqual(["low_readiness_days"]);
    expect(res.triggered).toBe(false);
    expect(res.summary).toBeNull();
  });

  it("detects falling e1RM on 2+ main lifts and rising RPE with flat performance", () => {
    const liftState = foldLifts([
      liftLog(addDays(BLOCK_START, 0), "bench", 100, 8, 2),
      liftLog(addDays(BLOCK_START, 2), "squat", 120, 8, 2),
      // The drop is to failure, so it reads as exact and can lower the e1RM.
      liftLog(addDays(BLOCK_START, 8), "bench", 95, 7, 0),
      liftLog(addDays(BLOCK_START, 10), "squat", 110, 7, 0),
    ]);
    const sessions = [
      { localDate: addDays(WEEK_3, -12), rpe: 6 },
      { localDate: addDays(WEEK_3, -10), rpe: 6 },
      { localDate: addDays(WEEK_3, -5), rpe: 8 },
      { localDate: addDays(WEEK_3, -2), rpe: 8.5 },
    ];
    const res = assessReactiveDeload(baseInput({ liftState, sessions }));
    expect(res.signals.map((s) => s.code)).toEqual([
      "falling_e1rm",
      "rising_rpe_flat_perf",
    ]);
    expect(res.triggered).toBe(true);
    expect(res.summary).toContain("e1RM falling on 2 main lifts");
    expect(res.summary).toContain("session RPE rose by");
  });

  it("does not treat easy 3+ RIR lower-bound sets as falling strength", () => {
    const liftState = foldLifts([
      liftLog(addDays(BLOCK_START, 0), "bench", 100, 8, 1),
      liftLog(addDays(BLOCK_START, 2), "squat", 120, 8, 1),
      // Logged at RIR 3+ (only a lower bound, not an exact strength measurement).
      liftLog(addDays(BLOCK_START, 8), "bench", 90, 5, 3),
      liftLog(addDays(BLOCK_START, 10), "squat", 100, 5, 3),
    ]);
    const res = assessReactiveDeload(baseInput({ liftState }));
    expect(res.signals.map((s) => s.code)).not.toContain("falling_e1rm");
  });

  it("retains earlier block strength peaks past the 6-exposure state window when liftLogs are provided", () => {
    const week5 = addDays(BLOCK_START, 28);
    // Peak on day 0, then 6 lower sessions (7 total > exposuresKept = 6).
    const logs = [
      liftLog(addDays(BLOCK_START, 0), "bench", 120, 8, 1),
      liftLog(addDays(BLOCK_START, 0), "squat", 150, 8, 1),
      ...[3, 7, 10, 14, 17, 21].flatMap((d) => [
        liftLog(addDays(BLOCK_START, d), "bench", 100, 8, 0),
        liftLog(addDays(BLOCK_START, d), "squat", 130, 8, 0),
      ]),
    ];
    const liftState = foldLifts(logs);
    const res = assessReactiveDeload(
      baseInput({
        blockWeekCount: 6,
        weekIndex: 4,
        weekStart: week5,
        liftState,
        liftLogs: logs,
      }),
    );
    expect(res.signals.map((s) => s.code)).toContain("falling_e1rm");
  });

  it("sees falling e1RM in a session missed at the prescribed load", () => {
    const planned = (load: number): LiftTarget => ({
      load: { value: load, unit: "lb" },
      band: null,
      sets: 1,
      repMin: 8,
      repMax: 12,
      targetRir: 2,
      rampSets: 0,
    });
    const withTarget = (log: ReturnType<typeof liftLog>, load: number) => ({
      ...log,
      targets: { [log.sets[0]!.exerciseId]: planned(load) },
    });
    const liftState = foldLifts([
      liftLog(addDays(BLOCK_START, 0), "bench", 100, 8, 1),
      liftLog(addDays(BLOCK_START, 2), "squat", 120, 8, 1),
      // Not to failure but short of the planned reps: judged missed, so it
      // counts as exact and can lower the e1RM.
      withTarget(liftLog(addDays(BLOCK_START, 8), "bench", 95, 5, 1), 95),
      withTarget(liftLog(addDays(BLOCK_START, 10), "squat", 110, 5, 1), 110),
    ]);
    const res = assessReactiveDeload(baseInput({ liftState }));
    expect(res.signals.map((s) => s.code)).toContain("falling_e1rm");
  });

  it("ignores rising RPE when lift performance actually improved", () => {
    const liftState = foldLifts([
      liftLog(addDays(BLOCK_START, 0), "bench", 100, 6, 2),
      liftLog(addDays(WEEK_3, -3), "bench", 110, 8, 2),
    ]);
    const sessions = [
      { localDate: addDays(WEEK_3, -12), rpe: 6 },
      { localDate: addDays(WEEK_3, -10), rpe: 6 },
      { localDate: addDays(WEEK_3, -5), rpe: 8 },
      { localDate: addDays(WEEK_3, -2), rpe: 8.5 },
    ];
    const res = assessReactiveDeload(baseInput({ liftState, sessions }));
    expect(res.signals.map((s) => s.code)).not.toContain(
      "rising_rpe_flat_perf",
    );
  });

  it("ignores rising RPE when unweighted lift reps improved at the same resistance", () => {
    const unweightedLog = (date: string, reps: number) => ({
      session: { localDate: date },
      sets: [
        {
          exerciseId: "curl",
          index: 0,
          loadValue: null,
          loadUnit: null,
          band: null,
          reps,
          rir: 2,
          isWarmup: false,
        },
      ],
    });
    const liftState = [
      unweightedLog(addDays(BLOCK_START, 0), 8),
      unweightedLog(addDays(WEEK_3, -3), 10),
    ].reduce<LiftEngineState>(
      (state, log) => updateLiftEngineState(state, log, ENGINE_CONFIG.lift),
      emptyLift,
    );
    const sessions = [
      { localDate: addDays(WEEK_3, -12), rpe: 6 },
      { localDate: addDays(WEEK_3, -10), rpe: 6 },
      { localDate: addDays(WEEK_3, -5), rpe: 8 },
      { localDate: addDays(WEEK_3, -2), rpe: 8.5 },
    ];
    const res = assessReactiveDeload(baseInput({ liftState, sessions }));
    expect(res.signals.map((s) => s.code)).not.toContain(
      "rising_rpe_flat_perf",
    );

    // Gaining 1 rep while losing 2 RIR (8@2 -> 9@0) is harder, not progress.
    const harderState = [
      unweightedLog(addDays(BLOCK_START, 0), 8),
      {
        session: { localDate: addDays(WEEK_3, -3) },
        sets: [
          {
            exerciseId: "curl",
            index: 0,
            loadValue: null,
            loadUnit: null,
            band: null,
            reps: 9,
            rir: 0,
            isWarmup: false,
          },
        ],
      },
    ].reduce<LiftEngineState>(
      (state, log) => updateLiftEngineState(state, log, ENGINE_CONFIG.lift),
      emptyLift,
    );
    const harderRes = assessReactiveDeload(
      baseInput({ liftState: harderState, sessions }),
    );
    expect(harderRes.signals.map((s) => s.code)).toContain(
      "rising_rpe_flat_perf",
    );
  });

  it("detects 3+ yellow/red readiness days and persistent soreness in the last 7 days", () => {
    const sore = { legs: 2, upperPush: 1, upperPull: 0, forearmsFingers: 0 };
    const checkins = [
      ...healthyBaseline(WEEK_3),
      checkin(addDays(WEEK_3, -5), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(WEEK_3, -4), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(WEEK_3, -3), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(WEEK_3, -1), { sleep: 4, energy: 4, soreness: sore }),
    ];
    const res = assessReactiveDeload(baseInput({ checkins }));
    expect(res.signals.map((s) => s.code)).toEqual([
      "low_readiness_days",
      "persistent_soreness",
    ]);
    expect(res.triggered).toBe(true);
    expect(res.summary).toContain("readiness yellow or red on 3");
    expect(res.summary).toContain("persistent soreness on 4");
  });

  it("blocks reactive deloads in the first two weeks of a block", () => {
    const sore = { legs: 3, upperPush: 2, upperPull: 2, forearmsFingers: 1 };
    const week2 = addDays(BLOCK_START, 7);
    const checkins = [
      ...healthyBaseline(week2),
      checkin(addDays(week2, -5), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week2, -4), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week2, -3), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week2, -1), { sleep: 1, energy: 1, soreness: sore }),
    ];
    const res = assessReactiveDeload(
      baseInput({ weekIndex: 1, weekStart: week2, checkins }),
    );
    expect(res.signals.length).toBeGreaterThanOrEqual(2);
    expect(res.triggered).toBe(false);
    expect(res.blockedBy).toBe("first_two_weeks");
  });

  it("blocks a second reactive deload in the same block", () => {
    const sore = { legs: 3, upperPush: 2, upperPull: 2, forearmsFingers: 1 };
    const week4 = addDays(BLOCK_START, 21);
    const checkins = [
      ...healthyBaseline(week4),
      checkin(addDays(week4, -5), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week4, -4), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week4, -3), { sleep: 1, energy: 1, soreness: sore }),
      checkin(addDays(week4, -1), { sleep: 1, energy: 1, soreness: sore }),
    ];
    const res = assessReactiveDeload(
      baseInput({
        blockWeekCount: 5,
        weekIndex: 3,
        weekStart: week4,
        priorWeeks: [
          {
            blockId: "block-1",
            startDate: WEEK_3,
            type: "deload",
            deletedAt: null,
          },
        ],
        checkins,
      }),
    );
    expect(res.triggered).toBe(false);
    expect(res.blockedBy).toBe("already_deloaded");
  });
});
