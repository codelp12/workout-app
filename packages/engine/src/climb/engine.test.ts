import {
  addDays,
  DEFAULT_EQUIPMENT,
  type Onboarding,
} from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { gradeAt } from "../grades.js";
import type { EngineContext } from "../types.js";
import { climbEngine } from "./engine.js";
import { limitGradeAt } from "./state.js";

const ctx: EngineContext = {
  date: "2026-11-09",
  weekType: "loading",
  readiness: "green",
  dietPhase: "maintain",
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
const volumeOnboarding: Onboarding = {
  ...onboarding,
  climb: { discipline: "boulder", limitGrade: "V6", volumeGrade: "V4" },
};
const codes = (reasons: { code: string }[]) => reasons.map((r) => r.code);

describe("climb engine", () => {
  it("sets the hard-attempt grade from the limit grade", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V5",
          volumeGrade: "V3",
        },
      },
      "2026-11-01",
    );
    expect(
      climbEngine.prescribe(state, { workoutType: "limit" }, ctx),
    ).toMatchObject({ maxHardAttempts: 12, hardFrom: "V4" });
  });

  it("uses the day-before limit grade for hard attempts", () => {
    const sessionDate = ctx.date;
    const v6Date = addDays(sessionDate, -42);
    const v5Date = addDays(sessionDate, -7);
    let state = climbEngine.initState(null);
    state = climbEngine.update(state, {
      session: { localDate: v6Date },
      workoutType: "limit",
      ascents: [{ grade: "V6", style: "send", attempts: 1 }],
    });
    state = climbEngine.update(state, {
      session: { localDate: v5Date },
      workoutType: "limit",
      ascents: [{ grade: "V5", style: "send", attempts: 1 }],
    });

    const dayBeforeLimit = limitGradeAt(
      state,
      "boulder",
      addDays(sessionDate, -1),
      ENGINE_CONFIG.climb,
    );
    const prescription = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      ctx,
    );

    expect(
      limitGradeAt(state, "boulder", sessionDate, ENGINE_CONFIG.climb)?.grade,
    ).toBe("V5");
    expect(dayBeforeLimit?.grade).toBe("V6");
    expect(prescription.hardFrom).toBe("V5");
    expect(prescription.hardFrom).toBe(
      gradeAt(
        "boulder",
        Math.max(
          0,
          dayBeforeLimit!.index - ENGINE_CONFIG.climb.level.hardBelowLimit,
        ),
      ),
    );
  });

  it("leaves hardFrom null for deload, volume, no-history, and yellow swap", () => {
    const state = climbEngine.initState(onboarding, "2026-11-01");
    const deload = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, weekType: "deload" },
    );
    const volume = climbEngine.prescribe(state, { workoutType: "volume" }, ctx);
    const noHistory = climbEngine.prescribe(
      climbEngine.initState({ ...onboarding, climb: null }, "2026-11-01"),
      { workoutType: "limit" },
      ctx,
    );
    const yellowSwap = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, readiness: "yellow" },
    );

    expect([
      deload.hardFrom,
      volume.hardFrom,
      noHistory.hardFrom,
      yellowSwap.hardFrom,
    ]).toEqual([null, null, null, null]);
  });

  it("prescribes a pyramid layout and short rests on pyramid weeks", () => {
    const state = climbEngine.initState(volumeOnboarding, "2023-12-18");
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      {
        ...ctx,
        date: "2024-01-01",
      },
    );
    expect(volume).toMatchObject({
      format: "pyramid",
      grades: { min: "V2", max: "V3" },
      layout: [
        { grade: "V2", problems: 8 },
        { grade: "V3", problems: 4 },
      ],
      problems: { min: 12, max: 12 },
      rounds: null,
      restSec: { min: 60, max: 120 },
    });
    expect(codes(volume.reasons)).toEqual([
      "volume_grade",
      "format",
      "emphasis_balanced",
      "add_sends",
      "rest",
    ]);
  });

  it("prescribes four problems across four rounds on 4×4 weeks", () => {
    const state = climbEngine.initState(volumeOnboarding, "2023-12-18");
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      {
        ...ctx,
        date: "2024-01-08",
      },
    );
    expect(volume).toMatchObject({
      format: "4x4",
      grades: { min: "V2", max: "V3" },
      layout: [
        { grade: "V2", problems: 3 },
        { grade: "V3", problems: 1 },
      ],
      problems: { min: 4, max: 4 },
      rounds: 4,
      restSec: { min: 180, max: 240 },
    });
    expect(codes(volume.reasons)).toEqual([
      "volume_grade",
      "format",
      "emphasis_balanced",
      "add_sends",
      "rest",
    ]);
  });

  it("prescribes the shifted 4×4 layout after two easy full sessions", () => {
    const state = [
      ["2024-01-01", 12, 7],
      ["2024-01-08", 16, 7],
      ["2024-01-15", 14, 7],
      ["2024-01-22", 16, 7],
      ["2024-01-29", 16, 7],
    ].reduce(
      (current, [date, count, rpe]) =>
        climbEngine.update(current, {
          session: { localDate: date as string, rpe: rpe as number },
          workoutType: "volume",
          ascents: Array.from({ length: count as number }, () => ({
            grade: "V4",
            style: "send" as const,
            attempts: 1,
          })),
        }),
      climbEngine.initState(volumeOnboarding, "2023-12-18"),
    );
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      {
        ...ctx,
        date: "2024-02-05",
      },
    );
    expect(volume).toMatchObject({
      format: "4x4",
      layout: [
        { grade: "V2", problems: 1 },
        { grade: "V3", problems: 3 },
      ],
      problems: { min: 4, max: 4 },
      rounds: 4,
    });
    expect(codes(volume.reasons)).toEqual([
      "volume_grade",
      "format",
      "emphasis_limit",
      "grades_shifted",
      "rest",
    ]);
  });

  it("tilts limit-session problems and attempts by the grade gap", () => {
    const cases = [
      {
        volumeGrade: "V3",
        problems: { min: 3, max: 3 },
        maxHardAttempts: 10,
        backoff: {
          grades: { min: "V1", max: "V2" },
          problems: { min: 4, max: 4 },
        },
        reason: "emphasis_volume",
      },
      {
        volumeGrade: "V4",
        problems: { min: 3, max: 5 },
        maxHardAttempts: 12,
        backoff: null,
        reason: "emphasis_balanced",
      },
      {
        volumeGrade: "V5",
        problems: { min: 5, max: 5 },
        maxHardAttempts: 12,
        backoff: null,
        reason: "emphasis_limit",
      },
    ] as const;
    for (const testCase of cases) {
      const state = climbEngine.initState(
        {
          ...onboarding,
          climb: {
            discipline: "boulder",
            limitGrade: "V6",
            volumeGrade: testCase.volumeGrade,
          },
        },
        "2026-11-01",
      );
      const limit = climbEngine.prescribe(state, { workoutType: "limit" }, ctx);
      expect(limit).toMatchObject({
        problems: testCase.problems,
        maxHardAttempts: testCase.maxHardAttempts,
        backoff: testCase.backoff,
      });
      expect(codes(limit.reasons)).toContain(testCase.reason);
    }
  });

  it("uses a reduced limit band and problem counts on deload and taper", () => {
    let state = climbEngine.initState(onboarding, "2026-10-01");
    for (const date of ["2026-10-26", "2026-11-02"]) {
      state = climbEngine.update(state, {
        session: { localDate: date },
        workoutType: "limit",
        ascents: [{ grade: "V4", style: "send", attempts: 2 }],
      });
    }
    expect(
      climbEngine.prescribe(state, { workoutType: "limit" }, ctx).grades,
    ).toEqual({ min: "V4", max: "V6" });

    const deload = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, weekType: "deload" },
    );
    expect(deload).toMatchObject({
      warmup: {
        grades: { min: "V0", max: "V1" },
        problems: { min: 4, max: 5 },
      },
      grades: { min: "V1", max: "V2" },
      problems: { min: 2, max: 3 },
      maxHardAttempts: null,
      backoff: null,
    });
    expect(codes(deload.reasons)).toEqual([
      "limit_grade",
      "warmup",
      "rest",
      "deload",
    ]);
    expect(deload.reasons.at(-1)?.text).toContain(
      "Deload week: no attempts above V2",
    );

    const taper = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      { ...ctx, weekType: "taper" },
    );
    expect(taper.reasons.at(-1)?.text).toContain(
      "Taper week: no attempts above V2",
    );
  });

  it("reduces pyramid and 4×4 volume during a deload", () => {
    const state = climbEngine.initState(volumeOnboarding, "2023-12-18");
    const pyramid = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01", weekType: "deload" },
    );
    expect(pyramid).toMatchObject({
      format: "pyramid",
      problems: { min: 8, max: 8 },
      layout: [
        { grade: "V2", problems: 5 },
        { grade: "V3", problems: 3 },
      ],
    });
    expect(codes(pyramid.reasons)).toEqual([
      "volume_grade",
      "format",
      "deload",
      "rest",
    ]);
    expect(pyramid.reasons.at(-2)?.text).toContain(
      "does not count toward progression",
    );

    const atSixteenConfig = {
      ...ENGINE_CONFIG,
      climb: {
        ...ENGINE_CONFIG.climb,
        problems: {
          ...ENGINE_CONFIG.climb.problems,
          volume: { ...ENGINE_CONFIG.climb.problems.volume, min: 16 },
        },
      },
    };
    const pyramidAtSixteen = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      {
        ...ctx,
        date: "2024-01-15",
        weekType: "deload",
        config: atSixteenConfig,
      },
    );
    expect(pyramidAtSixteen.problems).toEqual({ min: 11, max: 11 });

    const fourByFour = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-08", weekType: "deload" },
    );
    expect(fourByFour).toMatchObject({
      format: "4x4",
      problems: { min: 4, max: 4 },
      rounds: 3,
      layout: [
        { grade: "V2", problems: 3 },
        { grade: "V3", problems: 1 },
      ],
    });
  });

  it("clamps a deload layout to limit−2 and merges grade buckets", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V4",
          volumeGrade: "V4",
        },
      },
      "2023-12-18",
    );
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01", weekType: "deload" },
    );
    expect(volume).toMatchObject({
      grades: { min: "V2", max: "V2" },
      layout: [{ grade: "V2", problems: 8 }],
    });
  });

  it("applies deload volume rules to the yellow-readiness swap", () => {
    const state = climbEngine.initState(volumeOnboarding, "2023-12-18");
    const swapped = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      {
        ...ctx,
        date: "2024-01-08",
        weekType: "taper",
        readiness: "yellow",
      },
    );
    expect(swapped).toMatchObject({
      workoutType: "volume",
      format: "4x4",
      problems: { min: 4, max: 4 },
      rounds: 3,
    });
    expect(codes(swapped.reasons)).toContain("readiness_swap");
    expect(codes(swapped.reasons)).toContain("deload");
    expect(codes(swapped.reasons)).not.toContain("emphasis_balanced");
  });

  it("explains the volume emphasis without changing the volume prescription", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V6",
          volumeGrade: "V3",
        },
      },
      "2023-12-18",
    );
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01" },
    );
    expect(volume).toMatchObject({
      problems: { min: 12, max: 12 },
      layout: [
        { grade: "V1", problems: 8 },
        { grade: "V2", problems: 4 },
      ],
    });
    expect(codes(volume.reasons)).toContain("emphasis_volume");
    expect(
      volume.reasons.find((reason) => reason.code === "emphasis_volume")?.text,
    ).toContain("limit session is trimmed");
  });

  it("explains a limit tilt in the volume session", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V6",
          volumeGrade: "V5",
        },
      },
      "2023-12-18",
    );
    const volume = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01" },
    );
    expect(volume.problems).toEqual({ min: 12, max: 12 });
    expect(codes(volume.reasons)).toContain("emphasis_limit");
    expect(
      volume.reasons.find((reason) => reason.code === "emphasis_limit")?.text,
    ).toContain("limit session gets the full 5 problems");
  });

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
      format: "4x4",
      layout: [
        { grade: "V0", problems: 3 },
        { grade: "V1", problems: 1 },
      ],
      rounds: 4,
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
      problems: { min: 3, max: 3 },
      restSec: { min: 180, max: 300 },
      format: null,
      layout: null,
      rounds: null,
      backoff: {
        grades: { min: "5.8", max: "5.9" },
        problems: { min: 4, max: 4 },
      },
      maxHardAttempts: 10,
    });
    expect(codes(limit.reasons)).toEqual([
      "limit_grade",
      "warmup",
      "grade_band",
      "emphasis_volume",
      "rest",
      "attempt_cap",
    ]);
    expect(limit.reasons.at(-1)?.text).toBe(
      "Stop at 10 hard attempts, or from 10 once quality drops.",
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
    expect(codes(volume.reasons)).toEqual(["no_history", "format", "rest"]);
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

    const noHistory = climbEngine.initState(null);
    const fourByFour = climbEngine.prescribe(
      noHistory,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-08" },
    );
    expect(fourByFour).toMatchObject({
      format: "4x4",
      layout: null,
      rounds: 4,
      grades: null,
      problems: { min: 4, max: 4 },
    });
    expect(codes(fourByFour.reasons)).toEqual(["no_history", "format", "rest"]);
    const pyramid = climbEngine.prescribe(
      noHistory,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01" },
    );
    expect(pyramid).toMatchObject({
      format: "pyramid",
      layout: null,
      rounds: null,
      grades: null,
      problems: ENGINE_CONFIG.climb.problems.volume,
    });
  });

  it("holds a volume session below limit−2 without progression reasons", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V4",
          volumeGrade: "V8",
        },
      },
      "2023-12-18",
    );
    const noPain = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      { ...ctx, date: "2024-01-01" },
    );
    const held = climbEngine.prescribe(
      state,
      { workoutType: "volume" },
      {
        ...ctx,
        date: "2024-01-01",
        pain: [{ region: "wrist", severity: 2 }],
      },
    );

    expect(held.grades?.max).toBe("V2");
    expect(held.problems).toEqual(noPain.problems);
    expect(held.pain).toEqual({ region: "wrist", severity: 2 });
    expect(codes(held.reasons)).toContain("pain_hold");
    expect(
      held.reasons.find((reason) => reason.code === "pain_hold")?.text,
    ).toBe(
      "Pain 2/10 (wrist): nothing above V2, and this session doesn't count toward progression.",
    );
    expect(
      codes(held.reasons).some((code) => code.startsWith("emphasis_")),
    ).toBe(false);
    expect(codes(noPain.reasons)).toContain("add_sends");
    expect(codes(held.reasons)).not.toContain("add_sends");
    expect(codes(held.reasons)).not.toContain("shift_streak");
  });

  it.each([
    {
      workoutType: "limit" as const,
      date: "2024-01-01",
      format: "pyramid" as const,
      problems: { min: 8, max: 8 },
      rounds: null,
    },
    {
      workoutType: "volume" as const,
      date: "2024-01-08",
      format: "4x4" as const,
      problems: { min: 4, max: 4 },
      rounds: 3,
    },
  ])(
    "swaps $workoutType to easy volume at 4+/10 pain",
    ({ workoutType, date, format, problems, rounds }) => {
      const state = climbEngine.initState(
        {
          ...onboarding,
          climb: {
            discipline: "boulder",
            limitGrade: "V5",
            volumeGrade: "V8",
          },
        },
        "2023-12-18",
      );
      const baseline = climbEngine.prescribe(
        state,
        { workoutType: "volume" },
        { ...ctx, date },
      );
      expect(baseline.pain).toBeNull();

      for (const severity of [4, 5]) {
        const prescription = climbEngine.prescribe(
          state,
          { workoutType },
          {
            ...ctx,
            date,
            readiness: "yellow",
            pain: [{ region: "fingers", severity }],
          },
        );
        const reasonCodes = codes(prescription.reasons);

        expect(prescription).toMatchObject({
          workoutType: "volume",
          format,
          problems,
          rounds,
          maxHardAttempts: null,
          pain: { region: "fingers", severity },
        });
        expect(prescription.grades?.max).toBe("V2");
        expect(prescription.format).toBe(baseline.format);
        expect(reasonCodes[0]).toBe("pain_swap");
        expect(prescription.reasons[0]?.text).toBe(
          `Pain ${severity}/10 (fingers): an easy volume session, nothing above V2, or rest.`,
        );
        expect(reasonCodes).toContain("format");
        expect(reasonCodes).toContain("rest");
        expect(reasonCodes).not.toContain("readiness_swap");
        expect(reasonCodes).not.toContain("add_sends");
        expect(reasonCodes).not.toContain("shift_streak");
        expect(reasonCodes.some((code) => code.startsWith("emphasis_"))).toBe(
          false,
        );
      }
    },
  );

  it("applies both pain and deload caps, using the lower grade ceiling", () => {
    const state = climbEngine.initState(
      {
        ...onboarding,
        climb: {
          discipline: "boulder",
          limitGrade: "V5",
          volumeGrade: "V8",
        },
      },
      "2023-12-18",
    );
    const prescription = climbEngine.prescribe(
      state,
      { workoutType: "limit" },
      {
        ...ctx,
        date: "2024-01-01",
        weekType: "deload",
        pain: [{ region: "fingers", severity: 5 }],
      },
    );

    expect(prescription.grades?.max).toBe("V2");
    expect(prescription.problems).toEqual({ min: 8, max: 8 });
    expect(codes(prescription.reasons)).toContain("pain_swap");
    expect(codes(prescription.reasons)).toContain("deload");
    expect(
      prescription.reasons.find((reason) => reason.code === "deload")?.text,
    ).toContain("no attempts above V2");
  });

  it("describes the easy-volume swap without a known limit grade", () => {
    const prescription = climbEngine.prescribe(
      climbEngine.initState({ ...onboarding, climb: null }),
      { workoutType: "limit" },
      {
        ...ctx,
        pain: [{ region: "shoulder", severity: 4 }],
      },
    );

    expect(prescription.reasons[0]?.text).toBe(
      "Pain 4/10 (shoulder): an easy volume session, well below your limit, or rest.",
    );
  });

  it("swaps limit climbing to easy recovery volume on red readiness", () => {
    const prescription = climbEngine.prescribe(
      climbEngine.initState(onboarding),
      { workoutType: "limit" },
      { ...ctx, readiness: "red" },
    );
    expect(prescription.workoutType).toBe("volume");
    expect(codes(prescription.reasons)).toContain("readiness_red");
  });
});
