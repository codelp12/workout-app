import {
  defaultTemplates,
  loadFreeExerciseDb,
} from "@workout-app/exercise-data";
import {
  DEFAULT_AVAILABILITY,
  DEFAULT_EQUIPMENT,
  addDays,
  isTemplateModality,
  isoWeekday,
  libraryExerciseId,
  type Onboarding,
  type Template,
  type Weight,
} from "@workout-app/shared";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  acceptedDailyReadiness,
  CLIMB_ENGINE_VERSION,
  groupLogs,
  implementOf,
  LIFT_ENGINE_VERSION,
  PLAN_VERSION,
  planWeek,
  replanWeek,
  RUN_VERSION,
  toWeightUnit,
  type PlanExercise,
  type ReplanWeekResult,
  type SchedulerSession,
  type WeekPlan,
  type WeekPlanInput,
} from "@workout-app/engine";

// The unified planner over 12 weeks (SPEC §5.4–§5.6, §9): lifting, running
// and climbing through `planWeek` with scripted check-ins, pain flags, missed
// sessions and a bad week that pulls the deload forward.

const START = "2026-01-05";
const WEEKS = 12;

const exercises: PlanExercise[] = loadFreeExerciseDb()
  .filter((e) => isTemplateModality(e.modality))
  .map((e) => ({
    ...e,
    id: libraryExerciseId("free-exercise-db", e.sourceId!),
  }));
const byId = new Map(exercises.map((e) => [e.id, e]));
const templates: Template[] = defaultTemplates().map((t) => ({
  ...t,
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
}));

const onboarding: Onboarding = {
  completedAt: 0,
  lifts: [
    ...new Set(
      templates.flatMap((t) => t.slots.flatMap((s) => s.exerciseId ?? [])),
    ),
  ]
    .filter((id) => {
      const e = byId.get(id)!;
      return e.progressionModel === "e1rm_rir" && implementOf(e) === "dumbbell";
    })
    .map((exerciseId) => ({
      exerciseId,
      load: { value: 40, unit: "lb" },
      reps: 8,
      rir: 2,
    })),
  run: {
    distanceValue: 3.11,
    distanceUnit: "mi",
    durationSec: 24 * 60,
    rpe: 9,
    weeklyDistance: 15,
    date: addDays(START, -14),
  },
  climb: { discipline: "boulder", limitGrade: "V4", volumeGrade: "V3" },
};

/** The stored target fields this simulation reads, across item kinds. */
type Targets = {
  load?: Weight | null;
  band?: string | null;
  sets?: number;
  repMin?: number;
  repMax?: number;
  targetRir?: number | null;
  workoutType?: string;
  distance?: { value: number; unit: string } | null;
  minutes?: number | null;
  targetRpe?: { min: number };
  layout?: { grade: string; problems: number }[] | null;
  grades?: { min: string; max: string } | null;
  rounds?: number | null;
};

type Checkin = Parameters<typeof acceptedDailyReadiness>[0][number];

/** An ordinary day; a flat baseline keeps these green. */
const checkin = (date: string, change: Partial<Checkin> = {}): Checkin => ({
  date,
  sleep: 4,
  energy: 4,
  soreness: { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 },
  motivation: null,
  painFlags: [],
  suggestionAction: "accepted",
  deletedAt: null,
  ...change,
});

/** Sessions skipped per week; two in a week repeat the next week's loads. */
const MISSED: Record<number, readonly string[]> = {
  1: ["legs_a", "easy"],
  4: ["pull_a"],
};
/** The owner also drags the long run to Friday that week. */
const MOVED_WEEK = 4;
/** Four bad days at the end of this week trigger the next week's deload. */
const BAD_WEEK = 5;
const PAIN_WEEK = 8;

type SimWeek = {
  plan: WeekPlan;
  /** The same week planned before this week's scripted check-ins. */
  before: WeekPlan;
  flagged: Record<string, string>;
  missed: readonly string[];
  replan: ReplanWeekResult | null;
};

const keyOf = (plan: WeekPlan, id: string) => {
  const session = plan.sessions.find((s) => s.id === id)!;
  return plan.schedule.best.placements.find(
    (p) =>
      addDays(plan.week.startDate, p.weekday - 1) === session.date &&
      p.slot === session.slot,
  )!.key;
};

