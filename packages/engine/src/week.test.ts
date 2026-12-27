import {
  DEFAULT_AVAILABILITY,
  DEFAULT_EQUIPMENT,
  addDays,
  defaultTemplateId,
  isoWeekday,
  plannedSessionId,
  weekId,
  type Onboarding,
  type Template,
} from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "./config.js";
import { LIFT_ENGINE_VERSION } from "./lift/state.js";
import type { LiftSessionLog } from "./stubs/lift.js";
import {
  DEFAULT_WEEK,
  groupLogs,
  PLAN_VERSION,
  planWeek,
  type PlanExercise,
  type WeekPlan,
  type WeekPlanInput,
} from "./week.js";

const MONDAY = "2026-11-02";
const now = () =>
  (
    globalThis as typeof globalThis & {
      performance: { now: () => number };
    }
  ).performance.now();

const TEMPLATE_NAMES = {
  push_a: "Push A",
  push_b: "Push B",
  pull_a: "Pull A",
  pull_b: "Pull B",
  legs_a: "Legs A",
  legs_b: "Legs B",
};
const templates: Template[] = Object.entries(TEMPLATE_NAMES).map(
  ([key, name]) => ({
    id: defaultTemplateId(key),
    userId: 1,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    serverSeq: 1,
    name,
    modality: "lift",
    intensityClass: key.endsWith("_a") ? "heavy" : "moderate",
    intent: key === "legs_a" ? "key" : "support",
    slots: [0, 1, 2, 3, 4, 5].map((i) => ({
      exerciseId: weekId(`${key}-${i}`),
      substitutionGroup: null,
      sets: 3,
      repMin: 8,
      repMax: 12,
      targetRir: 2,
      restSec: 90,
      ramp: i < 2,
    })),
  }),
);
const slotId = (key: string, i: number) => weekId(`${key}-${i}`);
const exercises: PlanExercise[] = Object.keys(TEMPLATE_NAMES).flatMap((key) =>
  [0, 1, 2, 3, 4, 5].map((i) => ({
    id: slotId(key, i),
    name: `${key}-${i}`,
    equipment: ["dumbbell"],
    substitutionGroup: null,
    progressionModel: i === 0 ? "e1rm_rir" : null,
    increment: null,
    primaryMuscles: [],
  })),
);

/** Setup with a recent dated 5K, so no fitness check is due. */
const datedSetup = (date = "2026-10-26"): Onboarding => ({
  completedAt: 0,
  lifts: [],
  run: {
    distanceValue: 3.1,
    distanceUnit: "mi",
    durationSec: 25 * 60,
    rpe: 9,
    weeklyDistance: 10,
    date,
  },
  climb: null,
});
const withSetup = (onboarding: Onboarding) => ({
  ...input().settings,
  onboarding,
});

const input = (fields: Partial<WeekPlanInput> = {}): WeekPlanInput => ({
  weekStart: MONDAY,
  now: 1000,
  blocks: [],
  settings: {
    weightUnit: "lb",
    distanceUnit: "mi",
    equipment: DEFAULT_EQUIPMENT,
    availability: DEFAULT_AVAILABILITY,
    onboarding: null,
  },
  templates,
  exercises,
  logs: { lift: [], run: [], climb: [] },
  ...fields,
});

