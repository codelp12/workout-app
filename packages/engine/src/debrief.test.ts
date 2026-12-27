import { DEFAULT_EQUIPMENT, type WeightUnit } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "./config.js";
import {
  climbDebrief,
  liftDebrief,
  runDebrief,
  weekStanding,
  type ClimbDebriefInput,
  type LiftDebriefInput,
  type RunDebriefInput,
} from "./debrief.js";
import type { ProgressionExercise } from "./lift/progression.js";
import type { LiftSessionLog, LiftTarget } from "./stubs/lift.js";
import type { Reason } from "./types.js";

const TODAY = "2026-11-02"; // a Monday
const WEEKS_AGO = "2026-10-05"; // 4 weeks earlier, past calibration

// --- weekStanding ------------------------------------------------------------

describe("weekStanding", () => {
  it("returns null when nothing is planned", () => {
    expect(weekStanding([], TODAY)).toBeNull();
  });

  it("is on track while today's session is still pending", () => {
    expect(
      weekStanding(
        [
          { date: "2026-10-28", doneOn: "2026-10-28" },
          { date: TODAY, doneOn: null },
        ],
        TODAY,
      )?.text,
    ).toBe("Week: on track · 1 of 2 sessions done.");
  });

  it("is behind when an earlier day is undone, even if a later one is done", () => {
    expect(
      weekStanding(
        [
          { date: "2026-10-28", doneOn: null },
          { date: "2026-11-04", doneOn: TODAY },
        ],
        TODAY,
      )?.text,
    ).toBe("Week: behind · 1 of 2 sessions done.");
  });

  it("is ahead when a later day is already done", () => {
    expect(
      weekStanding(
        [
          { date: TODAY, doneOn: null },
          { date: "2026-11-04", doneOn: TODAY },
        ],
        TODAY,
      )?.text,
    ).toBe("Week: ahead · 1 of 2 sessions done.");
  });

  it("doesn't count a session done after asOf", () => {
    expect(
      weekStanding(
        [
          { date: TODAY, doneOn: TODAY },
          { date: "2026-11-04", doneOn: "2026-11-04" },
        ],
        TODAY,
      )?.text,
    ).toBe("Week: on track · 1 of 2 sessions done.");
    expect(
      weekStanding([{ date: "2026-10-28", doneOn: "2026-11-04" }], TODAY)?.text,
    ).toBe("Week: behind · 0 of 1 sessions done.");
  });
});

// --- liftDebrief -------------------------------------------------------------

const lift = (
  id: string,
  fields: Partial<ProgressionExercise> = {},
): ProgressionExercise => ({
  id,
  name: id,
  equipment: ["dumbbell"],
  substitutionGroup: null,
  progressionModel: "double_progression",
  increment: null,
  ...fields,
});

const bench = lift("bench", {
  name: "Dumbbell bench press",
  progressionModel: "e1rm_rir",
});
const curl = lift("curl", { name: "Dumbbell curl" });
const pullApart = lift("pull-apart", {
  name: "Band pull-apart",
  equipment: ["band"],
});
const plank = lift("plank", {
  name: "Plank",
  equipment: ["bodyweight"],
  sourceId: "Plank",
});
const pullUp = lift("pull-up", {
  name: "Pull-up",
  equipment: ["bodyweight"],
});

type SetRow = LiftSessionLog["sets"][number];

/** One set row: `load` as `[value, unit]`, or `band` for banded sets. */
const set = (
  exerciseId: string,
  index: number,
  values: {
    load?: [number, WeightUnit];
    band?: string;
    reps: number;
    rir?: number | null;
    warmup?: boolean;
  },
): SetRow => ({
  exerciseId,
  index,
  loadValue: values.load?.[0] ?? null,
  loadUnit: values.load?.[1] ?? null,
  band: values.band ?? null,
  reps: values.reps,
  rir: values.rir ?? null,
  isWarmup: values.warmup ?? false,
});