const sessionFor = (plan: WeekPlan, key: string) =>
  plan.sessions.find((s) => keyOf(plan, s.id) === key)!;

const itemsFor = (plan: WeekPlan, key: string) =>
  plan.items.filter((i) => i.plannedSessionId === sessionFor(plan, key).id);

/** The planned week as the scheduler sees it, as the Week screen builds it. */
function schedulerSessions(plan: WeekPlan): SchedulerSession[] {
  return plan.sessions.map((s): SchedulerSession => {
    const base = { key: keyOf(plan, s.id), intent: s.intent };
    if (s.modality === "lift") {
      return {
        ...base,
        modality: "lift",
        liftKind: s.workoutType.split("_")[0] as "push" | "pull" | "legs",
        intensityClass: templates.find((t) => t.id === s.templateId)!
          .intensityClass,
      };
    }
    if (s.modality === "run") {
      const runKind =
        base.key === "long" ? "long" : base.key === "easy" ? "easy" : "quality";
      return {
        ...base,
        modality: "run",
        runKind,
        intensityClass: runKind === "easy" ? "light" : "heavy",
      };
    }
    return {
      ...base,
      modality: "climb",
      climbKind: base.key === "limit" ? "limit" : "volume",
      intensityClass: base.key === "limit" ? "heavy" : "moderate",
      requiresGym: true,
    };
  });
}