describe("planWeek", () => {
  const plan = planWeek(input());

  it("plans the 11 sessions inside the hard constraints", () => {
    expect(plan.sessions).toHaveLength(11);
    const counts = (modality: string) =>
      plan.sessions.filter((s) => s.modality === modality).length;
    expect([counts("lift"), counts("run"), counts("climb")]).toEqual([6, 3, 2]);
    let easyOrRestDays = 0;
    for (let day = 0; day < 7; day++) {
      const date = addDays(MONDAY, day);
      const today = plan.sessions.filter((s) => s.date === date);
      expect(today.length).toBeLessThanOrEqual(2);
      expect(new Set(today.map((s) => s.modality)).size).toBe(today.length);
      expect(new Set(today.map((s) => s.slot)).size).toBe(today.length);
      if (
        today.length === 0 ||
        (today.length === 1 &&
          (today[0]!.workoutType === "easy" ||
            today[0]!.workoutType === "legs_b"))
      ) {
        easyOrRestDays++;
      }
    }
    expect(easyOrRestDays).toBeGreaterThanOrEqual(1);
    expect(plan.schedule.best.placements).toHaveLength(11);
    expect(plan.schedule.alternates).toHaveLength(2);
    expect(
      plan.schedule.best.placements.every((p) => p.explanation.length > 0),
    ).toBe(true);
  });

  it("starts a block and gives every item targets and a reason", () => {
    expect(plan.block).toMatchObject({ startDate: MONDAY, weekCount: 4 });
    expect(plan.week).toMatchObject({
      id: weekId(MONDAY),
      blockId: plan.block!.id,
      index: 0,
      type: "loading",
    });
    const lifts = plan.sessions.filter((s) => s.modality === "lift");
    expect(lifts.every((s) => s.templateId !== null)).toBe(true);
    expect(lifts.find((s) => s.workoutType === "legs_a")?.intent).toBe("key");
    // One item per template slot, plus one per run and climb.
    expect(plan.items).toHaveLength(36 + 5);
    for (const item of plan.items)
      expect(item.reasons.length).toBeGreaterThan(0);
    const ids = new Set(plan.sessions.map((s) => s.id));
    expect(plan.items.every((i) => ids.has(i.plannedSessionId))).toBe(true);
  });

  it("records one versioned decision for every lift item", () => {
    const liftSessionIds = new Set(
      plan.sessions
        .filter((session) => session.modality === "lift")
        .map((s) => s.id),
    );
    const liftItems = plan.items.filter((item) =>
      liftSessionIds.has(item.plannedSessionId),
    );
    expect(plan.decisions).toHaveLength(liftItems.length);
    expect(
      plan.decisions.map((decision) => decision.plannedItemId).sort(),
    ).toEqual(liftItems.map((item) => item.id).sort());
    for (const decision of plan.decisions) {
      const item = liftItems.find(
        (candidate) => candidate.id === decision.plannedItemId,
      )!;
      expect(decision.engineVersion).toBe(LIFT_ENGINE_VERSION);
      expect(decision.outputs.reasons).toEqual(item.reasons);
      expect(decision.rules).toHaveLength(item.reasons.length);
    }
    const firstPush = plan.sessions.find(
      (session) => session.workoutType === "push_a",
    )!;
    const mainItem = liftItems.find(
      (item) => item.plannedSessionId === firstPush.id && item.position === 0,
    )!;
    expect(
      plan.decisions.find((decision) => decision.plannedItemId === mainItem.id)!
        .rules,
    ).toEqual(["no_history", "block_rir"]);
    expect(
      plan.decisions.every((decision) =>
        liftSessionIds.has(
          plan.items.find((item) => item.id === decision.plannedItemId)!
            .plannedSessionId,
        ),
      ),
    ).toBe(true);
  });

  it("plans an equipment-first substitute named in the template slot", () => {
    const barbellId = weekId("barbell-squat");
    const dumbbellId = weekId("dumbbell-squat");
    const pushA = templates.find((template) => template.name === "Push A")!;
    const next = planWeek(
      input({
        templates: templates.map((template) =>
          template === pushA
            ? {
                ...template,
                slots: [
                  { ...template.slots[0]!, exerciseId: barbellId },
                  ...template.slots.slice(1),
                ],
              }
            : template,
        ),
        exercises: [
          ...exercises,
          {
            id: barbellId,
            name: "Barbell squat",
            equipment: ["barbell"],
            substitutionGroup: "squat_quads",
            progressionModel: "e1rm_rir",
            increment: null,
            primaryMuscles: [],
          },
          {
            id: dumbbellId,
            name: "Dumbbell squat",
            equipment: ["dumbbell"],
            substitutionGroup: "squat_quads",
            progressionModel: "e1rm_rir",
            increment: null,
            primaryMuscles: [],
          },
        ],
      }),
    );
    const item = next.items.find(
      (planned) => planned.exerciseId === dumbbellId,
    );
    expect(item?.reasons).toContain(
      'Dumbbell squat replaces Barbell squat so you can use your dumbbells. Turn on "Keep this exercise" in the template to keep Barbell squat.',
    );
  });

  it("keeps a barbell slot when its dumbbell substitute is already in the workout", () => {
    const barbellId = weekId("barbell-squat");
    const dumbbellId = weekId("dumbbell-squat");
    const pushA = templates.find((template) => template.name === "Push A")!;
    const next = planWeek(
      input({
        templates: templates.map((template) =>
          template === pushA
            ? {
                ...template,
                slots: [
                  { ...template.slots[0]!, exerciseId: dumbbellId },
                  { ...template.slots[0]!, exerciseId: barbellId },
                  ...template.slots.slice(1),
                ],
              }
            : template,
        ),
        exercises: [
          ...exercises,
          {
            id: barbellId,
            name: "Barbell squat",
            equipment: ["barbell"],
            substitutionGroup: "squat_quads",
            progressionModel: "e1rm_rir",
            increment: null,
            primaryMuscles: [],
          },
          {
            id: dumbbellId,
            name: "Dumbbell squat",
            equipment: ["dumbbell"],
            substitutionGroup: "squat_quads",
            progressionModel: "e1rm_rir",
            increment: null,
            primaryMuscles: [],
          },
        ],
      }),
    );
    const dumbbellItem = next.items.find(
      (planned) => planned.exerciseId === dumbbellId,
    );
    const barbellItem = next.items.find(
      (planned) => planned.exerciseId === barbellId,
    );
    expect(dumbbellItem).toBeDefined();
    expect(barbellItem?.exerciseId).not.toBe(dumbbellItem?.exerciseId);
    expect(
      barbellItem?.reasons.some((reason) => reason.includes("replaces")),
    ).toBe(false);
  });

  it("is deterministic, including its ids", () => {
    expect(planWeek(input())).toEqual(plan);
  });

  it("swaps every run for cross-training at 4+/10 lower-body pain", () => {
    const sore = planWeek(input({ pain: [{ region: "shin", severity: 4 }] }));
    const runs = sore.sessions.filter((s) => s.modality === "run");
    expect(runs).toHaveLength(3);
    for (const run of runs) {
      expect(run).toMatchObject({
        workoutType: "cross_train",
        intent: "recovery",
      });
    }
    expect(sore.sessions.filter((s) => s.modality === "lift")).toHaveLength(6);
  });

  it("swaps both climbs for recovery volume only for configured pain", () => {
    const sore = planWeek(
      input({ pain: [{ region: "fingers", severity: 5 }] }),
    );
    const soreClimbs = sore.sessions.filter(
      (session) => session.modality === "climb",
    );

    expect(soreClimbs).toHaveLength(2);
    expect(
      soreClimbs.map(({ workoutType, intent }) => [workoutType, intent]),
    ).toEqual([
      ["volume", "recovery"],
      ["volume", "recovery"],
    ]);

    const knee = planWeek(input({ pain: [{ region: "knee", severity: 5 }] }));
    expect(
      knee.sessions.filter((session) => session.modality === "climb"),
    ).toEqual(plan.sessions.filter((session) => session.modality === "climb"));
    expect(knee.items.filter((item) => item.kind === "climb_block")).toEqual(
      plan.items.filter((item) => item.kind === "climb_block"),
    );

    const onboarding: Onboarding = {
      completedAt: 0,
      lifts: [],
      run: null,
      climb: {
        discipline: "boulder",
        limitGrade: "V5",
        volumeGrade: "V2",
      },
    };
    const elbow = planWeek(
      input({
        settings: withSetup(onboarding),
        pain: [{ region: "elbow", severity: 2 }],
      }),
    );
    const limitSession = elbow.sessions.find(
      (session) =>
        session.modality === "climb" && session.workoutType === "limit",
    )!;
    const limitItem = elbow.items.find(
      (item) => item.plannedSessionId === limitSession.id,
    )!;

    expect(limitItem.targets.grades).toEqual({ min: "V2", max: "V3" });
    expect(limitItem.targets.pain).toEqual({
      region: "elbow",
      severity: 2,
    });
  });

  it("walks the block to a deload, then starts the next block", () => {
    const blocks = [{ ...plan.block!, userId: 1, serverSeq: 1 }];
    const weeks = [1, 2, 3, 4].map((n) =>
      planWeek(input({ weekStart: addDays(MONDAY, 7 * n), blocks })),
    );
    expect(weeks.map((w) => [w.week.index, w.week.type, w.block])).toEqual([
      [1, "loading", null],
      [2, "loading", null],
      [3, "deload", null],
      [
        0,
        "loading",
        expect.objectContaining({ startDate: addDays(MONDAY, 28) }),
      ],
    ]);
    const quality = (p: typeof plan) =>
      p.sessions.find(
        (s) => s.id === plannedSessionId(p.week.startDate, "quality"),
      )?.workoutType;
    // No race or time trial yet, so the quality slot is a fitness check.
    expect([plan, ...weeks.slice(0, 1)].map(quality)).toEqual([
      "time_trial",
      "time_trial",
    ]);
  });

  it("keeps limit-band progress across a deload-week climb log", () => {
    const blocks = [{ ...plan.block!, userId: 1, serverSeq: 1 }];
    const onboarding: Onboarding = {
      completedAt: 0,
      lifts: [],
      run: null,
      climb: {
        discipline: "boulder",
        limitGrade: "V4",
        volumeGrade: "V2",
      },
    };
    const climbLog = (localDate: string, grade: string, attempts: number) => ({
      session: { localDate },
      workoutType: "limit" as const,
      ascents: [{ grade, style: "send" as const, attempts }],
    });
    const planned = planWeek(
      input({
        weekStart: addDays(MONDAY, 35),
        blocks,
        onboardingDate: "2026-10-01",
        settings: withSetup(onboarding),
        logs: {
          lift: [],
          run: [],
          climb: [
            climbLog("2026-11-02", "V4", 2),
            climbLog("2026-11-23", "V2", 1),
            climbLog("2026-11-30", "V4", 2),
          ],
        },
      }),
    );
    const limitSession = planned.sessions.find(
      (session) =>
        session.modality === "climb" && session.workoutType === "limit",
    )!;
    const limitItem = planned.items.find(
      (item) => item.plannedSessionId === limitSession.id,
    )!;
    expect(limitItem.targets.grades).toEqual({ min: "V4", max: "V6" });
  });

  it("ignores a deleted block", () => {
    const blocks = [{ ...plan.block!, userId: 1, serverSeq: 1, deletedAt: 5 }];
    const next = planWeek(input({ weekStart: addDays(MONDAY, 7), blocks }));
    expect(next.block?.startDate).toBe(addDays(MONDAY, 7));
  });

  it("moves a session to the day's other slot when its own is unavailable", () => {
    const availability = DEFAULT_AVAILABILITY.map((d) =>
      d.weekday === 3 ? { ...d, pm: false } : d,
    );
    const moved = planWeek(
      input({ settings: { ...input().settings, availability } }),
    );
    expect(moved.sessions.find((s) => s.workoutType === "legs_a")?.slot).toBe(
      "am",
    );
  });

  it("plans lifts without items when their template is gone", () => {
    const pushA = templates.find((t) => t.name === "Push A")!;
    const without = planWeek(
      input({
        templates: templates.map((t) =>
          t === pushA ? { ...t, deletedAt: 1 } : t,
        ),
      }),
    );
    const session = without.sessions.find((s) => s.workoutType === "push_a")!;
    expect(session.templateId).toBeNull();
    expect(without.items.some((i) => i.plannedSessionId === session.id)).toBe(
      false,
    );
  });

  it("passes session RPE into climb logs", () => {
    const logs = groupLogs({
      sessions: [
        {
          id: "climb",
          modality: "climb",
          localDate: "2026-10-27",
          startedAt: 0,
          rpe: 6,
          deletedAt: null,
        },
      ],
      sets: [],
      runs: [],
      ascents: [],
    });
    expect(logs.climb[0]?.session).toEqual({
      localDate: "2026-10-27",
      rpe: 6,
    });
  });

  it("passes valid planned volume layouts and drops malformed layouts", () => {
    const logs = groupLogs({
      sessions: [
        {
          id: "planned",
          modality: "climb",
          localDate: "2026-10-27",
          startedAt: 0,
          plannedSessionId: "p1",
          deletedAt: null,
        },
        {
          id: "malformed",
          modality: "climb",
          localDate: "2026-10-28",
          startedAt: 0,
          plannedSessionId: "p2",
          deletedAt: null,
        },
        {
          id: "nonnumeric-rounds",
          modality: "climb",
          localDate: "2026-10-29",
          startedAt: 0,
          plannedSessionId: "p3",
          deletedAt: null,
        },
      ],
      sets: [],
      runs: [],
      ascents: [
        {
          sessionLogId: "planned",
          grade: "V3",
          style: "send",
          attempts: 1,
          deletedAt: null,
        },
        {
          sessionLogId: "malformed",
          grade: "V3",
          style: "send",
          attempts: 1,
          deletedAt: null,
        },
        {
          sessionLogId: "nonnumeric-rounds",
          grade: "V3",
          style: "send",
          attempts: 1,
          deletedAt: null,
        },
      ],
      items: [
        {
          plannedSessionId: "p1",
          exerciseId: null,
          targets: {
            workoutType: "volume",
            discipline: "boulder",
            pain: { region: "fingers", severity: 2 },
            layout: [
              { grade: "V2", problems: 3 },
              { grade: "V3", problems: 1 },
            ],
            rounds: 4,
          },
          deletedAt: null,
        },
        {
          plannedSessionId: "p2",
          exerciseId: null,
          targets: {
            workoutType: "volume",
            discipline: "boulder",
            layout: [{ grade: "V2", problems: "3" }],
            rounds: 4,
          },
          deletedAt: null,
        },
        {
          plannedSessionId: "p3",
          exerciseId: null,
          targets: {
            workoutType: "volume",
            discipline: "boulder",
            layout: [{ grade: "V2", problems: 3 }],
            rounds: "4",
          },
          deletedAt: null,
        },
      ],
    });
    expect(logs.climb[0]?.planned).toEqual({
      layout: [
        { grade: "V2", problems: 3 },
        { grade: "V3", problems: 1 },
      ],
      rounds: 4,
    });
    expect(logs.climb[0]?.held).toBe(true);
    expect(logs.climb[1]?.planned).toBeUndefined();
    expect(logs.climb[1]?.workoutType).toBe("volume");
    expect(logs.climb[1]?.held).toBeUndefined();
    expect(logs.climb[2]?.planned).toEqual({
      layout: [{ grade: "V2", problems: 3 }],
      rounds: null,
    });
  });

  it("prefills from logs", () => {
    const [bench] = templates.find((t) => t.name === "Push A")!.slots;
    const logs = groupLogs({
      sessions: [
        {
          id: "s1",
          modality: "lift",
          localDate: "2026-10-27",
          startedAt: 0,
          deletedAt: null,
        },
        {
          id: "s2",
          modality: "run",
          localDate: "2026-10-28",
          startedAt: 0,
          deletedAt: null,
        },
      ],
      sets: [
        {
          sessionLogId: "s1",
          exerciseId: bench!.exerciseId!,
          index: 0,
          loadValue: 50,
          loadUnit: "lb",
          band: null,
          reps: 8,
          rir: 2,
          isWarmup: false,
          deletedAt: null,
        },
      ],
      runs: [
        {
          sessionLogId: "s2",
          workoutType: "easy",
          distanceValue: 3,
          distanceUnit: "mi",
          durationSec: 1800,
          deletedAt: null,
        },
        {
          sessionLogId: "s2",
          workoutType: "long",
          distanceValue: 9,
          distanceUnit: "mi",
          durationSec: 1800,
          deletedAt: 1,
        },
      ],
      ascents: [],
    });
    expect(logs.run).toHaveLength(1);
    const next = planWeek(input({ logs, settings: withSetup(datedSetup()) }));
    expect(
      next.items.find((i) => i.exerciseId === bench!.exerciseId)?.targets,
    ).toMatchObject({
      load: { value: 45, unit: "lb" },
    });
    // The logged 3 mi week, up 5% in the first weeks: a 40% long run.
    const long = next.sessions.find((s) => s.workoutType === "long")!;
    expect(
      next.items.find((i) => i.plannedSessionId === long.id)?.targets,
    ).toMatchObject({ distance: { value: 1.3, unit: "mi" } });
  });

  it("carries a quality run's planned work into the next week", () => {
    const logsAs = (workoutType: string) =>
      groupLogs({
        sessions: [
          {
            id: "q",
            modality: "run",
            localDate: "2026-10-30",
            startedAt: 0,
            plannedSessionId: "p1",
            deletedAt: null,
          },
        ],
        sets: [],
        runs: [
          {
            sessionLogId: "q",
            workoutType,
            distanceValue: 4,
            distanceUnit: "mi",
            durationSec: 2000,
            rpe: 7,
            deletedAt: null,
          },
        ],
        ascents: [],
        items: [
          {
            plannedSessionId: "p1",
            exerciseId: null,
            targets: {
              workoutType: "threshold",
              quality: { work: 3000, advances: 1 },
            },
            deletedAt: null,
          },
        ],
      });
    const logs = logsAs("threshold");
    expect(logs.run[0]?.planned).toEqual({ work: 3000, advances: 1 });
    // Logged as intervals instead, the threshold plan doesn't carry over.
    expect(logsAs("intervals").run[0]?.planned).toBeUndefined();
    // It still counts as the last quality type, so threshold comes next.
    const after = planWeek(
      input({ logs: logsAs("intervals"), settings: withSetup(datedSetup()) }),
    );
    expect(
      after.sessions.find(
        (s) => s.id === plannedSessionId(after.week.startDate, "quality"),
      )?.workoutType,
    ).toBe("threshold");
    const next = planWeek(input({ logs, settings: withSetup(datedSetup()) }));
    const quality = next.sessions.find(
      (s) => s.id === plannedSessionId(next.week.startDate, "quality"),
    );
    expect(quality?.workoutType).toBe("intervals");
  });

  describe("open-block mode", () => {
    const runLog = (
      id: string,
      localDate: string,
      workoutType: string,
      fields: Record<string, unknown> = {},
    ) => ({
      session: {
        id,
        modality: "run" as const,
        localDate,
        startedAt: 0,
        plannedSessionId: `p-${id}`,
        deletedAt: null,
      },
      run: {
        sessionLogId: id,
        workoutType,
        distanceValue: 4,
        distanceUnit: "mi" as const,
        durationSec: 2400,
        rpe: 7,
        deletedAt: null,
        ...fields,
      },
      item: {
        plannedSessionId: `p-${id}`,
        exerciseId: null,
        targets: { workoutType, quality: { work: 2500, advances: 0 } },
        deletedAt: null,
      },
    });
    const planFrom = (
      runs: ReturnType<typeof runLog>[],
      onboarding: Onboarding | null = datedSetup(),
    ) => {
      const logs = groupLogs({
        sessions: runs.map((r) => r.session),
        sets: [],
        runs: runs.map((r) => r.run),
        ascents: [],
        items: runs.map((r) => r.item),
      });
      const week = planWeek(
        input({ logs, settings: { ...input().settings, onboarding } }),
      );
      const targetsOf = (type: string) => {
        const s = week.sessions.find(
          (x) => x.modality === "run" && x.workoutType === type,
        );
        return week.items.find((i) => i.plannedSessionId === s?.id)?.targets;
      };
      return { week, targetsOf };
    };
    const quality = (week: ReturnType<typeof planWeek>) =>
      week.sessions.find(
        (s) => s.id === plannedSessionId(week.week.startDate, "quality"),
      )?.workoutType;
    const easyPace = (p: ReturnType<typeof planFrom>) =>
      (p.targetsOf("easy")?.pace as { min: number }).min;

    it("schedules a fitness check 6 weeks after the last VDOT", () => {
      expect(quality(planFrom([]).week)).toBe("threshold");
      expect(quality(planFrom([], datedSetup("2026-09-21")).week)).toBe(
        "time_trial",
      );
      const trial = planFrom([], datedSetup("2026-09-21")).targetsOf(
        "time_trial",
      );
      expect(trial?.pace).toBeNull();
      expect(
        planFrom([], datedSetup("2026-09-21")).week.items.some((i) =>
          i.reasons.some((r) => /about \d+:\d\d/.test(r)),
        ),
      ).toBe(true);
    });

    it("sets VDOT from a logged time trial, and only from one", () => {
      const base = planFrom([], datedSetup("2026-09-21"));
      // A fast 5K time trial: faster paces, and no check due.
      const trial = planFrom(
        [
          runLog("t", "2026-10-30", "time_trial", {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 20 * 60,
            rpe: 10,
          }),
        ],
        datedSetup("2026-09-21"),
      );
      expect(quality(trial.week)).toBe("threshold");
      expect(easyPace(trial)).toBeLessThan(easyPace(base));
      // The same run logged as easy changes nothing.
      const easy = planFrom(
        [
          runLog("e", "2026-10-30", "easy", {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 20 * 60,
          }),
        ],
        datedSetup("2026-09-21"),
      );
      expect(quality(easy.week)).toBe("time_trial");
    });

    it("steps back after a quality run that wasn't finished", () => {
      // 40 mi weeks, so W isn't held at the 10-minute floor.
      const setup = datedSetup();
      const big = { ...setup, run: { ...setup.run!, weeklyDistance: 40 } };
      const thresholdWork = (completed: boolean) =>
        (
          planFrom(
            [
              runLog("a", "2026-10-27", "threshold", {
                completed,
                distanceValue: 20,
              }),
              runLog("b", "2026-10-29", "intervals", { distanceValue: 20 }),
            ],
            big,
          ).targetsOf("threshold")?.quality as { work: number }
        ).work;
      expect(thresholdWork(true)).toBeCloseTo(2750);
      expect(thresholdWork(false)).toBeCloseTo(2500 / 1.1);
    });

    it("lowers VDOT a point after 3 quality sessions over target RPE", () => {
      const over = (id: string, date: string, type: string) =>
        runLog(id, date, type, { rpe: 10 });
      const steady = planFrom([]);
      const two = planFrom([
        over("a", "2026-10-27", "threshold"),
        over("b", "2026-10-29", "intervals"),
      ]);
      expect(easyPace(two)).toBe(easyPace(steady));
      const three = planFrom([
        over("a", "2026-10-27", "threshold"),
        over("b", "2026-10-29", "intervals"),
        over("c", "2026-10-31", "threshold"),
      ]);
      expect(easyPace(three)).toBeGreaterThan(easyPace(steady));
      // A session at target in between resets the count.
      const reset = planFrom([
        over("a", "2026-10-27", "threshold"),
        over("b", "2026-10-29", "intervals"),
        runLog("c", "2026-10-30", "threshold", { rpe: 7 }),
        over("d", "2026-10-31", "intervals"),
      ]);
      expect(easyPace(reset)).toBe(easyPace(steady));
    });
  });

  it("orders same-day sessions by start time", () => {
    const session = (id: string, startedAt: number) => ({
      id,
      modality: "lift" as const,
      localDate: "2026-10-27",
      startedAt,
      deletedAt: null,
    });
    const set = (sessionLogId: string, loadValue: number) => ({
      sessionLogId,
      exerciseId: "e",
      index: 0,
      loadValue,
      loadUnit: "lb" as const,
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      deletedAt: null,
    });
    const { lift } = groupLogs({
      sessions: [session("late", 2), session("early", 1)],
      sets: [set("late", 60), set("early", 50)],
      runs: [],
      ascents: [],
    });
    expect(lift.map((l) => l.sets[0]?.loadValue)).toEqual([50, 60]);
  });

  it("reads ramp-slot targets planned before ramp sets were recorded", () => {
    const targets = {
      sets: 3,
      repMin: 8,
      repMax: 12,
      targetRir: 2,
      load: null,
    };
    const { lift } = groupLogs({
      sessions: [
        {
          id: "s",
          modality: "lift",
          localDate: "2026-10-27",
          startedAt: 1,
          plannedSessionId: "p",
          deletedAt: null,
        },
      ],
      sets: [],
      runs: [],
      ascents: [],
      items: [
        {
          plannedSessionId: "p",
          exerciseId: "a",
          targets: { ...targets, ramp: true },
          deletedAt: null,
        },
        { plannedSessionId: "p", exerciseId: "b", targets, deletedAt: null },
      ],
    });
    expect(lift[0]?.targets?.a?.rampSets).toBe(0);
    expect(lift[0]?.targets?.b?.rampSets).toBeUndefined();
  });

  it("has one spec per key", () => {
    expect(new Set(DEFAULT_WEEK.map((s) => s.key)).size).toBe(
      DEFAULT_WEEK.length,
    );
  });
});

