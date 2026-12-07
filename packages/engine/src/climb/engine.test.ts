import { DEFAULT_EQUIPMENT, type Onboarding } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import type { EngineContext } from "../types.js";
import { climbEngine } from "./engine.js";

const ctx: EngineContext = {
  date: "2026-11-09",
  weekType: "loading",
  readiness: "green",
  weightUnit: "lb",
  distanceUnit: "mi",
  equipment: DEFAULT_EQUIPMENT,
  config: ENGINE_CONFIG,
};
const onboarding: Onboarding = {
  completedAt: 0,
  lifts: [],
  run: null,
  climb: { discipline: "boulder", limitGrade: "V4", volumeGrade: "V2" },
};
const codes = (reasons: { code: string }[]) => reasons.map((r) => r.code);

describe("climb engine", () => {
  it("brackets the setup grades", () => {
    const state = climbEngine.initState(onboarding, "2026-11-01");
    const limit = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
    expect(limit).toMatchObject({
      discipline: "boulder",
      grades: { min: "V3", max: "V5" },
      problems: { min: 3, max: 5 },
      maxHardAttempts: 12,
    });
    expect(limit.reasons[0]?.text).toBe(
      "Your limit grade is V4, from your setup answers.",
    );
    const volume = climbEngine.prescribe(state, { workoutType: "volume" }, ctx);
    expect(volume).toMatchObject({
      grades: { min: "V0", max: "V1" },
      maxHardAttempts: null,
    });
  });

  it("warms up at limit−3 and easier, then works limit−1 to limit+1", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "route",
          limitGrade: "5.11a",
          volumeGrade: "5.10a",
        },
      },
      "2026-11-01",
    );
    const limit = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
    expect(limit).toMatchObject({
      discipline: "route",
      warmup: {
        grades: { min: "5.9", max: "5.10b" },
        problems: { min: 6, max: 8 },
      },
      grades: { min: "5.10d", max: "5.11b" },
      problems: { min: 3, max: 5 },
      restSec: { min: 180, max: 300 },
      maxHardAttempts: 12,
    });
    expect(codes(limit.reasons)).toEqual([
      "limit_grade",
      "warmup",
      "grade_band",
      "rest",
      "attempt_cap",
    ]);
    expect(limit.reasons.at(-1)?.text).toBe(
      "Stop at 12 hard attempts, or from 10 once quality drops.",
    );
  });

  it("swaps the limit session for volume on yellow readiness", () => {
    const state = climbEngine.initState(onboarding, "2026-11-01");
    const swapped = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, readiness: "yellow" },
    );
    expect(swapped).toEqual({
      ...climbEngine.prescribe(state, { workoutType: "volume" }, ctx),
      reasons: [
        {
          code: "readiness_swap",
          text: "Yellow readiness: a volume session instead of limit.",
        },
        ...climbEngine.prescribe(state, { workoutType: "volume" }, ctx).reasons,
      ],
    });
  });

  it("clamps to the scale and handles routes", () => {
    const state = climbEngine.initState({
      ...onboarding,
      climb: { discipline: "route", limitGrade: "5.13d", volumeGrade: "5.7" },
    });
    expect(
      climbEngine.prescribe(state, { workoutType: "limit" }, ctx).grades,
    ).toEqual({ min: "5.13c", max: "5.13d" });
    expect(
      climbEngine.prescribe(state, { workoutType: "volume" }, ctx).grades,
    ).toEqual({ min: "5.6", max: "5.6" });
  });

  it("uses the logged limit grade and says why", () => {
    const state = climbEngine.update(
      climbEngine.initState(onboarding, "2026-09-01"),
      {
        session: { localDate: "2026-11-05" },
        ascents: [
          { grade: "V5", style: "send", attempts: 2 },
          { grade: "V7", style: "attempt", attempts: 5 },
        ],
      },
    );
    const limit = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
    expect(limit.grades).toEqual({ min: "V4", max: "V6" });
    expect(limit.reasons[0]?.text).toBe(
      "Your limit grade is V5: hardest send in the last 6 weeks (2026-11-05).",
    );
  });

  it("says when a grade is held", () => {
    const state = climbEngine.initState(onboarding, "2026-01-01");
    const limit = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
    expect(limit.reasons[0]?.text).toBe(
      "Your limit grade stays V4: nothing in the window qualified, so the last one (2026-01-01) stands.",
    );
  });

  it("keeps each session type on the scale it was last climbed on (#119)", () => {
    let state = climbEngine.initState(onboarding);
    state = climbEngine.update(state, {
      session: { localDate: "2026-11-05" },
      workoutType: "limit",
      ascents: [{ grade: "V5", style: "send", attempts: 1 }],
    });
    state = climbEngine.update(state, {
      session: { localDate: "2026-11-07" },
      workoutType: "volume",
      ascents: [
        { grade: "5.10a", style: "send", attempts: 1 },
        { grade: "5.9", style: "flash", attempts: 1 },
        { grade: "V2", style: "send", attempts: 1 },
      ],
    });
    expect(
      climbEngine.prescribe(state, { workoutType: "limit" }, ctx),
    ).toMatchObject({
      discipline: "boulder",
      grades: { min: "V4", max: "V6" },
    });
    // Two route sends in one session isn't a volume grade yet.
    const volume = climbEngine.prescribe(state, { workoutType: "volume" }, ctx);
    expect(volume).toMatchObject({ discipline: "route", grades: null });
    expect(codes(volume.reasons)).toEqual(["no_history"]);
  });

  it("keeps the setup scale for logs without a session type", () => {
    const state = climbEngine.update(climbEngine.initState(onboarding), {
      session: { localDate: "2026-11-05" },
      ascents: [{ grade: "5.10a", style: "send", attempts: 1 }],
    });
    expect(
      climbEngine.prescribe(state, { workoutType: "volume" }, ctx).discipline,
    ).toBe("boulder");
  });

  it("climbs by feel with no grades", () => {
    const limit = climbEngine.prescribe(
      climbEngine.initState(null),
      { workoutType: "limit" },
      ctx,
    );
    expect(limit.grades).toBeNull();
    expect(limit.warmup).toBeNull();
    expect(codes(limit.reasons)).toEqual(["no_history", "rest", "attempt_cap"]);
  });
});
