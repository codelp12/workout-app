import type { Onboarding } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import {
  climbGradeSeries,
  climbLevel,
  initClimbState,
  limitGradeAt,
  updateClimbState,
  volumeGradeAt,
  type ClimbAscent,
  type ClimbEngineState,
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
const session = (
  localDate: string,
  ascents: ClimbAscent[],
  workoutType?: ClimbSessionLog["workoutType"],
): ClimbSessionLog => ({
  session: { localDate },
  ...(workoutType ? { workoutType } : {}),
  ascents,
});
const fold = (state: ClimbEngineState, logs: ClimbSessionLog[]) =>
  logs.reduce(updateClimbState, state);
const setup = () => initClimbState(onboarding, "2026-09-01");

describe("cold start", () => {
  it("starts from the setup grades", () => {
    const level = climbLevel(setup(), "boulder", "2026-09-02", config);
    expect(level.limit).toMatchObject({
      grade: "V4",
      source: "setup",
      held: false,
    });
    expect(level.volume).toMatchObject({ grade: "V2", source: "setup" });
    expect(level.pyramid).toEqual([]);
    expect(level.weeklyHardAttempts).toBe(0);
  });

  it("caps a setup volume grade above limit at the limit", () => {
    const state = initClimbState(
      {
        ...onboarding,
        climb: { discipline: "boulder", limitGrade: "V4", volumeGrade: "V6" },
      },
      "2026-09-01",
    );
    const level = climbLevel(state, "boulder", "2026-09-02", config);
    expect(level.limit?.grade).toBe("V4");
    expect(level.volume?.grade).toBe("V4");
  });

  it("uses undated setup grades until something is logged", () => {
    const state = initClimbState(onboarding);
    expect(limitGradeAt(state, "boulder", "2027-06-01", config)).toMatchObject({
      grade: "V4",
      date: null,
      held: false,
    });
  });

  it("has no grades without setup answers or logs", () => {
    const level = climbLevel(
      initClimbState(null),
      "boulder",
      "2026-11-09",
      config,
    );
    expect(level.limit).toBeNull();
    expect(level.volume).toBeNull();
  });
});

describe("limit grade", () => {
  it("is the hardest send in the last six weeks, ignoring attempts", () => {
    const state = fold(setup(), [
      session("2026-10-01", [send("V6"), attempt("V8")]),
      session("2026-11-01", [send("V3")]),
    ]);
    expect(limitGradeAt(state, "boulder", "2026-11-11", config)).toMatchObject({
      grade: "V6",
      date: "2026-10-01",
      source: "logs",
      held: false,
    });
    // 42 days after 2026-10-01 the V6 leaves the window.
    expect(limitGradeAt(state, "boulder", "2026-11-12", config)).toMatchObject({
      grade: "V3",
      date: "2026-11-01",
      held: false,
    });
  });

  it("holds the last value when nothing in the window was sent", () => {
    const state = fold(setup(), [
      session("2026-10-01", [send("V6")]),
      session("2026-11-01", [attempt("V5", 4)]),
    ]);
    expect(limitGradeAt(state, "boulder", "2027-01-15", config)).toMatchObject({
      grade: "V6",
      date: "2026-10-01",
      held: true,
    });
  });

  it("holds the setup grade through a long break", () => {
    expect(
      limitGradeAt(setup(), "boulder", "2027-03-01", config),
    ).toMatchObject({ grade: "V4", source: "setup", held: true });
  });

  it("ignores logs dated after the day asked about", () => {
    const state = fold(setup(), [session("2026-10-01", [send("V7")])]);
    expect(limitGradeAt(state, "boulder", "2026-09-30", config)?.grade).toBe(
      "V4",
    );
  });
});

describe("volume grade", () => {
  it("needs three sends at the grade or harder in one session", () => {
    const state = fold(setup(), [
      session("2026-10-01", [send("V4"), send("V4"), send("V3"), send("V1")]),
    ]);
    expect(volumeGradeAt(state, "boulder", "2026-10-02", config)).toMatchObject(
      { grade: "V3", date: "2026-10-01" },
    );
  });

  it("doesn't add sends up across sessions", () => {
    const state = fold(initClimbState(null), [
      session("2026-10-01", [send("V5"), send("V5")]),
      session("2026-10-02", [send("V5"), send("V1"), send("V1")]),
    ]);
    expect(volumeGradeAt(state, "boulder", "2026-10-03", config)?.grade).toBe(
      "V1",
    );
  });

  it("uses the last three weeks, then holds", () => {
    const state = fold(initClimbState(null), [
      session("2026-10-01", [send("V3"), send("V3"), send("V3")]),
      session("2026-10-15", [send("V2"), send("V2"), send("V2")]),
    ]);
    expect(volumeGradeAt(state, "boulder", "2026-10-21", config)?.grade).toBe(
      "V3",
    );
    expect(volumeGradeAt(state, "boulder", "2026-10-22", config)?.grade).toBe(
      "V2",
    );
    expect(volumeGradeAt(state, "boulder", "2026-12-01", config)).toMatchObject(
      { grade: "V2", held: true },
    );
  });

  it("is never above the limit grade", () => {
    const state = fold(initClimbState(null), [
      session("2026-09-01", [send("V6"), send("V6"), send("V6")]),
      session("2026-10-20", [send("V2")]),
    ]);
    // The V6 limit has left the six-week window; the volume grade holds at V6
    // but is capped at the V2 limit.
    expect(volumeGradeAt(state, "boulder", "2026-10-21", config)?.grade).toBe(
      "V2",
    );
  });
});

describe("pyramid and hard attempts", () => {
  it("counts sends per grade over four weeks, hardest first", () => {
    const state = fold(setup(), [
      session("2026-10-01", [send("V5")]),
      session("2026-10-20", [send("V3"), attempt("V6", 3), send("V3")]),
      session("2026-11-02", [send("V4"), send("V3")]),
    ]);
    expect(climbLevel(state, "boulder", "2026-11-09", config).pyramid).toEqual([
      { grade: "V4", sends: 1 },
      { grade: "V3", sends: 3 },
    ]);
  });

  it("counts attempts at limit−1 or harder this week", () => {
    const state = fold(initClimbState(onboarding, "2026-11-01"), [
      // Last week: not counted.
      session("2026-11-06", [attempt("V5", 5)]),
      // Limit is V4, so V3 and harder are hard.
      session("2026-11-09", [send("V3", 2), attempt("V5", 3), send("V2", 4)]),
      session("2026-11-11", [send("V4", 2), send("V3", 1)]),
    ]);
    expect(
      climbLevel(state, "boulder", "2026-11-11", config).weeklyHardAttempts,
    ).toBe(5 + 3);
    // A V5 send on Tuesday (hard against V4) raises the limit, so on
    // Wednesday V4 is hard and V3 isn't.
    const raised = fold(state, [session("2026-11-10", [send("V5")])]);
    expect(
      climbLevel(raised, "boulder", "2026-11-11", config).weeklyHardAttempts,
    ).toBe(5 + 1 + 2);
  });
});

describe("scales", () => {
  it("never mixes V-scale and YDS grades", () => {
    const state = fold(setup(), [
      session("2026-10-01", [
        send("5.12a"),
        send("5.10a"),
        send("5.10a"),
        send("5.10a"),
        send("V3"),
      ]),
    ]);
    const boulder = climbLevel(state, "boulder", "2026-10-02", config);
    const route = climbLevel(state, "route", "2026-10-02", config);
    expect(boulder.limit?.grade).toBe("V4");
    expect(boulder.pyramid).toEqual([{ grade: "V3", sends: 1 }]);
    expect(route.limit?.grade).toBe("5.12a");
    expect(route.volume?.grade).toBe("5.10a");
  });

  it("keeps each session type on the scale most of its latest climbs were on", () => {
    const state = fold(setup(), [
      session("2026-10-01", [send("5.10a"), send("5.9"), send("V2")], "volume"),
      session("2026-10-02", [send("5.10a")]),
    ]);
    expect(state.sessionScales).toEqual({ volume: "route" });
  });
});

describe("projects", () => {
  it("adds up attempts and sessions across sessions", () => {
    const project = (a: ClimbAscent): ClimbAscent => ({
      ...a,
      projectId: "p1",
    });
    const state = fold(setup(), [
      session("2026-10-01", [
        project(attempt("V6", 4)),
        project(attempt("V6", 2)),
      ]),
      session("2026-10-08", [project(attempt("V6", 3))]),
      session("2026-10-15", [project(send("V6", 1)), send("V2")]),
    ]);
    expect(state.projects).toEqual({
      p1: {
        grade: "V6",
        sessions: 3,
        attempts: 10,
        firstDate: "2026-10-01",
        lastDate: "2026-10-15",
        sentOn: "2026-10-15",
      },
    });
  });
});

describe("grade series", () => {
  it("writes limit and volume grade indexes per scale and day climbed", () => {
    const points = climbGradeSeries(
      onboarding,
      "2026-09-01",
      [
        session("2026-10-01", [send("V5"), send("V3"), send("V3"), send("V3")]),
        session("2026-10-02", [send("5.10a")]),
      ],
      config,
    );
    expect(points).toEqual([
      { metric: "limit_grade_boulder", date: "2026-09-01", value: 4 },
      { metric: "volume_grade_boulder", date: "2026-09-01", value: 2 },
      { metric: "limit_grade_boulder", date: "2026-10-01", value: 5 },
      { metric: "volume_grade_boulder", date: "2026-10-01", value: 3 },
      { metric: "limit_grade_route", date: "2026-10-02", value: 4 },
    ]);
  });

  it("is the same whatever order the logs come in", () => {
    const logs = [
      session("2026-10-02", [send("V6")]),
      session("2026-10-01", [send("V5")]),
    ];
    expect(climbGradeSeries(onboarding, null, logs, config)).toEqual(
      climbGradeSeries(onboarding, null, [...logs].reverse(), config),
    );
  });
});