/** Working sets of `[load, reps, rir]` tuples: a string is a band, null is no load. */
const liftSets = (
  exerciseId: string,
  tuples: [number | string | null, number, (number | null)?][],
  unit: WeightUnit = "lb",
): SetRow[] =>
  tuples.map(([load, reps, rir], index) =>
    set(exerciseId, index, {
      ...(typeof load === "number"
        ? { load: [load, unit] }
        : typeof load === "string"
          ? { band: load }
          : {}),
      reps,
      rir: rir ?? null,
    }),
  );

const session = (
  localDate: string,
  sets: SetRow[],
  targets?: Record<string, LiftTarget>,
): LiftSessionLog => ({
  session: { localDate },
  sets,
  ...(targets ? { targets } : {}),
});

const target = (
  load: number | null,
  fields: Partial<LiftTarget> = {},
): LiftTarget => ({
  load: load === null ? null : { value: load, unit: "lb" },
  band: null,
  sets: 3,
  repMin: 6,
  repMax: 8,
  targetRir: 2,
  ...fields,
});

const liftInput = (
  log: LiftSessionLog,
  over: Partial<LiftDebriefInput> = {},
): LiftDebriefInput => ({
  log,
  history: [],
  onboarding: null,
  exercises: [],
  slots: {},
  mainLiftIds: [],
  weekTypeOf: () => "loading",
  pain: [],
  equipment: DEFAULT_EQUIPMENT,
  weightUnit: "lb",
  distanceUnit: "mi",
  dietPhase: "maintain",
  config: ENGINE_CONFIG,
  ...over,
});

const text = (lines: Reason[], code: string) =>
  lines.find((line) => line.code === code)?.text;

