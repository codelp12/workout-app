import {
  defaultTemplates,
  loadFreeExerciseDb,
} from "@workout-app/exercise-data";
import {
  DEFAULT_AVAILABILITY,
  DEFAULT_EQUIPMENT,
  addDays,
  isTemplateModality,
  libraryExerciseId,
  type Onboarding,
  type Template,
  type Weight,
  type WeekType,
} from "@workout-app/shared";
import fc from "fast-check";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  climbStub,
  e1rmSeries,
  ENGINE_CONFIG,
  groupLogs,
  implementOf,
  isLoadable,
  LIFT_ENGINE_VERSION,
  loadFor,
  PLAN_VERSION,
  planWeek,
  roundDownToLoadable,
  runStub,
  toWeightUnit,
  type PlanExercise,
  type WeekPlan,
  type WeekPlanInput,
} from "@workout-app/engine";

// The lift engine's simulation harness and golden snapshots (SPEC §5.6). It
// runs the real templates and exercise library through `planWeek` week after
// week, the way the server does: plan the week, log each lift session, then
// replan the week's later lift sessions.

const START = "2026-01-05";
const config = ENGINE_CONFIG;
const equipment = DEFAULT_EQUIPMENT;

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
const templateIds = [
  ...new Set(
    templates.flatMap((t) => t.slots.flatMap((s) => s.exerciseId ?? [])),
  ),
];
const mainLifts = templateIds.filter((id) => {
  const e = byId.get(id)!;
  return e.progressionModel === "e1rm_rir" && implementOf(e) === "dumbbell";
});

/** A small deterministic PRNG (mulberry32), so every run is the same. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable 0–1 number per exercise, for its starting strength. */
function spread(id: string) {
  let h = 0;
  for (const c of id) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  return (h % 1000) / 1000;
}

export type Athlete = {
  seed: number;
  /** Weekly strength gain while training, as a fraction. */
  growth: number;
  /** Strength stops rising after this many weeks. */
  growthWeeks: number;
  /** Strength lost per missed week, as a fraction. */
  detraining: number;
  /** Reps of noise either side of what the athlete can do. */
  noise: number;
  /** Reps lost per loading week of a block, reset by the deload. */
  fatigue: number;
  /** Onboarding loads as a multiple of the athlete's real ones. */
  onboardingBias: number;
  /** 0-based weeks with no lifting at all. */
  missedWeeks: readonly number[];
};

type Performer = (ctx: {
  week: number;
  blockIndex: number;
  exerciseId: string;
  targets: Record<string, unknown>;
  setIndex: number;
}) => { load: Weight | null; band: string | null; reps: number; rir: number };

/** One planned lift item as it stood when its session was trained. */
export type SimItem = {
  week: number;
  date: string;
  session: string;
  weekType: WeekType;
  blockIndex: number;
  exerciseId: string;
  targets: Record<string, unknown>;
  rules: string[];
  logged: { load: Weight | null; band: string | null; reps: number }[];
};

export type SimRun = {
  weeks: WeekPlan[];
  items: SimItem[];
  input: WeekPlanInput;
};

const asTarget = (targets: Record<string, unknown>) =>
  targets as {
    load: Weight | null;
    band: string | null;
    sets: number;
    repMin: number;
    repMax: number;
    targetRir: number | null;
    rampSets?: number;
    backOff?: unknown;
  };

/**
 * Plans `weeks` weeks from `START`, logging every lift session with
 * `perform` except in `skip` weeks. After each logged session the week's
 * later, unstarted lift sessions are replanned, as the server does on push.
 */