function simulate(): SimWeek[] {
  const blocks: WeekPlanInput["blocks"][number][] = [];
  const weeks: NonNullable<WeekPlanInput["weeks"]>[number][] = [];
  const sessions: Parameters<typeof groupLogs>[0]["sessions"][number][] = [];
  const sets: Parameters<typeof groupLogs>[0]["sets"][number][] = [];
  const runs: Parameters<typeof groupLogs>[0]["runs"][number][] = [];
  const ascents: Parameters<typeof groupLogs>[0]["ascents"][number][] = [];
  const items: WeekPlan["items"] = [];
  const checkins: Checkin[] = [];
  const result: SimWeek[] = [];
  let previousMissed = 0;

  for (let n = 0; n < WEEKS; n++) {
    const weekStart = addDays(START, 7 * n);
    const bad =
      n === BAD_WEEK ? [3, 4, 5, 6].map((d) => addDays(weekStart, d)) : [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(weekStart, d);
      checkins.push(checkin(date));
    }
    const planNow = (): WeekPlan =>
      planWeek({
        weekStart,
        now: n,
        blocks: [...blocks],
        weeks: [...weeks],
        onboardingDate: addDays(START, -1),
        settings: {
          weightUnit: "lb",
          distanceUnit: "mi",
          equipment: DEFAULT_EQUIPMENT,
          availability: DEFAULT_AVAILABILITY,
          onboarding,
        },
        templates,
        exercises,
        logs: groupLogs({ sessions, sets, runs, ascents, items }),
        checkins,
        dailyReadiness: acceptedDailyReadiness(checkins, weekStart),
        previousWeekMissed: previousMissed,
      });
    const before = planNow();

    // Check-ins that react to what's on the calendar, then a replan.
    const flagged: Record<string, string> = {};
    const flag = (key: string, change: Partial<Checkin>) => {
      const date = sessionFor(before, key).date;
      flagged[key] = date;
      checkins[checkins.findIndex((c) => c.date === date)] = checkin(
        date,
        change,
      );
    };
    if (n === PAIN_WEEK) {
      flag("quality", { painFlags: [{ region: "knee", severity: 6 }] });
      flag("limit", { sleep: 2, energy: 2 });
      flag("pull_b", { painFlags: [{ region: "elbow", severity: 2 }] });
    }
    for (const date of bad) {
      checkins[checkins.findIndex((c) => c.date === date)] = checkin(date, {
        sleep: 1,
        energy: 1,
        soreness: { legs: 2, upperPush: 2, upperPull: 1, forearmsFingers: 0 },
      });
    }
    const plan = planNow();

    const missed = MISSED[n] ?? [];
    let replan: ReplanWeekResult | null = null;
    if (missed.length > 0) {
      const placements = plan.schedule.best.placements;
      const lastMissed = Math.max(
        ...placements
          .filter((p) => missed.includes(p.key))
          .map((p) => p.weekday),
      );
      replan = replanWeek({
        sessions: schedulerSessions(plan),
        current: placements,
        availability: DEFAULT_AVAILABILITY,
        completedKeys: placements
          .filter((p) => p.weekday <= lastMissed && !missed.includes(p.key))
          .map((p) => p.key),
        missedKeys: [...missed],
        moved: n === MOVED_WEEK ? [{ key: "long", weekday: 5 }] : [],
        fromWeekday: lastMissed + 1,
      });
    }

    // Log every session not missed, as prescribed.
    for (const session of plan.sessions) {
      if (missed.includes(keyOf(plan, session.id))) continue;
      sessions.push({
        id: session.id,
        modality: session.modality,
        localDate: session.date,
        startedAt: n * 100 + isoWeekday(session.date),
        plannedSessionId: session.id,
        rpe: 7,
        deletedAt: null,
      });
      for (const item of plan.items.filter(
        (i) => i.plannedSessionId === session.id,
      )) {
        const t = item.targets as Targets;
        if (item.kind === "exercise" && item.exerciseId !== null) {
          const e = byId.get(item.exerciseId)!;
          const weighted =
            implementOf(e) !== null || e.equipment.includes("kettlebell");
          const load: Weight | null = weighted
            ? (t.load ?? { value: 25, unit: "lb" })
            : null;
          for (let index = 0; index < t.sets!; index++) {
            sets.push({
              sessionLogId: session.id,
              exerciseId: item.exerciseId,
              index,
              loadValue: load?.value ?? null,
              loadUnit: load?.unit ?? null,
              band: e.equipment.includes("band")
                ? (t.band ?? DEFAULT_EQUIPMENT.bands[0]!)
                : null,
              reps: t.repMax!,
              rir: t.targetRir ?? 2,
              isWarmup: false,
              deletedAt: null,
            });
          }
        } else if (item.kind === "run_segment") {
          const miles = t.distance?.value ?? 3;
          runs.push({
            sessionLogId: session.id,
            workoutType: t.workoutType!,
            distanceValue: miles,
            distanceUnit: "mi",
            durationSec: (t.minutes ?? miles * 9) * 60,
            completed: true,
            rpe: t.targetRpe?.min ?? 4,
            deletedAt: null,
          });
        } else if (item.kind === "climb_block") {
          const layout = t.layout ?? [
            { grade: t.grades?.min ?? "V2", problems: 3 },
          ];
          for (const { grade, problems } of layout) {
            for (let i = 0; i < problems * (t.rounds ?? 1); i++) {
              ascents.push({
                sessionLogId: session.id,
                grade,
                style: "send",
                attempts: 1,
                deletedAt: null,
              });
            }
          }
        }
      }
    }
    items.push(...plan.items);
    if (plan.block) {
      const row = { ...plan.block, userId: 1, serverSeq: 1 };
      const at = blocks.findIndex((b) => b.id === row.id);
      if (at < 0) blocks.push(row);
      else blocks[at] = row;
    }
    weeks.push({ ...plan.week });
    previousMissed = missed.length;
    result.push({ plan, before, flagged, missed, replan });
  }
  return result;
}

const sim = simulate();

const REPEAT = "Repeating last week's loads";
const REACTIVE = "Reactive deload pulled forward";

const mentions = (plan: WeekPlan, key: string, text: string) =>
  itemsFor(plan, key).some((i) => i.reasons.some((r) => r.includes(text)));

const liftLoads = (plan: WeekPlan) =>
  new Map(
    plan.items
      .filter((i) => i.kind === "exercise" && i.exerciseId !== null)
      .flatMap((i) => {
        const load = i.targets.load as Weight | null;
        return load ? [[i.exerciseId!, toWeightUnit(load, "lb")] as const] : [];
      }),
  );