describe("liftDebrief", () => {
  it("returns nothing for a session with no working sets", () => {
    const log = session(TODAY, [
      set(bench.id, 0, { load: [30, "lb"], reps: 8, warmup: true }),
    ]);
    expect(liftDebrief(liftInput(log, { exercises: [bench] }))).toEqual([]);
  });

  it("says first session PRs count from the next one", () => {
    const log = session(TODAY, liftSets(bench.id, [[100, 8]]));
    expect(
      text(liftDebrief(liftInput(log, { exercises: [bench] })), "prs"),
    ).toBe("First time logged: PRs count from next session.");
  });

  it("names an e1RM record", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[100, 8, 2]]))];
    const log = session(TODAY, liftSets(bench.id, [[110, 8, 2]]));
    const lines = liftDebrief(liftInput(log, { history, exercises: [bench] }));
    // 110 × (1 + 8/30) = 139.3; before was 100 × 1.2667 = 126.7.
    expect(text(lines, "prs")).toBe("PRs: Dumbbell bench press e1RM 139 lb.");
  });

  it("gives effort sets the same e1RM estimate, so effort alone is no record", () => {
    for (const [beforeRir, nowRir] of [
      [2, 0],
      [0, 2],
      [null, 0],
    ] as const) {
      const history = [
        session(WEEKS_AGO, liftSets(bench.id, [[100, 8, beforeRir]])),
      ];
      const log = session(TODAY, liftSets(bench.id, [[100, 8, nowRir]]));
      expect(
        text(
          liftDebrief(liftInput(log, { history, exercises: [bench] })),
          "prs",
        ),
      ).toBe("No new PRs.");
    }
  });

  it("names a weight record under the e1RM line's notice", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[100, 8]]))];
    const log = session(TODAY, liftSets(bench.id, [[105, 2]]));
    expect(
      text(liftDebrief(liftInput(log, { history, exercises: [bench] })), "prs"),
    ).toBe("PRs: Dumbbell bench press 105 lb × 2.");
  });

  it("names a rep record at a weight used before", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[100, 8]]))];
    const log = session(TODAY, liftSets(bench.id, [[100, 14]]));
    expect(
      text(liftDebrief(liftInput(log, { history, exercises: [bench] })), "prs"),
    ).toBe("PRs: Dumbbell bench press 100 lb × 14.");
  });

  it("is no record for more reps at a weight never used", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[100, 8]]))];
    const log = session(TODAY, liftSets(bench.id, [[90, 14]]));
    expect(
      text(liftDebrief(liftInput(log, { history, exercises: [bench] })), "prs"),
    ).toBe("No new PRs.");
  });

  it("compares band records against the same band only", () => {
    const history = [
      session(WEEKS_AGO, liftSets(pullApart.id, [["Medium", 8]])),
    ];
    const record = session(TODAY, liftSets(pullApart.id, [["Medium", 12]]));
    expect(
      text(
        liftDebrief(liftInput(record, { history, exercises: [pullApart] })),
        "prs",
      ),
    ).toBe("PRs: Band pull-apart Medium × 12.");
    const otherBand = session(TODAY, liftSets(pullApart.id, [["Heavy", 12]]));
    expect(
      text(
        liftDebrief(liftInput(otherBand, { history, exercises: [pullApart] })),
        "prs",
      ),
    ).toBe("No new PRs.");
  });

  it("shows a timed hold's count in seconds and never an e1RM", () => {
    const history = [session(WEEKS_AGO, liftSets(plank.id, [[null, 30]]))];
    const log = session(TODAY, liftSets(plank.id, [[null, 60]]));
    const prs = text(
      liftDebrief(liftInput(log, { history, exercises: [plank] })),
      "prs",
    );
    expect(prs).toBe("PRs: Plank Bodyweight × 60 s.");
  });

  it("names added load on a bodyweight exercise", () => {
    const history = [session(WEEKS_AGO, liftSets(pullUp.id, [[10, 8]]))];
    const log = session(TODAY, liftSets(pullUp.id, [[20, 8]]));
    expect(
      text(
        liftDebrief(liftInput(log, { history, exercises: [pullUp] })),
        "prs",
      ),
    ).toBe("PRs: Pull-up Bodyweight + 20 lb × 8.");
  });

  it("converts history logged in kg before comparing", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[45, 10]], "kg"))];
    const log = session(TODAY, liftSets(bench.id, [[100, 8]]));
    expect(
      text(liftDebrief(liftInput(log, { history, exercises: [bench] })), "prs"),
    ).toBe("PRs: Dumbbell bench press 100 lb × 8.");
  });

  it("counts targets met and missed by name", () => {
    const rower = lift("row", { name: "One-arm row" });
    const history = [
      session(WEEKS_AGO, [
        ...liftSets(curl.id, [[45, 10]]),
        ...liftSets(rower.id, [[55, 10]]),
      ]),
    ];
    const log = session(
      TODAY,
      [
        // Curl comes up 2 reps short on every set: a miss.
        ...liftSets(curl.id, [
          [50, 4, 2],
          [50, 4, 2],
          [50, 4, 2],
        ]),
        ...liftSets(rower.id, [
          [60, 10, 2],
          [60, 10, 2],
          [60, 10, 2],
        ]),
      ],
      {
        [curl.id]: target(50, { repMax: 10 }),
        [rower.id]: target(60, { repMax: 10 }),
      },
    );
    const lines = liftDebrief(
      liftInput(log, { history, exercises: [curl, rower] }),
    );
    expect(text(lines, "targets")).toBe(
      "Targets: 1 of 2 met. Missed: Dumbbell curl.",
    );
  });

  it("says all targets met when every judged exercise hit its target", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 10]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [50, 8, 2],
        [50, 8, 2],
        [50, 8, 2],
      ]),
      { [curl.id]: target(50) },
    );
    const lines = liftDebrief(liftInput(log, { history, exercises: [curl] }));
    expect(text(lines, "targets")).toBe("Targets: all 1 met.");
  });

  it("doesn't judge a session that went lighter than the target", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 10]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [40, 10, 2],
        [40, 10, 2],
        [40, 10, 2],
      ]),
      { [curl.id]: target(50, { repMax: 10 }) },
    );
    const lines = liftDebrief(liftInput(log, { history, exercises: [curl] }));
    expect(text(lines, "targets")).toBeUndefined();
  });

  it("raises the next-time target after hitting the top of the range", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 8, 2]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [50, 8, 2],
        [50, 8, 2],
        [50, 8, 2],
      ]),
      { [curl.id]: target(50) },
    );
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: [curl],
        slots: { [curl.id]: { sets: 3, repMin: 6, repMax: 8, targetRir: 2 } },
      }),
    );
    expect(text(lines, "next_target")).toBe(
      "Next time: Dumbbell curl 55 lb × 6–8.",
    );
  });

  it("holds the next-time target after a miss", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[50, 8, 2]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [50, 4, 2],
        [50, 4, 2],
        [50, 4, 2],
      ]),
      { [curl.id]: target(50) },
    );
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: [curl],
        slots: { [curl.id]: { sets: 3, repMin: 6, repMax: 8, targetRir: 2 } },
      }),
    );
    expect(text(lines, "next_target")).toBe(
      "Next time: Dumbbell curl 50 lb × 6–8.",
    );
  });

  it("gives no next-time entry for an exercise without a slot", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 8, 2]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [50, 8, 2],
        [50, 8, 2],
        [50, 8, 2],
      ]),
      { [curl.id]: target(50) },
    );
    const lines = liftDebrief(liftInput(log, { history, exercises: [curl] }));
    expect(text(lines, "next_target")).toBeUndefined();
  });

  it("builds next time from the slot, not an already-extended target", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 8, 2]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [50, 12, 2],
        [50, 12, 2],
        [50, 12, 2],
      ]),
      // The logged target was already extended to 6–12.
      { [curl.id]: target(50, { repMax: 12 }) },
    );
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: [curl],
        slots: { [curl.id]: { sets: 3, repMin: 6, repMax: 8, targetRir: 2 } },
      }),
    );
    expect(text(lines, "next_target")).toBe(
      "Next time: Dumbbell curl 55 lb × 6–8.",
    );
  });

  it("lists at most three next-time targets, changed ones first", () => {
    const extras = ["a", "b", "c", "d"].map((id) =>
      lift(id, { name: `Lift ${id.toUpperCase()}` }),
    );
    const history = [
      session(
        WEEKS_AGO,
        extras.flatMap((e) => liftSets(e.id, [[50, 10]])),
        Object.fromEntries(
          extras.map((e) => [e.id, target(50, { repMax: 10 })]),
        ),
      ),
    ];
    const log = session(
      TODAY,
      [
        // a, b and c stay short of repMax: same load again ("done").
        ...extras.slice(0, 3).flatMap((e) =>
          liftSets(e.id, [
            [50, 7, 2],
            [50, 7, 2],
            [50, 7, 2],
          ]),
        ),
        // d hits the top: its load goes up.
        ...liftSets(extras[3]!.id, [
          [50, 8, 2],
          [50, 8, 2],
          [50, 8, 2],
        ]),
      ],
      Object.fromEntries(extras.map((e) => [e.id, target(50)])),
    );
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: extras,
        slots: Object.fromEntries(
          extras.map((e) => [
            e.id,
            { sets: 3, repMin: 6, repMax: 8, targetRir: 2 },
          ]),
        ),
        mainLiftIds: [extras[0]!.id],
      }),
    );
    expect(text(lines, "next_target")).toBe(
      "Next time: Lift D 55 lb × 6–8; Lift A 50 lb × 6–8; Lift B 50 lb × 6–8; +1 more.",
    );
  });

  it("replaces next-time targets with a note on a deload week", () => {
    const history = [session(WEEKS_AGO, liftSets(curl.id, [[45, 8, 2]]))];
    const log = session(
      TODAY,
      liftSets(curl.id, [
        [45, 8, 2],
        [45, 8, 2],
        [45, 8, 2],
      ]),
      { [curl.id]: target(45) },
    );
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: [curl],
        slots: { [curl.id]: { sets: 3, repMin: 6, repMax: 8, targetRir: 2 } },
        weekTypeOf: (date) => (date === TODAY ? "deload" : "loading"),
      }),
    );
    expect(text(lines, "next_target")).toBe(
      "Deload week: next targets come from your loading weeks.",
    );
  });

  it("stays within five lines once the week standing is added", () => {
    const history = [session(WEEKS_AGO, liftSets(bench.id, [[100, 8]]))];
    const log = session(TODAY, liftSets(bench.id, [[110, 8]]), {
      [bench.id]: target(110),
    });
    const lines = liftDebrief(
      liftInput(log, {
        history,
        exercises: [bench],
        slots: { [bench.id]: { sets: 3, repMin: 6, repMax: 8, targetRir: 2 } },
      }),
    );
    const standing = weekStanding([{ date: TODAY, doneOn: TODAY }], TODAY);
    expect([...lines, standing!].length).toBeLessThanOrEqual(5);
  });
});