function simulate(
  weeks: number,
  onboarding: Onboarding | null,
  perform: Performer,
  skip: readonly number[] = [],
): SimRun {
  const blocks: WeekPlanInput["blocks"][number][] = [];
  const sessions: Parameters<typeof groupLogs>[0]["sessions"][number][] = [];
  const sets: Parameters<typeof groupLogs>[0]["sets"][number][] = [];
  const planned = new Map<string, WeekPlan["items"][number]>();
  const result: SimRun = { weeks: [], items: [], input: undefined! };
  const inputFor = (weekStart: string, now: number): WeekPlanInput => ({
    weekStart,
    now,
    blocks: [...blocks],
    settings: {
      weightUnit: "lb",
      distanceUnit: "mi",
      equipment,
      availability: DEFAULT_AVAILABILITY,
      onboarding,
    },
    templates,
    exercises,
    logs: groupLogs({
      sessions,
      sets,
      runs: [],
      ascents: [],
      items: [...planned.values()],
    }),
  });

  for (let week = 0; week < weeks; week++) {
    const weekStart = addDays(START, 7 * week);
    let plan = planWeek(inputFor(weekStart, week));
    if (plan.block) {
      const row = { ...plan.block, userId: 1, serverSeq: 1 };
      const at = blocks.findIndex((b) => b.id === row.id);
      if (at < 0) blocks.push(row);
      else blocks[at] = row;
    }
    for (const item of plan.items) planned.set(item.id, item);
    let rules = new Map(plan.decisions.map((d) => [d.plannedItemId, d.rules]));
    const lifts = plan.sessions
      .filter((s) => s.modality === "lift")
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const [n, session] of lifts.entries()) {
      const items = [...planned.values()].filter(
        (i) => i.plannedSessionId === session.id && i.exerciseId !== null,
      );
      const trained = !skip.includes(week);
      for (const item of items) {
        const logged: SimItem["logged"] = [];
        const target = asTarget(item.targets);
        if (trained) {
          for (let setIndex = 0; setIndex < target.sets; setIndex++) {
            const set = perform({
              week,
              blockIndex: plan.week.index,
              exerciseId: item.exerciseId!,
              targets: item.targets,
              setIndex,
            });
            logged.push(set);
            sets.push({
              sessionLogId: session.id,
              exerciseId: item.exerciseId!,
              index: setIndex,
              loadValue: set.load?.value ?? null,
              loadUnit: set.load?.unit ?? null,
              band: set.band,
              reps: set.reps,
              rir: set.rir,
              isWarmup: false,
              deletedAt: null,
            });
          }
        }
        result.items.push({
          week,
          date: session.date,
          session: session.workoutType,
          weekType: plan.week.type,
          blockIndex: plan.week.index,
          exerciseId: item.exerciseId!,
          targets: item.targets,
          rules: rules.get(item.id) ?? [],
          logged,
        });
      }
      if (!trained) continue;
      sessions.push({
        id: session.id,
        modality: "lift",
        localDate: session.date,
        startedAt: week * 100 + n,
        plannedSessionId: session.id,
        deletedAt: null,
      });
      const replan = planWeek(inputFor(weekStart, week));
      if (
        replan.week.blockId !== plan.week.blockId ||
        replan.week.index !== plan.week.index ||
        replan.week.type !== plan.week.type
      ) {
        continue;
      }
      const later = new Set(
        lifts.filter((s) => s.date > session.date).map((s) => s.id),
      );
      for (const item of replan.items) {
        if (later.has(item.plannedSessionId)) planned.set(item.id, item);
      }
      rules = new Map([
        ...rules,
        ...replan.decisions
          .filter((d) =>
            later.has(planned.get(d.plannedItemId)?.plannedSessionId ?? ""),
          )
          .map((d) => [d.plannedItemId, d.rules] as const),
      ]);
      plan = { ...plan, items: replan.items, decisions: replan.decisions };
    }
    result.weeks.push(plan);
  }
  result.input = inputFor(addDays(START, 7 * weeks), weeks);
  return result;
}

/**
 * A synthetic athlete: each exercise has a true 1RM (or a rep capacity for
 * bodyweight and band work) that grows, fades with missed weeks, sags with
 * fatigue across a block, and comes out noisy set to set.
 */