describe("block calendar", () => {
  const first = planWeek(input());
  const saved = (block: NonNullable<WeekPlan["block"]>) => ({
    ...block,
    userId: 1,
    serverSeq: 1,
  });
  const blocks = [saved(first.block!)];
  const weekAt = (n: number, fields: Partial<WeekPlanInput> = {}) =>
    planWeek(input({ weekStart: addDays(MONDAY, 7 * n), blocks, ...fields }));
  const item = (plan: WeekPlan, key: string, i = 0) =>
    plan.items.find((it) => it.exerciseId === slotId(key, i))!;
  const lifted = (
    date: string,
    key: string,
    reps: number,
    { sets = 3, load = 50, exerciseIndex = 0 } = {},
  ): LiftSessionLog => ({
    session: { localDate: date },
    sets: Array.from({ length: sets }, (_, index) => ({
      exerciseId: slotId(key, exerciseIndex),
      index,
      loadValue: load,
      loadUnit: "lb" as const,
      band: null,
      reps,
      rir: 2,
      isWarmup: false,
    })),
    targets: {
      [slotId(key, exerciseIndex)]: {
        load: { value: load, unit: "lb" },
        band: null,
        sets,
        repMin: 8,
        repMax: 12,
        targetRir: 2,
        rampSets: 0,
      },
    },
  });
  const logs = (...lift: LiftSessionLog[]) => ({ lift, run: [], climb: [] });
  const blockRow = (index: number) =>
    saved({
      ...first.block!,
      id: index === 0 ? first.block!.id : `block-${index}`,
      startDate: addDays(MONDAY, index * 28),
      weekCount: 4,
    });
  const blockRows = (count: number) =>
    Array.from({ length: count }, (_, index) => blockRow(index));
  const targeted = (
    date: string,
    exerciseIndex: number,
    load: number,
    repMax = 12,
    key = "push_a",
    reps = 10,
    sets = 3,
  ) => {
    const exerciseId = slotId(key, exerciseIndex);
    const log = lifted(date, key, reps, { load, exerciseIndex, sets });
    return {
      ...log,
      targets: {
        ...log.targets,
        [exerciseId]: { ...log.targets![exerciseId]!, repMax },
      },
    };
  };
  const blockLogs = (
    count: number,
    exerciseIndex = 1,
    loadAt: (block: number, week: number) => number = () => 65,
    repMaxAt: (block: number, week: number) => number = () => 12,
    key = "push_a",
    repsAt: (block: number, week: number) => number = () => 10,
  ) =>
    Array.from({ length: count }, (_, block) =>
      Array.from({ length: 3 }, (_, week) =>
        targeted(
          addDays(MONDAY, block * 28 + week * 7),
          exerciseIndex,
          loadAt(block, week),
          repMaxAt(block, week),
          key,
          repsAt(block, week),
        ),
      ),
    ).flat();
  const twiceWeeklyBlockLogs = (
    count: number,
    loadAt: (block: number, loadingExposure: number) => number,
  ) =>
    Array.from({ length: count }, (_, block) => {
      const startDay = block * 28;
      const loading = [0, 3, 7, 10, 14, 17].map((day, exposure) =>
        targeted(addDays(MONDAY, startDay + day), 1, loadAt(block, exposure)),
      );
      const deload = [21, 24].map((day) =>
        targeted(
          addDays(MONDAY, startDay + day),
          1,
          loadAt(block, 5),
          12,
          "push_a",
          10,
          2,
        ),
      );
      return [...loading, ...deload];
    }).flat();
  const decisionFor = (plan: WeekPlan, exerciseIndex: number, key = "push_a") =>
    plan.decisions.find(
      (decision) => decision.inputs.exerciseId === slotId(key, exerciseIndex),
    )!;

  it("plans e1rm_rir lifts from onboarding e1RM", () => {
    const exerciseId = slotId("push_a", 0);
    const onboarding: Onboarding = {
      completedAt: Date.parse("2026-10-01T00:00:00Z"),
      lifts: [
        {
          exerciseId,
          load: { value: 100, unit: "lb" },
          reps: 8,
          rir: 2,
        },
      ],
      run: null,
      climb: null,
    };
    const plan = weekAt(0, {
      settings: { ...input().settings, onboarding },
    });
    const planned = item(plan, "push_a");
    expect(planned.targets.load).not.toBeNull();
    expect(planned.reasons.some((reason) => reason.includes("e1RM"))).toBe(
      true,
    );
  });

  it("does not plan heavier than a missed target", () => {
    const missed = lifted(MONDAY, "push_a", 5, { load: 50 });
    const plan = weekAt(1, { logs: logs(missed) });
    const plannedLoad = (item(plan, "push_a").targets.load as { value: number })
      .value;
    expect(plannedLoad).toBeLessThanOrEqual(50);
  });

  it("steps double progression up after reaching the top on every set", () => {
    const doubleProgressionExercises = exercises.map((exercise) =>
      exercise.id === slotId("push_a", 1)
        ? { ...exercise, progressionModel: "double_progression" as const }
        : exercise,
    );
    const plan = weekAt(1, {
      exercises: doubleProgressionExercises,
      logs: logs(
        lifted(addDays(MONDAY, 6), "push_a", 12, {
          exerciseIndex: 1,
          load: 20,
        }),
      ),
    });
    const planned = item(plan, "push_a", 1);
    expect((planned.targets.load as { value: number }).value).toBeGreaterThan(
      20,
    );
  });

  it("puts an active variation plateau into the plan", () => {
    const exerciseId = slotId("push_a", 0);
    const group = "plateau-test";
    const exercisesWithVariation = exercises.map((exercise) =>
      exercise.id === exerciseId
        ? { ...exercise, substitutionGroup: group }
        : exercise,
    );
    const variation: PlanExercise = {
      ...exercisesWithVariation.find((exercise) => exercise.id === exerciseId)!,
      id: weekId("plateau-variation"),
      name: "Plateau variation",
      progressionModel: "double_progression",
      increment: null,
    };
    const history = Array.from({ length: 18 }, (_, index) =>
      lifted(addDays(MONDAY, index - 18), "push_a", 5, { load: 50 }),
    );
    const plan = weekAt(0, {
      exercises: [...exercisesWithVariation, variation],
      logs: logs(...history),
    });
    const session = plan.sessions.find(
      (candidate) => candidate.workoutType === "push_a",
    )!;
    const planned = plan.items.find(
      (candidate) =>
        candidate.plannedSessionId === session.id && candidate.position === 0,
    )!;
    expect(planned.exerciseId).toBe(variation.id);
    expect(planned.reasons[0]).toContain(
      `${variation.name} in place of ${exercisesWithVariation.find((exercise) => exercise.id === exerciseId)!.name}`,
    );
  });

  it("carries Sunday Pull and Legs lift history into Monday scheduling protections", () => {
    const sunday = addDays(MONDAY, -1);
    const afterPull = weekAt(0, {
      logs: logs(lifted(sunday, "pull_a", 5, { load: 40 })),
    });
    const mondayAfterPull = afterPull.schedule.best.placements.filter(
      (p) => p.weekday === 1,
    );
    expect(mondayAfterPull.some((p) => p.key === "limit")).toBe(false);
    expect(mondayAfterPull.some((p) => p.key.startsWith("pull"))).toBe(false);

    const afterLegs = weekAt(0, {
      logs: logs(lifted(sunday, "legs_a", 5, { load: 60 })),
    });
    const mondayAfterLegs = afterLegs.schedule.best.placements.filter(
      (p) => p.weekday === 1,
    );
    expect(
      mondayAfterLegs.some((p) => p.key === "quality" || p.key === "long"),
    ).toBe(false);
    expect(mondayAfterLegs.some((p) => p.key.startsWith("legs"))).toBe(false);

    const pushLog = lifted(sunday, "push_b", 5, { load: 30 });
    const pullLog = lifted(sunday, "pull_a", 5, { load: 40 });
    const combinedSunday = {
      session: pushLog.session,
      sets: [...pushLog.sets, ...pullLog.sets],
    };
    const afterCombined = weekAt(0, { logs: logs(combinedSunday) });
    const mondayAfterCombined = afterCombined.schedule.best.placements.filter(
      (p) => p.weekday === 1,
    );
    expect(mondayAfterCombined.some((p) => p.key === "limit")).toBe(false);
    expect(
      mondayAfterCombined.some(
        (p) => p.key.startsWith("push") || p.key.startsWith("pull"),
      ),
    ).toBe(false);
  });

  it("repeats last week's loads instead of progressing when 2+ sessions were missed", () => {
    const prevLog = lifted(addDays(MONDAY, 6), "push_a", 12, {
      load: 100,
    });
    const prevRun = {
      session: { localDate: addDays(MONDAY, 2), rpe: 6 },
      run: {
        workoutType: "easy" as const,
        distanceValue: 10,
        distanceUnit: "mi" as const,
        durationSec: 90 * 60,
        avgHr: null,
        notes: null,
      },
    };
    const normal = planWeek(
      input({
        weekStart: addDays(MONDAY, 7),
        blocks,
        logs: { lift: [prevLog], run: [prevRun], climb: [] },
        previousWeekMissed: 1,
      }),
    );
    const repeated = planWeek(
      input({
        weekStart: addDays(MONDAY, 7),
        blocks,
        logs: { lift: [prevLog], run: [prevRun], climb: [] },
        previousWeekMissed: 2,
      }),
    );
    const totalRunDistance = (plan: ReturnType<typeof planWeek>) =>
      plan.items
        .filter((i) => i.kind === "run_segment")
        .reduce(
          (sum, i) =>
            sum +
            ((i.targets.distance as { value: number } | null)?.value ?? 0),
          0,
        );
    expect(totalRunDistance(normal)).toBeGreaterThan(10);
    expect(totalRunDistance(repeated)).toBeLessThanOrEqual(10);
    const normalLoad = (
      item(normal, "push_a").targets.load as { value: number }
    ).value;
    const repeatedItem = item(repeated, "push_a");
    const repeatedLoad = (repeatedItem.targets.load as { value: number }).value;
    expect(normalLoad).toBeGreaterThan(100);
    expect(repeatedLoad).toBe(100);
    expect(repeatedItem.targets.rampSets).toBe(0);
    expect(
      repeatedItem.reasons.some((r) =>
        r.includes("Repeating last week's loads"),
      ),
    ).toBe(true);
    const climbSession = repeated.sessions.find((s) => s.modality === "climb")!;
    const climbItem = repeated.items.find(
      (i) => i.plannedSessionId === climbSession.id,
    )!;
    expect(climbItem.targets.held).toBe(true);
  });

  it("starts the next block from e1RM after a logged deload", () => {
    const onboarding: Onboarding = {
      completedAt: Date.parse("2026-10-01T00:00:00Z"),
      lifts: [
        {
          exerciseId: slotId("push_a", 0),
          load: { value: 100, unit: "lb" },
          reps: 8,
          rir: 2,
        },
      ],
      run: null,
      climb: null,
    };
    const settings = { ...input().settings, onboarding };
    const firstLog = lifted(MONDAY, "push_a", 12, { load: 100 });
    const deloadDate = addDays(MONDAY, 21);
    const deload = planWeek(
      input({
        weekStart: deloadDate,
        blocks,
        settings,
        logs: logs(firstLog),
      }),
    );
    const deloadLoad = (
      item(deload, "push_a").targets.load as { value: number }
    ).value;
    const deloadLog = lifted(deloadDate, "push_a", 12, { load: deloadLoad });
    const next = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks,
        settings,
        logs: logs(firstLog, deloadLog),
      }),
    );
    const nextItem = item(next, "push_a");
    const nextLoad = (nextItem.targets.load as { value: number }).value;
    expect(nextLoad).toBeGreaterThan(deloadLoad);
    expect(nextItem.reasons.some((reason) => reason.includes("e1RM"))).toBe(
      true,
    );
  });

  it("holds a double-progression debut logged during deload", () => {
    const doubleProgressionExercises = exercises.map((exercise) =>
      exercise.id === slotId("push_a", 1)
        ? { ...exercise, progressionModel: "double_progression" as const }
        : exercise,
    );
    const deloadLog = targeted(addDays(MONDAY, 27), 1, 60);
    const next = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        exercises: doubleProgressionExercises,
        logs: logs(deloadLog),
      }),
    );
    const nextItem = item(next, "push_a", 1);
    expect(nextItem.targets.load).toEqual({ value: 60, unit: "lb" });
    expect(
      nextItem.reasons.some((reason) => reason.includes("No history yet")),
    ).toBe(false);
  });

  it("derives an e1RM load from a debut logged during deload", () => {
    const deloadLog = targeted(addDays(MONDAY, 27), 0, 60);
    const next = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        logs: logs(deloadLog),
      }),
    );
    const nextItem = item(next, "push_a");
    expect(nextItem.targets.load).not.toBeNull();
    expect(nextItem.reasons.some((reason) => reason.includes("e1RM"))).toBe(
      true,
    );
  });

  it("plans a year's worth of lift history under the per-session budget", () => {
    const weekdays = [0, 1, 2, 4, 5, 6];
    const keys = Object.keys(TEMPLATE_NAMES);
    const history = Array.from({ length: 52 }, (_, week) =>
      keys.map((key, index) =>
        lifted(
          addDays(MONDAY, -7 * (52 - week) + (weekdays[index] ?? 0)),
          key,
          10,
          { load: 50 },
        ),
      ),
    ).flat();
    const start = now();
    const plan = planWeek(input({ logs: logs(...history) }));
    const duration = now() - start;
    const liftSessions = plan.sessions.filter(
      (session) => session.modality === "lift",
    );
    expect(duration / liftSessions.length).toBeLessThan(50);
  });

  it("writes blocks and weeks with the engine version", () => {
    expect(first.block?.engineVersion).toBe(PLAN_VERSION);
    expect(first.week.engineVersion).toBe(PLAN_VERSION);
  });

  it("steps main lifts' RIR across a block of any length, then restarts at 3", () => {
    for (const weekCount of [3, 4, 5, 6]) {
      const long = [saved({ ...first.block!, weekCount })];
      const plans = Array.from({ length: weekCount + 1 }, (_, n) =>
        weekAt(n, { blocks: long }),
      );
      expect(plans.map((p) => p.week.type)).toEqual([
        ...Array<string>(weekCount - 1).fill("loading"),
        "deload",
        "loading",
      ]);
      const rir = plans.map((p) => item(p, "push_a").targets.targetRir);
      const loading = {
        3: [3, 1],
        4: [3, 2, 1],
        5: [3, 2, 2, 1],
        6: [3, 2, 2, 1, 1],
      }[weekCount]!;
      expect(rir).toEqual([...loading, 3, 3]);
      expect(plans.map((p) => item(p, "push_a", 2).targets.targetRir)).toEqual([
        ...Array<number>(weekCount - 1).fill(2),
        3,
        2,
      ]);
    }
  });

  it("halves the sets and takes about 90% of week 1's load on the deload", () => {
    const deload = weekAt(3, {
      logs: logs(
        lifted(MONDAY, "push_a", 12, { load: 50 }),
        lifted(addDays(MONDAY, 8), "push_a", 12, { load: 55 }),
        lifted(addDays(MONDAY, 16), "push_a", 12, { load: 60 }),
      ),
    });
    const bench = item(deload, "push_a");
    expect(bench.targets).toMatchObject({
      sets: 2,
      targetRir: 3,
      load: { value: 45, unit: "lb" },
    });
    expect(bench.reasons).toContain("45 lb, about 90% of week 1's weight.");
    expect(item(deload, "push_a", 3).targets).toMatchObject({ sets: 2 });
  });

  it("adds a ramp set after met targets, within the hard-set cap", () => {
    const met = weekAt(1, { logs: logs(lifted(MONDAY, "push_a", 12)) });
    expect(item(met, "push_a").targets).toMatchObject({ sets: 4, rampSets: 1 });
    expect(item(met, "push_a").reasons).toContain(
      "Met last week's targets, so 4 sets this week.",
    );
    expect(item(met, "push_b").targets.sets).toBe(3);

    const missed = weekAt(1, { logs: logs(lifted(MONDAY, "push_a", 5)) });
    expect(item(missed, "push_a").targets.sets).toBe(3);

    const chest = exercises.map((e) =>
      e.name.startsWith("push") ? { ...e, primaryMuscles: ["chest"] } : e,
    );
    const capped = weekAt(1, {
      exercises: chest,
      logs: logs(lifted(MONDAY, "push_a", 12)),
    });
    expect(item(capped, "push_a").targets.sets).toBe(3);
    expect(item(capped, "push_a").reasons).toContain(
      "3 sets: chest is at its cap of 20 hard sets this week.",
    );
  });

  it("deloads early when two main lifts stall, moving the calendar", () => {
    const stall = (key: string, days: number[]) =>
      days.map((d) => lifted(addDays(MONDAY, d), key, 5));
    const early = weekAt(1, {
      logs: logs(...stall("push_a", [0, 3]), ...stall("legs_a", [2, 6])),
    });
    expect(early.week).toMatchObject({ index: 1, type: "deload" });
    expect(early.block).toMatchObject({
      id: first.block!.id,
      startDate: MONDAY,
      weekCount: 2,
      engineVersion: PLAN_VERSION,
    });
    expect(
      item(early, "push_a").reasons.some((r) => r.startsWith("Early deload")),
    ).toBe(true);
    const next = planWeek(
      input({ weekStart: addDays(MONDAY, 14), blocks: [saved(early.block!)] }),
    );
    expect(next.week.index).toBe(0);
    expect(next.block?.startDate).toBe(addDays(MONDAY, 14));

    const one = weekAt(1, { logs: logs(...stall("push_a", [0, 3])) });
    expect([one.week.type, one.block]).toEqual(["loading", null]);
  });

  it("counts a flat double-progression block as a stall in the next block", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        logs: logs(
          ...blockLogs(1),
          lifted(addDays(MONDAY, 27), "push_a", 10, {
            sets: 2,
            load: 65,
            exerciseIndex: 1,
          }),
        ),
      }),
    );
    const decision = decisionFor(plan, 1);
    expect(plan.week.type).toBe("loading");
    expect(decision.inputs.state).toMatchObject({
      lastOutcome: "stalled",
      lastStallDate: addDays(MONDAY, 14),
      stallCount: 1,
      blockStall: { status: "counted", progressionOutcome: "done" },
    });
    expect(decision.rules[0]).toBe("block_stall");
    expect(decision.rules).not.toContain("cut_after_stall");
    expect(decision.outputs.targets.load).toEqual({ value: 65, unit: "lb" });
    expect(decision.outputs.reasons[0]).toBe(
      "No weight or rep increase all block, so this counts as a stall.",
    );
    expect(
      decision.outputs.reasons.some((reason) =>
        reason.includes("Second miss in a row"),
      ),
    ).toBe(false);
  });

  it.each([
    ["done", 10, 65],
    ["top", 12, 70],
  ] as const)(
    "uses the latest loading target after a deload when outcome is %s",
    (outcome, reps, expectedLoad) => {
      const exerciseId = slotId("push_a", 1);
      const exercisesWithIncrement = exercises.map((exercise) =>
        exercise.id === exerciseId
          ? { ...exercise, increment: { value: 5, unit: "lb" as const } }
          : exercise,
      );
      const deload = targeted(addDays(MONDAY, 27), 1, 60, 12, "push_a", 10, 2);
      const plan = planWeek(
        input({
          weekStart: addDays(MONDAY, 28),
          blocks: blockRows(2),
          exercises: exercisesWithIncrement,
          logs: logs(
            ...blockLogs(
              1,
              1,
              () => 65,
              () => 12,
              "push_a",
              () => reps,
            ),
            deload,
          ),
        }),
      );
      const decision = decisionFor(plan, 1);
      expect(decision.inputs.state).toMatchObject({
        blockStall: { status: "counted", progressionOutcome: outcome },
      });
      expect(decision.outputs.targets.load).toEqual({
        value: expectedLoad,
        unit: "lb",
      });
    },
  );

  it("keeps a twice-weekly rollover step when older exposures are trimmed", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 56),
        blocks: blockRows(3),
        logs: logs(
          ...twiceWeeklyBlockLogs(2, (block, exposure) =>
            block === 0 ? (exposure === 5 ? 70 : 65) : 75,
          ),
        ),
      }),
    );
    const decision = decisionFor(plan, 1);
    const state = decision.inputs.state!;
    expect(state.exposures).toHaveLength(6);
    expect(
      state.exposures.some((exposure) => exposure.date === addDays(MONDAY, 17)),
    ).toBe(false);
    expect(state.blockProgress).toMatchObject({
      loadingCount: 6,
      progressed: true,
      lastLoadingDate: addDays(MONDAY, 45),
    });
    expect(state.stallCount).toBe(0);
    expect(decision.rules).not.toContain("block_stall");
  });

  it("counts a flat twice-weekly block after exposures roll over", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 56),
        blocks: blockRows(3),
        logs: logs(
          ...twiceWeeklyBlockLogs(2, (block, exposure) =>
            block === 0 ? (exposure === 5 ? 70 : 65) : 70,
          ),
        ),
      }),
    );
    const decision = decisionFor(plan, 1);
    expect(decision.inputs.state).toMatchObject({
      blockProgress: {
        loadingCount: 6,
        progressed: false,
        lastLoadingDate: addDays(MONDAY, 45),
      },
      stallCount: 1,
      lastStallDate: addDays(MONDAY, 45),
    });
    expect(decision.rules).toContain("block_stall");
  });

  it("starts the plateau handler after three flat double-progression blocks", () => {
    const startedOn = addDays(MONDAY, 84);
    const logsThroughPlateauStart = logs(
      ...blockLogs(3),
      targeted(startedOn, 1, 65),
    );
    const plan = planWeek(
      input({
        weekStart: startedOn,
        blocks: blockRows(4),
        logs: logsThroughPlateauStart,
      }),
    );
    expect(decisionFor(plan, 1).inputs.state).toMatchObject({
      stallCount: 0,
      plateaus: 1,
      plateau: { action: "rep_scheme", startedOn },
    });
    const active = planWeek(
      input({
        weekStart: addDays(
          startedOn,
          ENGINE_CONFIG.lift.progression.plateauDays - 7,
        ),
        blocks: blockRows(4),
        logs: logsThroughPlateauStart,
      }),
    );
    expect(decisionFor(active, 1).rules).toContain("plateau_rep_scheme");
    const expired = planWeek(
      input({
        weekStart: addDays(
          startedOn,
          ENGINE_CONFIG.lift.progression.plateauDays,
        ),
        blocks: blockRows(5),
        logs: logsThroughPlateauStart,
      }),
    );
    expect(decisionFor(expired, 1).rules).not.toContain("plateau_rep_scheme");
  });

  it("does not count a block with a heavier target load as stalled", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        logs: logs(
          ...blockLogs(1, 1, (_block, week) => (week === 0 ? 65 : 70)),
        ),
      }),
    );
    expect(decisionFor(plan, 1).rules).not.toContain("block_stall");
    expect(decisionFor(plan, 1).inputs.state).toMatchObject({
      lastOutcome: "done",
      stallCount: 0,
    });
  });

  it("counts a repMax extension as progress within a block", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        logs: logs(
          ...blockLogs(
            1,
            1,
            () => 65,
            (_block, week) => (week === 0 ? 12 : 13),
          ),
        ),
      }),
    );
    expect(decisionFor(plan, 1).rules).not.toContain("block_stall");
    expect(decisionFor(plan, 1).inputs.state).toMatchObject({
      lastOutcome: "done",
      stallCount: 0,
    });
  });

  it("never block-stalls e1rm_rir lifts", () => {
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 28),
        blocks: blockRows(2),
        logs: logs(...blockLogs(1, 0)),
      }),
    );
    expect(decisionFor(plan, 0).rules).not.toContain("block_stall");
    expect(decisionFor(plan, 0).inputs.state).toMatchObject({
      lastOutcome: "done",
      stallCount: 0,
      blockStall: null,
    });
  });

  it("does not early-deload after two double-progression main lifts stall", () => {
    const mainIds = new Set([slotId("push_a", 0), slotId("legs_a", 0)]);
    const mainExercises = exercises.map((exercise) =>
      mainIds.has(exercise.id)
        ? {
            ...exercise,
            progressionModel: "double_progression" as const,
            increment: { value: 5, unit: "lb" as const },
          }
        : exercise,
    );
    const logsThroughFirstNextWeek = (key: string) => [
      ...blockLogs(
        1,
        0,
        () => 65,
        () => 12,
        key,
      ),
      targeted(addDays(MONDAY, 28), 0, 65, 12, key),
    ];
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 42),
        blocks: blockRows(2),
        exercises: mainExercises,
        logs: logs(
          ...logsThroughFirstNextWeek("push_a"),
          ...logsThroughFirstNextWeek("legs_a"),
        ),
      }),
    );
    expect(plan.week).toMatchObject({ index: 2, type: "loading" });
    expect(plan.block).toBeNull();
    expect(
      plan.items.some((planned) =>
        planned.reasons.some((reason) => reason.startsWith("Early deload")),
      ),
    ).toBe(false);
    for (const key of ["push_a", "legs_a"]) {
      expect(decisionFor(plan, 0, key).inputs.state).toMatchObject({
        lastStallDate: addDays(MONDAY, 14),
        stallCount: 1,
      });
    }
  });

  it("lightens the first session back after a layoff", () => {
    const firstLiftKey = planWeek(input())
      .sessions.filter((s) => s.modality === "lift")
      .sort((a, b) => a.date.localeCompare(b.date))[0]!.workoutType;
    const secondLiftKey = planWeek(input())
      .sessions.filter((s) => s.modality === "lift")
      .sort((a, b) => a.date.localeCompare(b.date))[1]!.workoutType;
    const firstLiftDate = planWeek(input()).sessions.find(
      (s) => s.workoutType === firstLiftKey,
    )!.date;
    const after = (days: number) =>
      planWeek(
        input({
          logs: logs(
            lifted(addDays(firstLiftDate, -days), firstLiftKey, 10),
            lifted(addDays(firstLiftDate, -days), secondLiftKey, 10),
          ),
        }),
      );
    const loads = (plan: WeekPlan) =>
      [firstLiftKey, secondLiftKey].map(
        (key) => (item(plan, key).targets.load as { value: number }).value,
      );
    expect(loads(after(6))).toEqual([50, 50]);
    expect(loads(after(7))).toEqual([45, 50]);
    expect(loads(after(13))).toEqual([45, 50]);
    expect(loads(after(14))).toEqual([45, 50]);
    expect(loads(after(20))).toEqual([45, 50]);
    expect(item(after(20), firstLiftKey).reasons).toContain(
      "20 days since your last lift: 10% lighter for your first session back.",
    );
  });

  it.each([10, 20])(
    "holds accessory progression and explains a %s-day layoff",
    (gap) => {
      const firstLiftSession = planWeek(input())
        .sessions.filter((s) => s.modality === "lift")
        .sort((a, b) => a.date.localeCompare(b.date))[0]!;
      const firstLiftKey = firstLiftSession.workoutType;
      const date = addDays(firstLiftSession.date, -gap);
      const mainLog = lifted(date, firstLiftKey, 10);
      const accessoryId = slotId(firstLiftKey, 1);
      const accessorySets = Array.from({ length: 3 }, (_, index) => ({
        exerciseId: accessoryId,
        index,
        loadValue: 50,
        loadUnit: "lb" as const,
        band: null,
        reps: 12,
        rir: 2,
        isWarmup: false,
      }));
      const log: LiftSessionLog = {
        ...mainLog,
        sets: [...mainLog.sets, ...accessorySets],
        targets: {
          ...mainLog.targets,
          [accessoryId]: {
            load: { value: 50, unit: "lb" },
            band: null,
            sets: 3,
            repMin: 8,
            repMax: 12,
            targetRir: 2,
            rampSets: 0,
          },
        },
      };
      const plan = planWeek(input({ logs: logs(log) }));
      const main = item(plan, firstLiftKey);
      const accessory = item(plan, firstLiftKey, 1);

      expect(main.targets.load).toEqual({ value: 45, unit: "lb" });
      expect(accessory.targets.load).toEqual({ value: 50, unit: "lb" });
      expect(accessory.reasons).toContain(
        `${gap} days since your last lift: accessories keep their weight.`,
      );
      expect(
        plan.decisions.find(
          (decision) => decision.plannedItemId === accessory.id,
        )?.rules,
      ).toContain("layoff_accessory_hold");
    },
  );
});

