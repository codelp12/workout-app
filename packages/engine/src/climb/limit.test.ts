import { DEFAULT_EQUIPMENT, type Onboarding } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { gradeAt } from "../grades.js";
import type { EngineContext } from "../types.js";
import { climbEngine } from "./engine.js";
import { limitBand } from "./limit.js";
import {
  initClimbState,
  limitGradeAt,
  updateClimbState,
  type ClimbAscent,
  type ClimbSessionLog,
} from "./state.js";

const config = ENGINE_CONFIG.climb;
const onboarding: Onboarding = {
  completedAt: 0,
  lifts: [],
  run: null,
  climb: { discipline: "boulder", limitGrade: "V4", volumeGrade: "V2" },
};
const send = (grade: string, attempts = 1): ClimbAscent => ({
  grade,
  style: "send",
  attempts,
});
const attempt = (grade: string, attempts = 1): ClimbAscent => ({
  grade,
  style: "attempt",
  attempts,
});
const limit = (localDate: string, ascents: ClimbAscent[]): ClimbSessionLog => ({
  session: { localDate },
  workoutType: "limit",
  ascents,
});
const fold = (logs: ClimbSessionLog[]) =>
  logs.reduce(updateClimbState, initClimbState(onboarding, "2026-10-01"));
const centre = (logs: ClimbSessionLog[], date: string) => {
  const band = limitBand(fold(logs), "boulder", date, config);
  return band && { ...band, centre: gradeAt("boulder", band.centre) };
};

