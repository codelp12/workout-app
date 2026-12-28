import { addDays } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";
import {
  assessTrainingLoad,
  type LoadRun,
  type LoadSession,
} from "./training-load.js";

const MONDAY = "2026-01-05";
const MINUTE_MS = 60_000;

let nextId = 0;
/** A finished, RPE-logged 60-minute lift session on MONDAY. */
const session = (fields: Partial<LoadSession> = {}): LoadSession => ({
  id: `session-${nextId++}`,
  modality: "lift",
  startedAt: 0,
  endedAt: 60 * MINUTE_MS,
  localDate: MONDAY,
  rpe: 5,
  deletedAt: null,
  ...fields,
});

/** The same session on a week `weeksBack` before MONDAY. */
const onWeek = (weeksBack: number, fields: Partial<LoadSession> = {}) =>
  session({ localDate: addDays(MONDAY, -7 * weeksBack), ...fields });

const run = (fields: Partial<LoadRun>): LoadRun => ({
  sessionLogId: "",
  durationSec: 30 * 60,
  updatedAt: 0,
  deletedAt: null,
  ...fields,
});

const assess = (
  sessions: LoadSession[],
  runs: LoadRun[] = [],
  config?: EngineConfig["load"],
) => assessTrainingLoad({ weekStart: MONDAY, sessions, runs }, config);

const codes = (sessions: LoadSession[], runs: LoadRun[] = []) =>
  assess(sessions, runs).warnings.map((w) => w.code);