describe("unified planner simulation (SPEC §5.4–§5.6)", () => {
  it("keeps the hard constraints and explains every session, every week", () => {
    for (const { plan } of sim) {
      expect(plan.sessions).toHaveLength(11);
      expect(plan.schedule.best.placements).toHaveLength(11);
      for (const p of plan.schedule.best.placements) {
        expect(p.explanation).not.toBe("");
      }
      const slots = plan.sessions.map((s) => `${s.date} ${s.slot}`);
      expect(new Set(slots).size).toBe(slots.length);
      const perModality = plan.sessions.map((s) => `${s.date} ${s.modality}`);
      expect(new Set(perModality).size).toBe(perModality.length);
      const days = Array.from({ length: 7 }, (_, d) =>
        plan.sessions.filter((s) => s.date === addDays(plan.week.startDate, d)),
      );
      expect(Math.max(...days.map((d) => d.length))).toBeLessThanOrEqual(2);
      expect(
        days.some(
          (d) =>
            d.length === 0 ||
            (d.length === 1 &&
              ["easy", "legs_b"].includes(keyOf(plan, d[0]!.id))),
        ),
      ).toBe(true);
    }
  });

  it("drops missed sessions with a reason and adds no make-up volume", () => {
    for (const { missed, replan, plan } of sim) {
      if (!replan) continue;
      expect(replan.dropped.map((d) => d.key).sort()).toEqual(
        [...missed].sort(),
      );
      for (const d of replan.dropped) {
        expect(d.missed).toBe(true);
        expect(d.reason).toMatch(/make-up volume/);
      }
      expect(replan.placements).toHaveLength(
        plan.sessions.length - missed.length,
      );
      for (const m of replan.moved) expect(m.reason).not.toBe("");
      expect(replan.evaluation.violations).toEqual([]);
    }
    const moves = sim[MOVED_WEEK]!.replan!.moved;
    expect(moves).toContainEqual(
      expect.objectContaining({ key: "long", toWeekday: 5, byOwner: true }),
    );
  });

  it("repeats loads only after a week with two or more missed sessions", () => {
    const repeated = sim.flatMap(({ plan }, n) =>
      plan.items.some((i) => i.reasons.some((r) => r.includes(REPEAT)))
        ? [n]
        : [],
    );
    expect(repeated).toEqual([2]);
    const { plan } = sim[2]!;
    for (const key of ["push_a", "quality", "limit"]) {
      expect(mentions(plan, key, REPEAT), key).toBe(true);
    }
    // No heavier than last week, where the same exercise was planned.
    const last = liftLoads(sim[1]!.plan);
    let compared = 0;
    for (const [id, load] of liftLoads(plan)) {
      if (!last.has(id)) continue;
      compared++;
      expect(load, byId.get(id)!.name).toBeLessThanOrEqual(last.get(id)!);
    }
    expect(compared).toBeGreaterThan(5);
  });

  it("wires severe pain and yellow readiness into that day's sessions", () => {
    const { plan, before, flagged } = sim[PAIN_WEEK]!;
    expect(sessionFor(before, "quality").workoutType).not.toBe("cross_train");
    expect(sessionFor(plan, "quality").date).toBe(flagged.quality);
    expect(sessionFor(plan, "quality").workoutType).toBe("cross_train");
    expect(sessionFor(plan, "quality").intent).toBe("recovery");
    expect(sessionFor(before, "limit").workoutType).toBe("limit");
    expect(sessionFor(plan, "limit").workoutType).toBe("volume");
    // The knee flag is that day's only: the other runs are still runs.
    expect(sessionFor(plan, "long").workoutType).toBe("long");
  });

  it("freezes loading on the region a mild pain flag covers", () => {
    const { plan, before } = sim[PAIN_WEEK]!;
    expect(mentions(before, "pull_b", "Pain 2/10 (elbow)")).toBe(false);
    expect(mentions(plan, "pull_b", "Pain 2/10 (elbow)")).toBe(true);
    const unflagged = liftLoads(before);
    for (const item of itemsFor(plan, "pull_b")) {
      const load = item.targets.load as Weight | null;
      if (!load) continue;
      expect(toWeightUnit(load, "lb")).toBeLessThanOrEqual(
        unflagged.get(item.exerciseId!)!,
      );
    }
  });

  it("pulls the deload forward for all three modalities together", () => {
    expect(sim.map(({ plan }) => plan.week.type)).toEqual(
      // Blocks of 4, the second cut to 3 by the bad week.
      [..."LLLDLLDLLLDL"].map((c) => (c === "D" ? "deload" : "loading")),
    );
    const { plan } = sim[BAD_WEEK + 1]!;
    expect(plan.week.index).toBe(2);
    expect(plan.block?.weekCount).toBe(3);
    for (const key of ["push_a", "easy", "quality", "long", "limit"]) {
      expect(mentions(plan, key, REACTIVE), key).toBe(true);
    }
    expect(mentions(plan, "volume", REACTIVE)).toBe(true);
    const next = sim[BAD_WEEK + 2]!.plan;
    expect(next.week.index).toBe(0);
    expect(next.week.blockId).not.toBe(plan.week.blockId);
  });

  it("is deterministic", () => {
    expect(simulate()).toEqual(sim);
  });
});