describe("limit band", () => {
  it("starts centred on the limit grade", () => {
    expect(centre([], "2026-10-02")).toEqual({
      centre: "V4",
      limit: 4,
      streak: 0,
      raisedOn: null,
    });
  });

  it("moves up after two limit sessions in a row sending the centre within three attempts", () => {
    const logs = [
      limit("2026-10-05", [send("V4", 2), attempt("V5", 4)]),
      limit("2026-10-12", [send("V4", 3)]),
    ];
    expect(centre(logs.slice(0, 1), "2026-10-12")).toMatchObject({
      centre: "V4",
      streak: 1,
    });
    expect(centre(logs, "2026-10-19")).toEqual({
      centre: "V5",
      limit: 4,
      streak: 0,
      raisedOn: "2026-10-12",
    });
  });

  it("needs the two sessions in a row", () => {
    const logs = [
      limit("2026-10-05", [send("V4", 1)]),
      limit("2026-10-12", [send("V4", 4), send("V3", 1)]),
      limit("2026-10-19", [send("V4", 2)]),
    ];
    expect(centre(logs, "2026-10-26")).toMatchObject({
      centre: "V4",
      streak: 1,
    });
  });

  it("ignores deload limit sessions without resetting the band streak", () => {
    const deload = {
      ...limit("2026-10-08", [send("V2")]),
      deload: true as const,
    };
    const logs = [
      limit("2026-10-05", [send("V4", 2)]),
      deload,
      limit("2026-10-12", [send("V4", 3)]),
    ];
    expect(centre(logs, "2026-10-19")).toMatchObject({
      centre: "V5",
      streak: 0,
      raisedOn: "2026-10-12",
    });
    expect(
      limitGradeAt(
        fold([
          {
            ...limit("2026-10-08", [send("V5")]),
            deload: true,
          },
        ]),
        "boulder",
        "2026-10-09",
        config,
      )?.grade,
    ).toBe("V5");
  });

  it("only counts limit sessions", () => {
    const logs: ClimbSessionLog[] = [
      limit("2026-10-05", [send("V4", 1)]),
      {
        session: { localDate: "2026-10-08" },
        workoutType: "volume",
        ascents: [send("V2"), send("V2"), send("V2")],
      },
      { session: { localDate: "2026-10-10" }, ascents: [send("V4", 1)] },
      limit("2026-10-12", [send("V4", 2)]),
    ];
    expect(centre(logs, "2026-10-19")).toMatchObject({
      centre: "V5",
      streak: 0,
    });
    expect(centre(logs.slice(0, 3), "2026-10-11")).toMatchObject({
      centre: "V4",
      streak: 1,
    });
  });

  it("counts a send above the centre, and follows the limit grade up", () => {
    const logs = [
      limit("2026-10-05", [send("V5", 6)]),
      limit("2026-10-12", [send("V5", 5)]),
    ];
    // V5 is the new limit after one session.
    expect(centre(logs.slice(0, 1), "2026-10-06")).toMatchObject({
      centre: "V5",
      limit: 5,
      streak: 1,
    });
    // The second session only sent the new centre in 5 attempts: no raise.
    expect(centre(logs, "2026-10-19")).toMatchObject({
      centre: "V5",
      streak: 0,
    });
    const raised = [...logs.slice(0, 1), limit("2026-10-12", [send("V6", 8)])];
    // Two qualifying sessions raise the centre to V6, which the V6 send
    // already made the limit grade.
    expect(centre(raised, "2026-10-19")).toMatchObject({
      centre: "V6",
      limit: 6,
      raisedOn: "2026-10-12",
    });
  });

  it("stays within one grade of the limit", () => {
    const logs = [
      limit("2026-10-05", [send("V4", 1)]),
      limit("2026-10-12", [send("V4", 1)]),
      limit("2026-10-19", [send("V5", 1)]),
      limit("2026-10-26", [send("V5", 1)]),
      // Weeks later the limit has dropped to V2.
      limit("2026-12-20", [send("V2", 1)]),
    ];
    expect(centre(logs.slice(0, 4), "2026-11-02")).toMatchObject({
      centre: "V6",
      limit: 5,
    });
    expect(centre(logs, "2026-12-21")).toMatchObject({
      centre: "V3",
      limit: 2,
    });
  });

  it("has no band without a limit grade", () => {
    expect(
      limitBand(initClimbState(null), "boulder", "2026-10-02", config),
    ).toBeNull();
  });

  it("raises the prescribed band and says why", () => {
    const ctx: EngineContext = {
      date: "2026-10-19",
      weekType: "loading",
      readiness: "green",
      dietPhase: "maintain",
      weightUnit: "lb",
      distanceUnit: "mi",
      equipment: DEFAULT_EQUIPMENT,
      config: ENGINE_CONFIG,
    };
    const state = fold([
      limit("2026-10-05", [send("V4", 2)]),
      limit("2026-10-12", [send("V4", 3)]),
    ]);
    const p = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
    expect(p.grades).toEqual({ min: "V4", max: "V6" });
    expect(p.warmup?.grades).toEqual({ min: "V0", max: "V1" });
    expect(p.reasons.find((r) => r.code === "band_raised")?.text).toBe(
      "Band up a grade to V4–V6: 2 limit sessions in a row sent at the top of the band or the middle within 3 attempts (last on 2026-10-12).",
    );
    const one = fold([limit("2026-10-05", [send("V4", 2)])]);
    expect(
      climbEngine
        .prescribe(one, { workoutType: "limit" }, ctx)
        .reasons.find((r) => r.code === "band_streak")?.text,
    ).toBe(
      "1 of 2 qualifying limit sessions in a row: send V5, or V4 within 3 attempts, to move the band up.",
    );
  });

  it("holds the band when a qualifying limit session has pain", () => {
    const ctx: EngineContext = {
      date: "2026-10-19",
      weekType: "loading",
      readiness: "green",
      dietPhase: "maintain",
      weightUnit: "lb",
      distanceUnit: "mi",
      equipment: DEFAULT_EQUIPMENT,
      config: ENGINE_CONFIG,
      pain: [{ region: "elbow", severity: 2 }],
    };
    const state = fold([
      limit("2026-10-05", [send("V4", 2)]),
      limit("2026-10-12", [send("V4", 3)]),
    ]);
    const normal = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, pain: [] },
    );
    const held = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);

    expect(normal.reasons.some((reason) => reason.code === "band_raised")).toBe(
      true,
    );
    expect(normal.problems).toEqual({ min: 3, max: 5 });
    expect(normal.maxHardAttempts).toBe(ENGINE_CONFIG.climb.maxHardAttempts);
    expect(held.grades).toEqual({ min: "V1", max: "V2" });
    expect(held.problems).toEqual(normal.problems);
    expect(held.maxHardAttempts).toBe(normal.maxHardAttempts);
    expect(held.pain).toEqual({ region: "elbow", severity: 2 });
    expect(held.backoff).toBeNull();
    expect(
      held.reasons.find((reason) => reason.code === "pain_hold")?.text,
    ).toBe(
      "Pain 2/10 (elbow): no attempts above V2, and this session doesn't move the band.",
    );
    expect(
      held.reasons.some((reason) =>
        ["band_raised", "band_streak"].includes(reason.code),
      ),
    ).toBe(false);
    expect(held.reasons.some((reason) => reason.code === "grade_band")).toBe(
      false,
    );
    expect(
      held.reasons.some((reason) => reason.code.startsWith("emphasis_")),
    ).toBe(false);
  });

  it("does not move the band after two qualifying sessions when one was held", () => {
    const logs = [
      limit("2026-10-05", [send("V4", 2)]),
      { ...limit("2026-10-12", [send("V4", 3)]), held: true as const },
    ];

    expect(centre(logs, "2026-10-19")).toMatchObject({
      centre: "V4",
      streak: 1,
    });
  });
});
