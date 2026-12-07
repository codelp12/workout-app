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
  type WeekType,
} from "@workout-app/shared";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ENGINE_CONFIG,
  groupLogs,
  planWeek,
  raceTime,
  RUN_VERSION,
  type PlanExercise,
  type RaceGoal,
  type RunTargets,
  type WeekPlan,
  type WeekPlanInput,
} from "@workout-app/engine";

// The run engine's simulation harness and golden snapshots (SPEC §5.6), like
// the lift one: plan each week with `planWeek`, then log every run the way a
// synthetic runner would, and check the plans keep every cap.

const START = "2026-01-05";
const MILE = 1609.344;
const config = ENGINE_CONFIG.run;
const exercises: PlanExercise[] = loadFreeExerciseDb()
  .filter((e) => isTemplateModality(e.modality))
  .map((e) => ({
    ...e,
    id: libraryExerciseId("free-exercise-db", e.sourceId!),
  }));
const templates: Template[] = defaultTemplates().map((t) => ({
  ...t,
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
}));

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

type Runner = {
  seed: number;
  /** True fitness; it grows with training and fades in missed weeks. */
  vdot: number;
  growth: number;
  /** RPE above target on quality runs. */
  rpeBias: number;
  missed: readonly number[];
  /** Chance of finishing a quality session. */
  finishRate: number;
  setupWeekly: number;
  race?: RaceGoal;
};

type Logged = {
  distance: number;
  durationSec: number;
  rpe: number;
  completed: boolean;
};
type SimRunItem = {
  week: number;
  date: string;
  workoutType: string;
  targets: RunTargets;
  reasons: string[];
  logged: Logged | null;
};
type RunWeek = { week: number; type: WeekType; plan: WeekPlan };
type Sim = { weeks: RunWeek[]; runs: SimRunItem[]; input: WeekPlanInput };

const setup = (runner: Runner): Onboarding => ({
  completedAt: 0,
  lifts: [],
  run: {
    distanceValue: 3.11,
    distanceUnit: "mi",
    durationSec: Math.round(raceTime(runner.vdot, 5000)),
    rpe: 9,
    weeklyDistance: runner.setupWeekly,
    date: addDays(START, -14),
  },
  climb: null,
});

function simulate(runner: Runner, weeks: number): Sim {
  const random = rng(runner.seed);
  const blocks: WeekPlanInput["blocks"][number][] = [];
  const sessions: Parameters<typeof groupLogs>[0]["sessions"][number][] = [];
  const runs: Parameters<typeof groupLogs>[0]["runs"][number][] = [];
  const planned = new Map<string, WeekPlan["items"][number]>();
  const result: Sim = { weeks: [], runs: [], input: undefined! };
  const onboarding = setup(runner);
  const inputFor = (weekStart: string, now: number): WeekPlanInput => ({
    weekStart,
    now,
    blocks: [...blocks],
    settings: {
      weightUnit: "lb",
      distanceUnit: "mi",
      equipment: DEFAULT_EQUIPMENT,
      availability: DEFAULT_AVAILABILITY,
      onboarding,
      goals: { race: runner.race ?? null, targetLifts: [] },
    },
    templates,
    exercises,
    logs: groupLogs({
      sessions,
      sets: [],
      runs,
      ascents: [],
      items: [...planned.values()],
    }),
  });
  let vdot = runner.vdot;
  for (let week = 0; week < weeks; week++) {
    const plan = planWeek(inputFor(addDays(START, 7 * week), week));
    if (plan.block) {
      const row = { ...plan.block, userId: 1, serverSeq: 1 };
      const at = blocks.findIndex((b) => b.id === row.id);
      if (at < 0) blocks.push(row);
      else blocks[at] = row;
    }
    for (const item of plan.items) planned.set(item.id, item);
    const trained = !runner.missed.includes(week);
    const runSessions = plan.sessions
      .filter((s) => s.modality === "run")
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const [n, session] of runSessions.entries()) {
      const item = plan.items.find((i) => i.plannedSessionId === session.id)!;
      const t = item.targets as RunTargets;
      let logged: Logged | null = null;
      if (trained && t.distance) {
        const type = session.workoutType;
        const quality = type === "threshold" || type === "intervals";
        if (type === "time_trial") {
          const metres = t.trial ? t.trial.distance.value * MILE : 5000;
          logged = {
            distance: metres / MILE,
            durationSec: Math.round(raceTime(vdot, metres)),
            rpe: 10,
            completed: true,
          };
        } else {
          const distance = t.distance.value * (0.95 + 0.1 * random());
          const pace = t.pace ? (t.pace.min + t.pace.max) / 2 : 600;
          logged = {
            distance,
            durationSec: Math.round(distance * pace * (0.97 + 0.06 * random())),
            rpe: Math.min(
              10,
              Math.max(
                1,
                Math.round(
                  t.targetRpe.max +
                    (quality ? runner.rpeBias : 0) +
                    random() -
                    0.5,
                ),
              ),
            ),
            completed: !quality || random() < runner.finishRate,
          };
        }
        sessions.push({
          id: session.id,
          modality: "run",
          localDate: session.date,
          startedAt: week * 100 + n,
          plannedSessionId: session.id,
          deletedAt: null,
        });
        runs.push({
          sessionLogId: session.id,
          workoutType: type,
          distanceValue: Math.round(logged.distance * 100) / 100,
          distanceUnit: "mi",
          durationSec: logged.durationSec,
          rpe: logged.rpe,
          completed: logged.completed,
          deletedAt: null,
        });
      }
      result.runs.push({
        week,
        date: session.date,
        workoutType: session.workoutType,
        targets: t,
        reasons: item.reasons,
        logged,
      });
    }
    vdot += trained ? runner.growth : -0.3;
    result.weeks.push({ week, type: plan.week.type, plan });
  }
  result.input = inputFor(addDays(START, 7 * weeks), weeks);
  return result;
}