// Golden snapshot (SPEC §5.6): the unified calendar, its explanations and
// replans, one file per engine version. CI never writes snapshots, so an
// unversioned change to planner output fails.
const VERSION = [
  PLAN_VERSION,
  LIFT_ENGINE_VERSION,
  RUN_VERSION,
  CLIMB_ENGINE_VERSION,
].join("_");
const GOLDEN_DIR = new URL("./__planner_golden__/", import.meta.url);

function summary(kind: string, stored: Record<string, unknown>) {
  const targets = stored as Targets;
  if (kind === "exercise") {
    const load = targets.load
      ? `${targets.load.value}${targets.load.unit}`
      : (targets.band ?? "-");
    return `${load} ${targets.sets}×${targets.repMin}–${targets.repMax}`;
  }
  if (kind === "run_segment") {
    return targets.distance
      ? `${targets.distance.value}${targets.distance.unit}`
      : `${targets.minutes ?? "-"} min`;
  }
  return targets.layout
    ? targets.layout.map((l) => `${l.problems}×${l.grade}`).join(" ")
    : `${targets.grades?.min ?? "-"}–${targets.grades?.max ?? "-"}`;
}

function golden(): string {
  const lines: string[] = [];
  for (const [n, { plan, missed, replan }] of sim.entries()) {
    const { week, schedule } = plan;
    lines.push(
      `# week ${n} ${week.startDate} #${week.index} ${week.type}, score ${schedule.best.score}`,
      ...schedule.best.penalties.map((p) => `! ${p}`),
    );
    for (const s of plan.sessions) {
      const key = keyOf(plan, s.id);
      const why = schedule.best.placements.find((p) => p.key === key)!;
      lines.push(
        `## ${s.date} ${s.slot} ${key} ${s.workoutType} ${s.intent} | ${why.explanation}`,
      );
      const items = itemsFor(plan, key);
      lines.push(
        `- ${items.map((i) => summary(i.kind, i.targets)).join(", ")}`,
      );
      const reasons = new Set(
        items
          .flatMap((i) => i.reasons)
          .filter((r) =>
            [REPEAT, REACTIVE, "readiness", "Readiness", "pain", "Pain"].some(
              (text) => r.includes(text),
            ),
          ),
      );
      for (const r of reasons) lines.push(`  ${r}`);
    }
    if (!replan) continue;
    lines.push(`missed: ${missed.join(", ")}`);
    for (const d of replan.dropped) lines.push(`dropped ${d.key}: ${d.reason}`);
    for (const m of replan.moved) lines.push(`moved ${m.key}: ${m.reason}`);
  }
  return `${lines.join("\n")}\n`;
}

describe("golden unified plans (SPEC §5.6)", () => {
  it("match the snapshot for this engine version", async () => {
    await expect(golden()).toMatchFileSnapshot(
      new URL(`${VERSION}.txt`, GOLDEN_DIR).pathname,
    );
  });

  it("keep only the current version's snapshot", () => {
    expect(readdirSync(GOLDEN_DIR)).toEqual([`${VERSION}.txt`]);
  });
});