// --- runDebrief ---------------------------------------------------------------

const run = (
  over: Partial<RunDebriefInput["run"]> = {},
): RunDebriefInput["run"] => ({
  workoutType: "easy",
  distance: 3,
  unit: "mi",
  durationSec: 1800,
  splits: [],
  rpe: 4,
  completed: true,
  ...over,
});

const runInput = (over: Partial<RunDebriefInput> = {}): RunDebriefInput => ({
  planned: null,
  run: run(),
  week: null,
  config: ENGINE_CONFIG.run,
  ...over,
});

const easyPlan: NonNullable<RunDebriefInput["planned"]> = {
  workoutType: "easy",
  distance: { value: 3, unit: "mi" },
  minutes: 30,
  pace: { zone: "easy", min: 540, max: 560 },
  targetRpe: { min: 3, max: 4 },
};

describe("runDebrief", () => {
  it("reports planned vs actual, pace, the effort verdict and the week", () => {
    const lines = runDebrief(
      runInput({
        planned: easyPlan,
        week: { planned: 9, actual: 3, unit: "mi" },
      }),
    );
    expect(lines.map((l) => l.code)).toEqual([
      "planned_vs_actual",
      "pace",
      "effort",
      "week_vs_plan",
    ]);
    expect(lines[0]!.text).toBe(
      "Distance: 3 mi of 3 mi planned. Time: 30 min of about 30 planned.",
    );
    expect(lines[1]!.text).toBe("Pace: 10:00/mi against 9:00–9:20/mi.");
    expect(lines[2]!.text).toBe("Effort: RPE 4, on target (3–4).");
    expect(lines[3]!.text).toBe(
      "This week: 3 mi of 9 mi planned. Missed runs aren't made up.",
    );
    const standing = weekStanding([{ date: TODAY, doneOn: TODAY }], TODAY);
    expect([...lines, standing!].length).toBeLessThanOrEqual(5);
  });

  it.each([
    [5, "Effort: RPE 5, harder than the 3–4 target."],
    [2, "Effort: RPE 2, easier than the 3–4 target."],
    [3, "Effort: RPE 3, on target (3–4)."],
  ])("judges RPE %i against the target range", (rpe, text) => {
    const lines = runDebrief(
      runInput({ planned: easyPlan, run: run({ rpe }) }),
    );
    expect(lines.find((l) => l.code === "effort")?.text).toBe(text);
  });

  it("merges the slow-down note into the verdict under the slow_down code", () => {
    const lines = runDebrief(
      runInput({
        planned: easyPlan,
        // 3 mi in 25:00 is 500 s/mi, 40 s under the easy band.
        run: run({ durationSec: 1500 }),
      }),
    );
    const line = lines.find((l) => l.code === "slow_down");
    expect(line?.text).toBe(
      "Effort: RPE 4, on target (3–4). Slow down: that was 40 s/mi faster than easy pace. Easy days are what let the hard ones work.",
    );
    expect(lines.some((l) => l.code === "effort")).toBe(false);
  });

  it("leads with cut short when the workout wasn't finished", () => {
    const lines = runDebrief(
      runInput({ planned: easyPlan, run: run({ completed: false }) }),
    );
    expect(lines[0]!.text).toBe(
      "Cut short. Distance: 3 mi of 3 mi planned. Time: 30 min of about 30 planned.",
    );
  });

  it("judges an unplanned run against the type's target RPE only", () => {
    const lines = runDebrief(runInput({ run: run({ rpe: 5 }) }));
    expect(lines.map((l) => l.code)).toEqual(["effort"]);
    expect(lines[0]!.text).toBe("Effort: RPE 5, harder than the 3–4 target.");
  });

  it("skips planned-vs-actual when a different run type was logged", () => {
    const lines = runDebrief(
      runInput({
        planned: easyPlan,
        run: run({ workoutType: "threshold", rpe: 7 }),
      }),
    );
    expect(lines.map((l) => l.code)).toEqual(["effort"]);
    expect(lines[0]!.text).toBe("Effort: RPE 7, on target (7).");
  });
});