const steady: Runner = {
  seed: 1,
  vdot: 45,
  growth: 0.15,
  rpeBias: 0,
  missed: [],
  finishRate: 1,
  setupWeekly: 20,
};

const weekRuns = (sim: Sim, week: number) =>
  sim.runs.filter((r) => r.week === week);
const total = (runs: SimRunItem[]) =>
  runs.reduce((sum, r) => sum + (r.targets.distance?.value ?? 0), 0);
const actual = (runs: SimRunItem[]) =>
  runs.reduce((sum, r) => sum + (r.logged?.distance ?? 0), 0);

/** Every week's volume against the trailing loading-week average it came from. */
function expectVolumeCaps(sim: Sim, runner: Runner) {
  const isRace = (r: SimRunItem) => r.reasons[0]?.startsWith("Race day");
  for (const { week, type } of sim.weeks) {
    // The engine looks back 6 weeks and averages the last 4 loading weeks
    // in them that had runs.
    const loading = sim.weeks
      .filter(
        (w) => w.week < week && w.week >= week - 6 && w.type === "loading",
      )
      .slice(-config.volume.trailingWeeks)
      .map((w) => actual(weekRuns(sim, w.week)))
      .filter((d) => d > 0);
    const base = loading.length
      ? loading.reduce((a, b) => a + b, 0) / loading.length
      : runner.setupWeekly;
    const share =
      type === "deload"
        ? 1 - config.volume.deloadCut
        : type === "taper"
          ? 1 - config.race.taperCut.before
          : 1 + config.volume.maxRise;
    // The race itself is on top of the week's volume. Rounding each run to a
    // tenth can add up to 0.15 mi.
    const runs = weekRuns(sim, week).filter((r) => !isRace(r));
    expect(total(runs), `week ${week}`).toBeLessThanOrEqual(base * share + 0.2);
  }
}

function expectLongRunCaps(sim: Sim) {
  let last: number | null = null;
  for (const r of sim.runs.filter((x) => x.workoutType === "long")) {
    const minutes = r.targets.minutes!;
    expect(minutes).toBeLessThanOrEqual(config.longRun.maxMinutes);
    if (last !== null) {
      expect(minutes, r.date).toBeLessThanOrEqual(
        last + config.longRun.maxIncreaseMinutes + 1,
      );
    }
    if (r.logged) last = r.logged.durationSec / 60;
  }
}