describe("assessTrainingLoad", () => {
  it("scores a week as session RPE × minutes, per modality and in total", () => {
    const load = assess([
      session({ modality: "lift", rpe: 8, endedAt: 60 * MINUTE_MS }),
      session({ modality: "climb", rpe: 6, endedAt: 90 * MINUTE_MS }),
      session({ modality: "mobility", rpe: 2, endedAt: 30 * MINUTE_MS }),
      // A run with no run_log falls back to start → finish.
      session({ modality: "run", rpe: 4, endedAt: 45 * MINUTE_MS }),
    ]);
    expect(load.week.weekStart).toBe(MONDAY);
    expect(load.week.total).toBe(8 * 60 + 6 * 90 + 2 * 30 + 4 * 45);
    expect(load.week.byModality).toEqual({
      lift: 480,
      run: 180,
      climb: 540,
      mobility: 60,
    });
    expect(load.previous).toHaveLength(ENGINE_CONFIG.load.trailingWeeks);
  });

  it("uses a run's logged duration, the newest live row winning", () => {
    const jog = session({
      id: "run-session",
      modality: "run",
      rpe: 5,
      // Two hours on the clock, which the run log overrides.
      endedAt: 120 * MINUTE_MS,
    });
    const load = assess(
      [jog],
      [
        // Deliberately out of order: rows sort by updatedAt, last wins.
        run({ sessionLogId: jog.id, durationSec: 60 * 60, updatedAt: 2 }),
        run({ sessionLogId: jog.id, durationSec: 30 * 60, updatedAt: 1 }),
        // A deleted newer row doesn't remove the newest live one.
        run({
          sessionLogId: jog.id,
          durationSec: 10 * 60,
          updatedAt: 3,
          deletedAt: 4,
        }),
      ],
    );
    expect(load.week.byModality.run).toBe(5 * 60);
    expect(load.week.total).toBe(300);
  });

  it("falls back to start → finish when a run has no usable duration", () => {
    const untimed = session({
      id: "untimed-run",
      modality: "run",
      rpe: 5,
      endedAt: 40 * MINUTE_MS,
    });
    const noRow = session({
      id: "rowless-run",
      modality: "run",
      rpe: 5,
      endedAt: 20 * MINUTE_MS,
    });
    const load = assess(
      [untimed, noRow],
      [
        run({ sessionLogId: untimed.id, durationSec: null }),
        run({ sessionLogId: untimed.id, durationSec: 5 * 60, deletedAt: 1 }),
      ],
    );
    expect(load.week.byModality.run).toBe(5 * 40 + 5 * 20);
  });

  it("caps one session at the configured maximum minutes", () => {
    const marathon = session({ rpe: 5, endedAt: 600 * MINUTE_MS });
    const longRun = session({
      id: "long-run",
      modality: "run",
      rpe: 5,
      endedAt: 30 * MINUTE_MS,
    });
    const load = assess(
      [marathon, longRun],
      [run({ sessionLogId: longRun.id, durationSec: 600 * 60 })],
    );
    expect(load.week.byModality.lift).toBe(5 * 240);
    expect(load.week.byModality.run).toBe(5 * 240);
    expect(load.week.total).toBe(2 * 5 * 240);
  });

  it("ignores unfinished, RPE-less and deleted sessions", () => {
    const load = assess([
      session({ endedAt: null }),
      session({ rpe: null }),
      session({ deletedAt: 1 }),
    ]);
    expect(load.week.total).toBe(0);
    expect(load.week.byModality.lift).toBe(0);
  });

  it("a deleted or unfinished early session doesn't become the first week", () => {
    // The first countable log is 5 weeks back, so the trailing 4 weeks are a
    // baseline — even though an older discarded log exists.
    const load = assess([
      onWeek(8, { deletedAt: 1 }),
      onWeek(7, { endedAt: null }),
      onWeek(7, { rpe: null }),
      ...[5, 4, 3, 2, 1].map((w) => onWeek(w, { rpe: 5 })),
    ]);
    expect(load.average).toBe(300);
  });

  it("buckets sessions into Monday–Sunday weeks by localDate", () => {
    const load = assess([
      session({ localDate: MONDAY }), // Monday
      session({ localDate: addDays(MONDAY, 6) }), // Sunday, same week
      onWeek(1, { localDate: addDays(MONDAY, -1) }), // Sunday, last week
      onWeek(1, { localDate: addDays(MONDAY, -7) }), // Monday, last week
    ]);
    expect(load.week.total).toBe(2 * 5 * 60);
    expect(load.previous[3]!.weekStart).toBe(addDays(MONDAY, -7));
    expect(load.previous[3]!.total).toBe(2 * 5 * 60);
  });

  it("counts weeks with nothing logged as zero in the average", () => {
    const load = assess([
      onWeek(5, { rpe: 5 }), // first logged week, not a baseline
      onWeek(4, { rpe: 5 }), // 300
      onWeek(2, { rpe: 10 }), // 600
      // Weeks -3 and -1 logged nothing.
    ]);
    expect(load.previous.map((w) => w.weekStart)).toEqual([
      addDays(MONDAY, -28),
      addDays(MONDAY, -21),
      addDays(MONDAY, -14),
      addDays(MONDAY, -7),
    ]);
    expect(load.previous.map((w) => w.total)).toEqual([300, 0, 600, 0]);
    expect(load.average).toBe(225);
  });

  it("treats the first logged week as calibration, never a baseline", () => {
    // Four full trailing weeks of data, but the oldest is the first week ever
    // logged: no average, and no warnings even though this week jumps.
    const load = assess(
      [4, 3, 2, 1]
        .map((w) => onWeek(w, { rpe: 5 }))
        .concat([session({ rpe: 10 })]),
    );
    expect(load.average).toBeNull();
    expect(load.warnings).toEqual([]);
  });

  it("warns only when the week is more than 25% above the average", () => {
    // Average 400; exactly +25% (500) is not a warning.
    const sessions = (thisWeekTotal: number) => [
      onWeek(5, { rpe: 5 }),
      ...[4, 3, 2, 1].map((w) =>
        onWeek(w, { rpe: 10, endedAt: 40 * MINUTE_MS }),
      ),
      session({ rpe: 10, endedAt: (thisWeekTotal / 10) * MINUTE_MS }),
    ];
    expect(codes(sessions(500))).toEqual([]);
    const over = assess(sessions(520));
    expect(over.average).toBe(400);
    expect(over.warnings).toEqual([
      {
        code: "above_average",
        text: "This week's load is 30% above your 4-week average.",
      },
    ]);
  });

  it("names the assessed week in the warning when a label is given", () => {
    const sessions = [
      onWeek(5, { rpe: 5 }),
      ...[4, 3, 2, 1].map((w) =>
        onWeek(w, { rpe: 10, endedAt: 40 * MINUTE_MS }),
      ),
      session({ rpe: 10, endedAt: 52 * MINUTE_MS }),
    ];
    const load = assessTrainingLoad({
      weekStart: MONDAY,
      sessions,
      runs: [],
      weekLabel: "Last week's",
    });
    expect(load.warnings).toEqual([
      {
        code: "above_average",
        text: "Last week's load is 30% above your 4-week average.",
      },
    ]);
  });

  it("does not warn on rises of exactly 15%", () => {
    // Week -3 seeds history; -2 → -1 → 0 rise by exactly 15% each step
    // (529 is split over two sessions to stay whole minutes).
    const load = assess([
      onWeek(3, { rpe: 1, endedAt: 10 * MINUTE_MS }),
      onWeek(2, { rpe: 10, endedAt: 40 * MINUTE_MS }), // 400
      onWeek(1, { rpe: 10, endedAt: 46 * MINUTE_MS }), // 460 = +15%
      session({ rpe: 10, endedAt: 52 * MINUTE_MS }), // 520
      session({ rpe: 9, endedAt: 1 * MINUTE_MS }), //   + 9 = 529 = +15%
    ]);
    expect(load.previous.map((w) => w.total)).toEqual([0, 10, 400, 460]);
    expect(load.week.total).toBe(529);
    expect(load.warnings).toEqual([]);
  });

  it("needs two rises in a row, not one", () => {
    const load = assess([
      onWeek(3, { rpe: 1, endedAt: 10 * MINUTE_MS }),
      onWeek(2, { rpe: 10, endedAt: 40 * MINUTE_MS }), // 400
      onWeek(1, { rpe: 10, endedAt: 40 * MINUTE_MS }), // 400, flat
      session({ rpe: 10, endedAt: 50 * MINUTE_MS }), // 500, +25%
    ]);
    expect(load.warnings).toEqual([]);
  });

  it("a zero week breaks the rise streak", () => {
    const load = assess([
      onWeek(3, { rpe: 1, endedAt: 10 * MINUTE_MS }),
      // Week -2 logged nothing.
      onWeek(1, { rpe: 10, endedAt: 40 * MINUTE_MS }),
      session({ rpe: 10, endedAt: 50 * MINUTE_MS }),
    ]);
    expect(load.warnings).toEqual([]);
  });

  it("the first logged week can't start a rise streak", () => {
    // Only weeks -2, -1 and 0 have logs; there's no baseline week before them.
    const load = assess([
      onWeek(2, { rpe: 10, endedAt: 40 * MINUTE_MS }),
      onWeek(1, { rpe: 10, endedAt: 47 * MINUTE_MS }),
      session({ rpe: 10, endedAt: 55 * MINUTE_MS }),
    ]);
    expect(load.warnings).toEqual([]);
  });

  it("warns after two consecutive rises over 15%", () => {
    const load = assess([
      onWeek(3, { rpe: 1, endedAt: 10 * MINUTE_MS }),
      onWeek(2, { rpe: 10, endedAt: 40 * MINUTE_MS }), // 400
      onWeek(1, { rpe: 10, endedAt: 47 * MINUTE_MS }), // 470, +17.5%
      session({ rpe: 10, endedAt: 55 * MINUTE_MS }), // 550, +17%
    ]);
    expect(load.warnings).toEqual([
      {
        code: "rising_weeks",
        text: "Load has risen more than 15% for 2 weeks in a row.",
      },
    ]);
  });

  it("can warn about the average and the streak at once", () => {
    const load = assess([
      onWeek(5, { rpe: 5 }),
      ...[4, 3, 2].map((w) => onWeek(w, { rpe: 10, endedAt: 40 * MINUTE_MS })),
      onWeek(1, { rpe: 10, endedAt: 47 * MINUTE_MS }), // 470, +17.5%
      session({ rpe: 10, endedAt: 55 * MINUTE_MS }), // 550, +17% and +38% over avg
    ]);
    expect(load.warnings.map((w) => w.code)).toEqual([
      "above_average",
      "rising_weeks",
    ]);
  });

  it("honours overridden thresholds", () => {
    const config: EngineConfig["load"] = {
      ...ENGINE_CONFIG.load,
      trailingWeeks: 2,
      aboveAverage: 0.5,
      weeklyRise: 0.1,
      consecutiveRises: 1,
      maxSessionMinutes: 45,
    };
    const load = assess(
      [
        onWeek(3, { rpe: 5, endedAt: 10 * MINUTE_MS }), // first logged week
        onWeek(2, { rpe: 5, endedAt: 20 * MINUTE_MS }), // 100
        onWeek(1, { rpe: 10, endedAt: 40 * MINUTE_MS }), // 400
        session({ rpe: 10, endedAt: 45 * MINUTE_MS }), // 450, +12.5%
      ],
      [],
      config,
    );
    expect(load.previous).toHaveLength(2);
    expect(load.average).toBe(250);
    expect(load.warnings.map((w) => w.code)).toEqual([
      "above_average",
      "rising_weeks",
    ]);
    expect(load.warnings[0]!.text).toContain("2-week average");
    expect(load.warnings[1]!.text).toContain("more than 10% for 1 weeks");

    const capped = assess(
      [session({ rpe: 5, endedAt: 120 * MINUTE_MS })],
      [],
      config,
    );
    expect(capped.week.total).toBe(5 * 45);
  });
});