// --- climbDebrief -------------------------------------------------------------

const ascent = (
  grade: string,
  style: "flash" | "onsight" | "send" | "attempt" = "send",
  attempts = 1,
  projectId?: string,
): ClimbDebriefInput["ascents"][number] => ({
  grade,
  style,
  attempts,
  ...(projectId ? { projectId } : {}),
});

const climbInput = (over: Partial<ClimbDebriefInput>): ClimbDebriefInput => ({
  ascents: [],
  history: [],
  projects: [],
  ...over,
});

describe("climbDebrief", () => {
  it("returns nothing for a session without ascents", () => {
    expect(climbDebrief(climbInput({}))).toEqual([]);
  });

  it("shows the send pyramid, folding grades past the top four", () => {
    const lines = climbDebrief(
      climbInput({
        ascents: [
          ascent("V5"),
          ascent("V4"),
          ascent("V3"),
          ascent("V2"),
          ascent("V1"),
          ascent("V1"),
        ],
      }),
    );
    expect(text(lines, "pyramid")).toBe(
      "Pyramid: 1×V5 · 1×V4 · 1×V3 · 1×V2 · 2 easier.",
    );
    expect(text(lines, "hardest_send")).toBe("Hardest send: V5.");
  });

  it("marks a hardest send over all earlier sessions as a new best", () => {
    const lines = climbDebrief(
      climbInput({
        ascents: [ascent("V5")],
        history: [[ascent("V3"), ascent("V4", "attempt", 4)]],
      }),
    );
    expect(text(lines, "new_best")).toBe("Hardest send: V5 (a new best).");
  });

  it("calls a first-ever session's top no new best", () => {
    const lines = climbDebrief(climbInput({ ascents: [ascent("V5")] }));
    expect(text(lines, "hardest_send")).toBe("Hardest send: V5.");
  });

  it("covers both disciplines in the pyramid and the hardest send", () => {
    const lines = climbDebrief(
      climbInput({ ascents: [ascent("V4"), ascent("5.10a")] }),
    );
    expect(text(lines, "pyramid")).toBe("Pyramid: 1×V4; 1×5.10a.");
    expect(text(lines, "hardest_send")).toBe("Hardest send: V4 and 5.10a.");
  });

  it("says no sends for a session of attempts only", () => {
    const lines = climbDebrief(
      climbInput({
        ascents: [ascent("V3", "attempt", 2), ascent("V4", "attempt", 1)],
      }),
    );
    expect(lines.map((l) => l.code)).toEqual(["pyramid"]);
    expect(lines[0]!.text).toBe("No sends this session.");
  });

  it("totals project attempts over the sessions that touched it", () => {
    const project = { id: "p1", name: "Moon arete", grade: "V6" };
    const lines = climbDebrief(
      climbInput({
        ascents: [ascent("V4"), ascent("V6", "send", 2, "p1")],
        history: [
          [ascent("V6", "attempt", 3, "p1")],
          [ascent("V6", "attempt", 2, "p1")],
        ],
        projects: [project],
      }),
    );
    expect(text(lines, "projects")).toBe(
      "Projects: Moon arete (V6) sent, 2 attempts today, 7 over 3 sessions.",
    );
  });

  it("lists two projects and counts the rest", () => {
    const projects = [
      { id: "p1", name: "One", grade: "V4" },
      { id: "p2", name: "Two", grade: "V5" },
      { id: "p3", name: "Three", grade: "V6" },
    ];
    const lines = climbDebrief(
      climbInput({
        ascents: [
          ascent("V4", "attempt", 2, "p1"),
          ascent("V5", "attempt", 1, "p2"),
          ascent("V6", "attempt", 4, "p3"),
        ],
        projects,
      }),
    );
    expect(text(lines, "projects")).toBe(
      "Projects: One (V4) not sent, 2 attempts today, 2 over 1 session; Two (V5) not sent, 1 attempt today, 1 over 1 session; +1 more.",
    );
    const standing = weekStanding([{ date: TODAY, doneOn: TODAY }], TODAY);
    expect([...lines, standing!].length).toBeLessThanOrEqual(5);
  });
});