function athleteRun(athlete: Athlete, weeks: number): SimRun {
  const random = rng(athlete.seed);
  const strength = new Map<string, number>();
  const capacity = new Map<string, number>();
  let lastWeek = -1;
  let factor = 1;
  const strengthOf = (id: string) =>
    strength.get(id) ??
    (byId.get(id)!.progressionModel === "e1rm_rir" ? 40 : 15) + 30 * spread(id);
  const capacityOf = (id: string) => capacity.get(id) ?? 12 + 10 * spread(id);
  const onboarding: Onboarding = {
    completedAt: 0,
    lifts: mainLifts.map((exerciseId) => ({
      exerciseId,
      load: {
        value: roundDownToLoadable(
          equipment,
          "dumbbell",
          loadFor(strengthOf(exerciseId) * athlete.onboardingBias, 8, 2),
        )!,
        unit: "lb",
      },
      reps: 8,
      rir: 2,
    })),
    run: null,
    climb: null,
  };
  const perform: Performer = ({
    week,
    blockIndex,
    exerciseId,
    targets,
    setIndex,
  }) => {
    if (week !== lastWeek) {
      const missed = athlete.missedWeeks.filter(
        (w) => w > lastWeek && w < week,
      ).length;
      const trainedWeeks = Math.max(0, week - lastWeek - missed);
      const grow = week <= athlete.growthWeeks ? athlete.growth : 0;
      factor =
        (1 + grow) ** (lastWeek < 0 ? 0 : trainedWeeks) *
        (1 - athlete.detraining) ** missed;
      for (const id of new Set([...strength.keys(), ...capacity.keys()])) {
        if (strength.has(id)) strength.set(id, strength.get(id)! * factor);
        if (capacity.has(id)) capacity.set(id, capacity.get(id)! * factor);
      }
      lastWeek = week;
    }
    const exercise = byId.get(exerciseId)!;
    const target = asTarget(targets);
    const rir = target.targetRir ?? 2;
    const fatigue = athlete.fatigue * blockIndex + 0.5 * setIndex;
    const noise = (random() * 2 - 1) * athlete.noise;
    let load = target.load;
    let band = target.band;
    let cap: number;
    const weighted =
      implementOf(exercise) !== null ||
      exercise.equipment.includes("kettlebell");
    if (weighted) {
      const t = strengthOf(exerciseId);
      strength.set(exerciseId, t);
      if (load === null) {
        const want = loadFor(t, target.repMin, rir);
        load = {
          value:
            implementOf(exercise) === "dumbbell"
              ? roundDownToLoadable(equipment, "dumbbell", want)!
              : Math.max(10, 5 * Math.floor(want / 5)),
          unit: "lb",
        };
      }
      cap = 30 * (t / toWeightUnit(load, "lb") - 1);
    } else {
      const c = capacityOf(exerciseId);
      capacity.set(exerciseId, c);
      if (exercise.equipment.includes("band")) {
        band ??= equipment.bands[0]!;
        cap = c - 3 * equipment.bands.indexOf(band);
      } else {
        cap = c;
      }
    }
    cap = cap - fatigue + noise;
    const feasible = Math.floor(cap - rir);
    const reps =
      feasible >= target.repMin
        ? Math.min(target.repMax, feasible)
        : Math.max(1, Math.min(target.repMin, Math.floor(cap)));
    return {
      load: weighted ? load : null,
      band: weighted ? null : band,
      reps,
      rir: Math.max(
        0,
        Math.min(ENGINE_CONFIG.lift.maxRir, Math.round(cap - reps)),
      ),
    };
  };
  return simulate(weeks, onboarding, perform, athlete.missedWeeks);
}

const WEEKS = 26;
const steady: Athlete = {
  seed: 1,
  growth: 0.01,
  growthWeeks: WEEKS,
  detraining: 0.02,
  noise: 1,
  fatigue: 0.3,
  onboardingBias: 1,
  missedWeeks: [],
};
const plateaued: Athlete = {
  ...steady,
  seed: 2,
  growth: 0,
  onboardingBias: 1.1,
  noise: 1.5,
  fatigue: 0.6,
};
const missing: Athlete = { ...steady, seed: 3, missedWeeks: [9, 10, 17] };