function expectQualityCaps(sim: Sim) {
  const lastWork = new Map<string, number>();
  for (const r of sim.runs) {
    const q = r.targets.quality;
    if (!q || !r.targets.pace || !r.targets.distance) continue;
    const pace = (r.targets.pace.min + r.targets.pace.max) / 2;
    const floor = (config.quality.floorMinutes * 60 * MILE) / pace;
    const { share, km } =
      config.quality.caps[r.workoutType as "threshold" | "intervals"];
    const weekly = total(weekRuns(sim, r.week));
    const cap = Math.min(
      share * weekly * MILE,
      km === null ? Infinity : km * 1000,
    );
    // The cap is on the planned week, which rounding can shift slightly.
    expect(q.work, r.date).toBeLessThanOrEqual(Math.max(cap * 1.05, floor) + 1);
    const prev = lastWork.get(r.workoutType);
    if (prev !== undefined) {
      expect(q.work, r.date).toBeLessThanOrEqual(
        Math.max(prev * (1 + config.quality.step), floor) + 1,
      );
    }
    if (r.logged) lastWork.set(r.workoutType, q.work);
  }
}

function expectQualityAlternates(sim: Sim) {
  let last: string | null = null;
  for (const r of sim.runs) {
    if (r.workoutType !== "threshold" && r.workoutType !== "intervals")
      continue;
    if (last !== null) expect(r.workoutType, r.date).not.toBe(last);
    if (r.logged) last = r.workoutType;
  }
}

const trials = (sim: Sim) =>
  sim.runs.filter((r) => r.workoutType === "time_trial");

describe("run simulation (SPEC §5.6)", () => {
  const sim = simulate(steady, 12);

  it("keeps a 12-week build inside every cap", () => {
    expectVolumeCaps(sim, steady);
    expectLongRunCaps(sim);
    expectQualityCaps(sim);
  });

  it("builds volume and alternates quality runs", () => {
    expect(total(weekRuns(sim, 10))).toBeGreaterThan(total(weekRuns(sim, 0)));
    expectQualityAlternates(sim);
    expect(
      sim.weeks.filter((w) => w.type === "deload").map((w) => w.week),
    ).toEqual([3, 7, 11]);
  });

  it("schedules a fitness check 6 weeks after the last VDOT", () => {
    // Setup was 2 weeks before the start, so the first check is week 4; the
    // next isn't due until 6 weeks after it.
    expect(trials(sim).map((r) => r.week)).toEqual([4]);
    const easyPace = (week: number) =>
      sim.runs.find((r) => r.week === week && r.workoutType === "easy")!.targets
        .pace!.min;
    // The runner got fitter, so the time trial sped up their paces.
    expect(easyPace(5)).toBeLessThan(easyPace(4));
  });

  it("drops VDOT for a runner who keeps going over target RPE", () => {
    const struggling = simulate(
      { ...steady, seed: 2, rpeBias: 2, growth: 0 },
      6,
    );
    const easyPace = (week: number) =>
      struggling.runs.find((r) => r.week === week && r.workoutType === "easy")!
        .targets.pace!.min;
    // Three quality weeks over target, so week 3's paces are a point slower.
    expect(easyPace(3)).toBeGreaterThan(easyPace(0));
    expectVolumeCaps(struggling, steady);
  });

  it("doesn't make up missed weeks", () => {
    const runner = { ...steady, seed: 3, missed: [5, 6] };
    const missed = simulate(runner, 10);
    expect(total(weekRuns(missed, 7))).toBeLessThanOrEqual(
      total(weekRuns(missed, 4)) + 0.2,
    );
    expectVolumeCaps(missed, runner);
    expectLongRunCaps(missed);
    expectQualityCaps(missed);
  });

  it("steps back after unfinished sessions and keeps every cap", () => {
    for (const seed of [4, 5, 6, 7]) {
      const runner = { ...steady, seed, finishRate: 0.6, rpeBias: seed % 2 };
      const run = simulate(runner, 12);
      expectVolumeCaps(run, runner);
      expectLongRunCaps(run);
      expectQualityCaps(run);
      expectQualityAlternates(run);
    }
  });

  it("is deterministic", () => {
    expect(simulate(steady, 4).runs).toEqual(simulate(steady, 4).runs);
  });
});