describe("race mode (SPEC §5.2)", () => {
  const race = {
    name: "Spring Half",
    date: addDays(MONDAY, 7 * 13 + 6),
    distanceValue: 13.1,
    distanceUnit: "mi" as const,
    startDate: MONDAY,
  };
  const weekAt = (n: number, onboarding: Onboarding = datedSetup()) =>
    planWeek(
      input({
        weekStart: addDays(MONDAY, 7 * n),
        settings: {
          ...withSetup(onboarding),
          goals: { race, targetLifts: [] },
        },
      }),
    );
  const runs = (plan: WeekPlan) =>
    plan.sessions.filter((s) => s.modality === "run");
  const runItem = (plan: WeekPlan, workoutType: string) => {
    const session = runs(plan).find((s) => s.workoutType === workoutType)!;
    return plan.items.find((i) => i.plannedSessionId === session.id)!;
  };

  it("owns the calendar: 4-week blocks back to the taper, then recovery", () => {
    const types = Array.from({ length: 16 }, (_, n) => weekAt(n).week.type);
    expect(types).toEqual([
      ...["loading", "loading", "loading", "deload"],
      ...["loading", "loading", "loading", "deload"],
      ...["loading", "loading", "loading", "deload"],
      "taper",
      "taper",
      "deload",
      "loading",
    ]);
    expect(weekAt(0).block).toMatchObject({
      startDate: MONDAY,
      weekCount: 4,
      name: "Spring Half",
    });
    // Open-block mode resumes after the recovery week.
    expect(weekAt(15).block).toMatchObject({
      startDate: addDays(MONDAY, 7 * 15),
      weekCount: 4,
      name: null,
    });
  });

  it("lifts a taper week as a deload and cuts run volume", () => {
    const taper = weekAt(12);
    const legs = taper.items.find((i) => i.exerciseId === slotId("legs_a", 1))!;
    expect(legs.targets.sets).toBeLessThan(3);
    expect(legs.reasons.join(" ")).toContain("Taper week");
    expect(runItem(taper, "easy").reasons).toContain("Taper week: 25% less.");
    expect(runItem(weekAt(13), "easy").reasons).toContain(
      "Taper week: 40% less.",
    );
  });

  it("runs threshold in base and race-pace work late, with no fitness check", () => {
    const stale = datedSetup("2026-01-05");
    expect(runs(weekAt(0, stale)).map((s) => s.workoutType)).toContain(
      "time_trial",
    );
    const specific = runs(weekAt(9, stale)).map((s) => s.workoutType);
    expect(specific).not.toContain("time_trial");
    expect(specific).toContain("threshold");
    expect(runs(weekAt(1)).map((s) => s.workoutType)).toContain("threshold");
  });

  it("puts the race on race day in place of the long run", () => {
    const raceWeek = weekAt(13);
    const raceRun = runs(raceWeek).find((s) => s.date === race.date)!;
    expect(raceRun.workoutType).toBe("time_trial");
    expect(raceRun.intent).toBe("key");
    expect(runs(raceWeek)).toHaveLength(3);
    const targets = runItem(raceWeek, "time_trial").targets as {
      trial: { distance: { value: number } };
    };
    expect(targets.trial.distance.value).toBeCloseTo(13.1, 1);
    expect(runItem(raceWeek, "time_trial").reasons[0]).toMatch(/^Race day/);
  });

  it("moves runs around a midweek race and keeps after-race runs easy", () => {
    const midweek = { ...race, date: addDays(MONDAY, 7 * 13 + 2) };
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 7 * 13),
        settings: {
          ...withSetup(datedSetup()),
          goals: { race: midweek, targetLifts: [] },
        },
      }),
    );
    const byDate = runs(plan).map((s) => [isoWeekday(s.date), s.workoutType]);
    expect(byDate).toContainEqual([3, "time_trial"]);
    expect(byDate).toContainEqual([5, "easy"]);
    expect(byDate).not.toContainEqual([5, "threshold"]);
  });

  it("ends an open block where race mode begins", () => {
    const open = planWeek(input({ weekStart: addDays(MONDAY, -14) })).block!;
    const plan = weekAt(0);
    const withOpen = planWeek(
      input({
        weekStart: MONDAY,
        blocks: [open],
        settings: {
          ...withSetup(datedSetup()),
          goals: { race, targetLifts: [] },
        },
      }),
    );
    expect(plan.endedBlock).toBeNull();
    expect(withOpen.endedBlock).toMatchObject({
      id: open.id,
      startDate: addDays(MONDAY, -14),
      weekCount: 2,
    });
    expect(withOpen.block?.startDate).toBe(MONDAY);
  });

  it("keeps planned taper and recovery weeks out of the volume base after the race goal goes", () => {
    const ran = [9, 10, 11, 12, 13, 14].map((n) => {
      const id = `r${n}`;
      const localDate = addDays(MONDAY, 7 * n + 6);
      return {
        session: {
          id,
          modality: "run" as const,
          localDate,
          startedAt: 0,
          plannedSessionId: null,
          deletedAt: null,
        },
        run: {
          sessionLogId: id,
          workoutType: "long",
          distanceValue: n < 12 ? 30 : 10,
          distanceUnit: "mi" as const,
          durationSec: 3600,
          rpe: 4,
          deletedAt: null,
        },
      };
    });
    const weeks = [12, 13, 14].map((n) => ({
      id: weekId(addDays(MONDAY, 7 * n)),
      type: n < 14 ? ("taper" as const) : ("deload" as const),
      deletedAt: null,
    }));
    const plan = planWeek(
      input({
        weekStart: addDays(MONDAY, 7 * 15),
        weeks,
        settings: withSetup(datedSetup()),
        logs: groupLogs({
          sessions: ran.map((r) => r.session),
          sets: [],
          runs: ran.map((r) => r.run),
          ascents: [],
          items: [],
        }),
      }),
    );
    expect(runItem(plan, "easy").reasons).toContain(
      "Your last 3 loading weeks averaged 30.",
    );
  });

  it("adds warnings to the plan's reasons", () => {
    const late = planWeek(
      input({
        settings: {
          ...withSetup(datedSetup()),
          goals: {
            race: { ...race, startDate: addDays(MONDAY, 7 * 8) },
            targetLifts: [],
          },
        },
        weekStart: addDays(MONDAY, 7 * 8),
      }),
    );
    expect(runItem(late, "easy").reasons.join(" ")).toContain(
      "Only 6 weeks to train",
    );
  });

  it("scopes dailyReadiness adjustments to the flagged date across lift, run and climb", () => {
    const baseline = planWeek(input());
    const limitSession = baseline.sessions.find(
      (s) => s.id === plannedSessionId(MONDAY, "limit"),
    )!;
    const qualitySession = baseline.sessions.find(
      (s) => s.id === plannedSessionId(MONDAY, "quality"),
    )!;
    const flaggedLift = baseline.sessions.find(
      (s) =>
        s.modality === "lift" &&
        s.date !== limitSession.date &&
        s.date !== qualitySession.date,
    )!;
    const greenLift = baseline.sessions.find(
      (s) =>
        s.modality === "lift" &&
        s.date !== limitSession.date &&
        s.date !== qualitySession.date &&
        s.date !== flaggedLift.date,
    )!;
    const adjusted = planWeek(
      input({
        dailyReadiness: {
          [limitSession.date]: { readiness: "yellow", pain: [] },
          [qualitySession.date]: { readiness: "yellow", pain: [] },
          [flaggedLift.date]: { readiness: "yellow", pain: [] },
        },
      }),
    );

    const climbAfter = adjusted.sessions.find((s) => s.id === limitSession.id)!;
    expect(limitSession.workoutType).toBe("limit");
    expect(climbAfter.workoutType).toBe("volume");

    const qualityAfter = adjusted.sessions.find(
      (s) => s.id === qualitySession.id,
    )!;
    expect(qualitySession.workoutType).toBe("time_trial");
    expect(qualityAfter.workoutType).toBe("easy");

    // Unflagged lift stays untouched (green).
    const greenSetsBefore = baseline.items
      .filter((i) => i.plannedSessionId === greenLift.id)
      .map((i) => i.targets.sets);
    const greenSetsAfter = adjusted.items
      .filter((i) => i.plannedSessionId === greenLift.id)
      .map((i) => i.targets.sets);
    expect(greenSetsAfter).toEqual(greenSetsBefore);

    // Flagged lift gets yellow adjustments (+1 RIR, ~20% fewer sets).
    const liftFirstBefore = baseline.items.find(
      (i) => i.plannedSessionId === flaggedLift.id && i.position === 0,
    )!;
    const liftFirstAfter = adjusted.items.find(
      (i) => i.plannedSessionId === flaggedLift.id && i.position === 0,
    )!;
    expect(
      liftFirstAfter.reasons.some((r) => r.includes("Yellow readiness")),
    ).toBe(true);
    expect(liftFirstAfter.targets.targetRir).toBe(
      (liftFirstBefore.targets.targetRir as number) + 1,
    );
  });

  it("pulls the global deload forward for lift, run and climb when 2+ reactive signals hold in week 3", () => {
    const week3 = addDays(MONDAY, 14);
    const sore = { legs: 2, upperPush: 2, upperPull: 1, forearmsFingers: 0 };
    const checkins = [
      ...Array.from({ length: 10 }, (_, i) => ({
        date: addDays(week3, -17 + i),
        sleep: i % 2 === 0 ? 4 : 5,
        energy: i % 2 === 0 ? 4 : 5,
        soreness: { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 },
        motivation: null,
        painFlags: [],
        deletedAt: null,
      })),
      ...[5, 4, 3, 1].map((daysAgo) => ({
        date: addDays(week3, -daysAgo),
        sleep: 1,
        energy: 1,
        soreness: sore,
        motivation: null,
        painFlags: [],
        deletedAt: null,
      })),
    ];

    const plan = planWeek(
      input({
        weekStart: week3,
        blocks: [
          {
            id: "block-1",
            createdAt: 0,
            name: null,
            startDate: MONDAY,
            weekCount: 4,
            engineVersion: PLAN_VERSION,
            deletedAt: null,
          },
        ],
        checkins,
      }),
    );

    expect(plan.week.type).toBe("deload");
    expect(plan.block?.weekCount).toBe(3);

    const liftItem = plan.items.find((i) => i.kind === "exercise")!;
    const runItemRow = plan.items.find((i) => i.kind === "run_segment")!;
    const climbItem = plan.items.find((i) => i.kind === "climb_block")!;
    for (const item of [liftItem, runItemRow, climbItem]) {
      expect(
        item.reasons.some((r) => r.includes("Reactive deload pulled forward")),
      ).toBe(true);
    }
  });

  it("marks red-readiness recovery climbs without pain as held so they do not advance progression", () => {
    const limitDate = planWeek(input()).sessions.find(
      (s) => s.id === plannedSessionId(MONDAY, "limit"),
    )!.date;
    const plan = planWeek(
      input({
        dailyReadiness: {
          [limitDate]: { readiness: "red", pain: [] },
        },
      }),
    );
    const climbSession = plan.sessions.find(
      (s) => s.id === plannedSessionId(MONDAY, "limit"),
    )!;
    const climbItem = plan.items.find(
      (i) => i.plannedSessionId === climbSession.id,
    )!;
    expect(climbSession.workoutType).toBe("volume");
    expect(climbItem.targets.held).toBe(true);

    const grouped = groupLogs({
      sessions: [
        {
          id: "log-red-climb",
          plannedSessionId: climbSession.id,
          modality: "climb",
          localDate: limitDate,
          startedAt: 1,
          deletedAt: null,
        },
      ],
      sets: [],
      runs: [],
      ascents: [
        {
          sessionLogId: "log-red-climb",
          grade: "V2",
          style: "send",
          attempts: 1,
          deletedAt: null,
        },
      ],
      items: plan.items,
    });
    expect(grouped.climb[0]?.held).toBe(true);
  });
});