const runs = {
  steady: athleteRun(steady, WEEKS),
  plateaued: athleteRun(plateaued, WEEKS),
  missing: athleteRun(missing, WEEKS),
};

const loadOf = (item: SimItem) => asTarget(item.targets).load;
const byExercise = (run: SimRun) => {
  const map = new Map<string, SimItem[]>();
  for (const item of run.items) {
    map.set(item.exerciseId, [...(map.get(item.exerciseId) ?? []), item]);
  }
  return map;
};

function expectLoadable(run: SimRun) {
  for (const item of run.items) {
    const load = loadOf(item);
    if (load === null) continue;
    expect(load.unit).toBe("lb");
    const implement = implementOf(byId.get(item.exerciseId)!);
    if (implement !== null) {
      expect(
        isLoadable(equipment, implement, load.value),
        `${item.exerciseId} ${load.value} on ${item.date}`,
      ).toBe(true);
    }
  }
}

/** Some set at the target load fell short of the range by more than calibration's slack. */
const missed = (item: SimItem) => {
  const target = asTarget(item.targets);
  return item.logged.some(
    (set) =>
      (target.load === null ||
        (set.load !== null && set.load.value >= target.load.value)) &&
      set.band === target.band &&
      set.reps < target.repMin - config.lift.calibration.missToleranceReps,
  );
};

function expectMissesNeverRise(run: SimRun) {
  for (const items of byExercise(run).values()) {
    for (let i = 0; i + 1 < items.length; i++) {
      const now = items[i]!;
      const next = items[i + 1]!;
      const load = loadOf(now);
      const nextLoad = loadOf(next);
      if (!missed(now) || load === null || nextLoad === null) continue;
      expect(
        nextLoad.value,
        `${now.exerciseId} after a miss on ${now.date}`,
      ).toBeLessThanOrEqual(load.value);
    }
  }
}

/** Ramp sets never push a primary muscle past the weekly hard-set cap. */
function expectHardSetCap(run: SimRun) {
  const cap = config.lift.block.hardSetCap;
  for (let week = 0; week < run.weeks.length; week++) {
    const items = run.items.filter((i) => i.week === week);
    const totals = new Map<string, number>();
    for (const item of items) {
      for (const m of byId.get(item.exerciseId)!.primaryMuscles) {
        totals.set(m, (totals.get(m) ?? 0) + asTarget(item.targets).sets);
      }
    }
    for (const item of items) {
      if ((asTarget(item.targets).rampSets ?? 0) === 0) continue;
      for (const m of byId.get(item.exerciseId)!.primaryMuscles) {
        expect(totals.get(m)!).toBeLessThanOrEqual(cap);
      }
    }
  }
}

/** e1RM never rises faster than its cap between exposures. */
function expectE1rmCap(run: SimRun) {
  const points = e1rmSeries(
    run.input.settings.onboarding,
    START,
    run.input.logs.lift,
    config.lift,
  );
  const last = new Map<string, number>();
  for (const p of points) {
    const before = last.get(p.exerciseId);
    if (before !== undefined) {
      expect(p.e1rm.value).toBeLessThanOrEqual(
        before * (1 + config.lift.maxRise) + 1e-6,
      );
    }
    last.set(p.exerciseId, p.e1rm.value);
  }
}

/**
 * The longest run of load changes that flip direction each time, comparing
 * each exercise's first exposure in the same week of consecutive blocks, so
 * the block's planned RIR steps don't count as oscillation.
 */
function longestFlipRun(run: SimRun) {
  let longest = 0;
  for (const items of byExercise(run).values()) {
    const series = new Map<number, number[]>();
    const seen = new Set<number>();
    for (const item of items) {
      const load = loadOf(item);
      if (seen.has(item.week)) continue;
      seen.add(item.week);
      if (item.weekType !== "loading" || load === null) continue;
      if (item.rules.some((r) => r.startsWith("layoff"))) continue;
      series.set(item.blockIndex, [
        ...(series.get(item.blockIndex) ?? []),
        load.value,
      ]);
    }
    for (const loads of series.values()) {
      const dirs = loads
        .slice(1)
        .map((v, i) => Math.sign(v - loads[i]!))
        .filter((d) => d !== 0);
      let flips = 0;
      for (let i = 1; i < dirs.length; i++) {
        flips = dirs[i] !== dirs[i - 1] ? flips + 1 : 0;
        longest = Math.max(longest, flips);
      }
    }
  }
  return longest;
}