const GOLDEN_DIR = new URL("./__run_golden__/", import.meta.url);

function golden(): string {
  const sim = simulate({ ...steady, missed: [8] }, 12);
  const lines: string[] = [];
  for (const { week, type, plan } of sim.weeks) {
    lines.push(`# week ${week} ${plan.week.startDate} ${type}`);
    for (const r of weekRuns(sim, week)) {
      const t = r.targets;
      const parts = [
        t.distance ? `${t.distance.value}${t.distance.unit}` : "-",
        t.minutes === null ? "-" : `${t.minutes}min`,
        t.pace
          ? `${t.pace.zone} ${Math.round(t.pace.min)}–${Math.round(t.pace.max)}s`
          : "-",
        t.quality
          ? `W ${Math.round(t.quality.work)}m ${t.quality.reps.count}×${t.quality.reps.minutes}`
          : "-",
        t.trial
          ? `trial ${t.trial.distance.value}${t.trial.distance.unit}`
          : "-",
        `RPE ${t.targetRpe.min}–${t.targetRpe.max}`,
      ];
      lines.push(`## ${r.date} ${r.workoutType}: ${parts.join(" · ")}`);
      lines.push(`- ${r.reasons.join(" ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

describe("run golden plans (SPEC §5.6)", () => {
  it("match the snapshot for this run engine version", async () => {
    await expect(golden()).toMatchFileSnapshot(
      new URL(`${RUN_VERSION}.txt`, GOLDEN_DIR).pathname,
    );
  });

  it("keep only the current version's snapshot", () => {
    expect(readdirSync(GOLDEN_DIR)).toEqual([`${RUN_VERSION}.txt`]);
  });
});

describe("race simulation (SPEC §5.2 Race mode)", () => {
  const racer: Runner = {
    ...steady,
    seed: 7,
    race: {
      name: "Spring Half",
      date: addDays(START, 7 * 13 + 6),
      distanceValue: 21.0975,
      distanceUnit: "km",
      startDate: START,
    },
  };
  const sim = simulate(racer, 16);
  const qualityOf = (week: number) =>
    weekRuns(sim, week).find((r) =>
      ["threshold", "intervals", "time_trial"].includes(r.workoutType),
    )?.workoutType;

  it("keeps a 14-week half build inside every cap", () => {
    expectVolumeCaps(sim, racer);
    expectLongRunCaps(sim);
    expectQualityCaps(sim);
  });

  it("lines every block's deload and the taper up with race day", () => {
    expect(sim.weeks.map((w) => w.type)).toEqual([
      ...["loading", "loading", "loading", "deload"],
      ...["loading", "loading", "loading", "deload"],
      ...["loading", "loading", "loading", "deload"],
      "taper",
      "taper",
      "deload",
      "loading",
    ]);
    const volume = (week: number) => total(weekRuns(sim, week));
    expect(volume(12)).toBeLessThan(volume(10));
  });

  it("runs threshold through base and the race-specific weeks", () => {
    expect([0, 1, 2, 3].map(qualityOf)).toEqual(Array(4).fill("threshold"));
    expect(qualityOf(4)).toBe("time_trial");
    expect([8, 9, 10, 11, 12].map(qualityOf)).toEqual(
      Array(5).fill("threshold"),
    );
  });

  it("runs the race on race day and sets VDOT from it", () => {
    const raceRun = sim.runs.find((r) => r.date === racer.race!.date)!;
    expect(raceRun.workoutType).toBe("time_trial");
    expect(raceRun.targets.trial?.distance.value).toBeCloseTo(13.11, 1);
    expect(weekRuns(sim, 13).filter((r) => r.workoutType === "long")).toEqual(
      [],
    );
    const easyPace = (week: number) =>
      weekRuns(sim, week).find((r) => r.workoutType === "easy")!.targets.pace!
        .min;
    expect(easyPace(14)).toBeLessThan(easyPace(13));
  });
});