function expectDeloadsOnSchedule(run: SimRun) {
  const types = run.weeks.map((w) => w.week);
  for (let i = 0; i < types.length; i++) {
    const week = types[i]!;
    if (week.type === "deload") {
      expect(types[i + 1]?.index ?? 0).toBe(0);
    } else {
      expect(week.index).toBeLessThan(config.calendar.blockWeeks - 1);
    }
    if (week.index === 0 && i > 0) expect(types[i - 1]!.type).toBe("deload");
  }
}

const rulesOf = (run: SimRun) => new Set(run.items.flatMap((i) => i.rules));

describe("lift simulation (SPEC §5.6)", () => {
  it.each(Object.entries(runs))(
    "%s: loads are loadable, misses never rise and caps hold",
    (_, run) => {
      expectLoadable(run);
      expectMissesNeverRise(run);
      expectHardSetCap(run);
      expectE1rmCap(run);
    },
  );

  it.each([
    ["steady", 2],
    ["missing", 2],
    // A flat athlete's accessory loads cycle around their best: step up,
    // miss, cut. Each top resets the stall count, so the plateau handler
    // doesn't step in.
    ["plateaued", 5],
  ] as const)("%s: loads don't oscillate", (name, flips) => {
    expect(longestFlipRun(runs[name])).toBeLessThanOrEqual(flips);
  });

  it.each(Object.entries(runs))("%s: deloads land on schedule", (_, run) => {
    expectDeloadsOnSchedule(run);
  });

  it("deloads every fourth week for a steady athlete", () => {
    expect(runs.steady.weeks.map((w) => w.week.type)).toEqual(
      Array.from({ length: WEEKS }, (_, i) =>
        i % 4 === 3 ? "deload" : "loading",
      ),
    );
    for (const item of runs.steady.items.filter(
      (i) => i.weekType === "deload",
    )) {
      expect(item.rules).toContain("deload");
    }
  });

  it("progresses a steady athlete's main lifts", () => {
    const series = byExercise(runs.steady);
    for (const id of mainLifts) {
      const loads = series
        .get(id)!
        .flatMap((i) => (i.weekType === "loading" ? [loadOf(i)!.value] : []));
      expect(loads.at(-1)!, byId.get(id)!.name).toBeGreaterThan(loads[0]!);
    }
  });

  it("fires the stall handlers for an athlete who stops improving", () => {
    const rules = rulesOf(runs.plateaued);
    expect(rules).toContain("hold_after_miss");
    expect(rules.has("stall") || rules.has("cut_after_stall")).toBe(true);
    expect(
      [...rules].some((r) => r.startsWith("plateau_")) ||
        rules.has("block_stall"),
    ).toBe(true);
  });

  it("cuts loads after missed weeks", () => {
    const rules = (week: number) =>
      new Set(
        runs.missing.items
          .filter((i) => i.week === week)
          .flatMap((i) => i.rules),
      );
    expect(rules(11)).toContain("layoff_long");
    expect(rules(18)).toContain("layoff_short");
  });

  it("is deterministic and never mutates its input", () => {
    const input = runs.steady.input;
    const copy = structuredClone(input);
    expect(planWeek(input)).toEqual(planWeek(copy));
    expect(input).toEqual(copy);
  });

  it("keeps every invariant for random athletes", () => {
    fc.assert(
      fc.property(
        fc.record({
          seed: fc.integer(),
          growth: fc.double({ min: -0.01, max: 0.03, noNaN: true }),
          growthWeeks: fc.integer({ min: 0, max: 24 }),
          detraining: fc.double({ min: 0, max: 0.05, noNaN: true }),
          noise: fc.double({ min: 0, max: 3, noNaN: true }),
          fatigue: fc.double({ min: 0, max: 1.5, noNaN: true }),
          onboardingBias: fc.double({ min: 0.8, max: 1.25, noNaN: true }),
          missedWeeks: fc.uniqueArray(fc.integer({ min: 1, max: 23 }), {
            maxLength: 4,
          }),
        }),
        (athlete) => {
          const run = athleteRun(athlete, 24);
          expectLoadable(run);
          expectMissesNeverRise(run);
          expectHardSetCap(run);
          expectE1rmCap(run);
          expectDeloadsOnSchedule(run);
        },
      ),
      { numRuns: 8, seed: 151 },
    );
  }, 120_000);
});

// Golden snapshots (SPEC §5.6): fixed inputs, fixed outputs, one file per
// engine version. A change to plan output must bump a version, which moves
// the snapshot to a new file; CI never writes snapshots, so an unversioned
// change fails.
const VERSION = [
  PLAN_VERSION,
  LIFT_ENGINE_VERSION,
  `run-${runStub.version}`,
  `climb-${climbStub.version}`,
].join("_");
const GOLDEN_DIR = new URL("./__golden__/", import.meta.url);

/** Logs every target as prescribed, then misses and skips on a fixed script. */
const scripted: Performer = ({ week, exerciseId, targets }) => {
  const target = asTarget(targets);
  const exercise = byId.get(exerciseId)!;
  const weighted =
    implementOf(exercise) !== null || exercise.equipment.includes("kettlebell");
  const load = weighted ? (target.load ?? { value: 25, unit: "lb" }) : null;
  const band = exercise.equipment.includes("band")
    ? (target.band ?? equipment.bands[0]!)
    : null;
  const miss =
    week >= 5 && week <= 6 && exercise.progressionModel === "e1rm_rir";
  return {
    load,
    band,
    reps: miss ? target.repMin - 2 : target.repMax,
    rir: target.targetRir ?? 2,
  };
};

function golden(): string {
  const run = simulate(
    10,
    {
      completedAt: 0,
      lifts: mainLifts.map((exerciseId) => ({
        exerciseId,
        load: { value: 40, unit: "lb" },
        reps: 8,
        rir: 2,
      })),
      run: null,
      climb: null,
    },
    scripted,
    [8],
  );
  const fmt = (v: Weight | string | number | null | undefined) =>
    v === null || v === undefined
      ? "-"
      : typeof v === "object"
        ? `${v.value}${v.unit}`
        : String(v);
  const lines: string[] = [];
  for (const [week, plan] of run.weeks.entries()) {
    lines.push(
      `# week ${week} ${plan.week.startDate} block ${plan.week.blockId.slice(0, 8)} #${plan.week.index} ${plan.week.type}`,
    );
    for (const s of plan.sessions) {
      lines.push(
        `## ${s.date} ${s.slot} ${s.modality} ${s.workoutType} ${s.intent}`,
      );
      const items = run.items.filter(
        (i) =>
          i.week === week && i.date === s.date && i.session === s.workoutType,
      );
      if (s.modality === "lift") {
        for (const i of items) {
          const t = asTarget(i.targets);
          lines.push(
            `- ${byId.get(i.exerciseId)!.name}: ${fmt(t.load)} ${fmt(t.band)} ${t.sets}×${t.repMin}–${t.repMax} @${fmt(t.targetRir)} [${i.rules.join(", ")}]`,
          );
        }
      } else {
        for (const item of plan.items.filter(
          (i) => i.plannedSessionId === s.id,
        )) {
          lines.push(
            `- ${JSON.stringify(item.targets)} ${item.reasons.join(" ")}`,
          );
        }
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

describe("golden plans (SPEC §5.6)", () => {
  it("match the snapshot for this engine version", async () => {
    await expect(golden()).toMatchFileSnapshot(
      new URL(`${VERSION}.txt`, GOLDEN_DIR).pathname,
    );
  });

  it("keep only the current version's snapshot", () => {
    expect(readdirSync(GOLDEN_DIR)).toEqual([`${VERSION}.txt`]);
  });
});
