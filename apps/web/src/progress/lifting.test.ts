import "fake-indexeddb/auto";
import { e1rmSeries, ENGINE_CONFIG, groupLogs } from "@workout-app/engine";
import { MAIN_LIFTS, newId, weekId, type SetLog } from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { testExercise } from "../library/test-exercise";
import { localDb } from "../sync";
import { HARD_SET_WEEKS, readLiftingProgress } from "./lifting";

const TODAY = "2026-11-11";
const press = testExercise({
  name: "Dumbbell Press",
  equipment: ["dumbbell"],
  primaryMuscles: ["chest"],
});
const pullUp = testExercise({
  name: "Pull-up",
  equipment: ["bodyweight"],
  primaryMuscles: ["lats"],
});
const plank = testExercise({
  name: "Plank",
  sourceId: "Plank",
  equipment: ["bodyweight"],
  primaryMuscles: ["abdominals"],
});

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.rows("exercise").bulkPut([press, pullUp, plank]);
});

/** Saves one finished lift session on `date` with these sets. */
async function session(
  date: string,
  sets: (Partial<SetLog> & { exerciseId: string })[],
  plannedSessionId: string | null = null,
) {
  const log = rows.log({ localDate: date, plannedSessionId });
  await localDb.rows("session_log").put(log);
  await localDb
    .rows("set_log")
    .bulkPut(sets.map((s, index) => rows.set(log, { index, ...s })));
  return log;
}

const read = () => readLiftingProgress(localDb, TODAY);
const lift = async (id: string) =>
  (await read()).lifts.find((l) => l.exerciseId === id)!;

describe("readLiftingProgress", () => {
  it("is empty with nothing logged", async () => {
    expect(await read()).toMatchObject({ lifts: [], weeks: [], muscles: [] });
  });

  it("estimates e1RM once per day trained, from hard sets only", async () => {
    const id = press.id;
    await session("2026-11-02", [
      { exerciseId: id, loadValue: 100, reps: 3, isWarmup: true, rir: 0 },
      { exerciseId: id, loadValue: 60, reps: 6, rir: 0 },
    ]);
    const { e1rm, bestSet, records } = await lift(id);
    // Epley: 60 × (1 + 6/30).
    expect(e1rm).toEqual([{ date: "2026-11-02", value: 72 }]);
    expect(bestSet).toMatchObject({ loadValue: 60, reps: 6, e1rm: 72 });
    expect(records).toHaveLength(1);
  });

  it("uses planned targets, so outgrowing a load raises the estimate", async () => {
    const id = press.id;
    await session("2026-11-02", [
      { exerciseId: id, loadValue: 60, reps: 6, rir: 0 },
    ]);
    const planned = newId();
    const item = {
      id: newId(),
      userId: 1,
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
      serverSeq: 1,
      plannedSessionId: planned,
      position: 0,
      kind: "exercise" as const,
      exerciseId: id,
      reasons: [],
      targets: {
        sets: 1,
        repMin: 6,
        repMax: 8,
        targetRir: 2,
        load: { value: 50, unit: "lb" },
        band: null,
      },
    };
    await localDb.rows("planned_item").put(item);
    // Every set at the top, not to failure, on a date past calibration.
    await session(
      "2026-11-23",
      [{ exerciseId: id, loadValue: 50, reps: 8, rir: 1 }],
      planned,
    );
    const { e1rm } = await readLiftingProgress(localDb, "2026-11-25").then(
      (p) => p.lifts[0]!,
    );
    expect(e1rm.at(-1)!.value).toBeCloseTo(72 * 1.03);

    // The same logs without targets leave the estimate alone, which is why
    // the chart doesn't just replay the logs.
    const bare = groupLogs({
      sessions: await localDb.rows("session_log").toArray(),
      sets: await localDb.rows("set_log").toArray(),
      runs: [],
      ascents: [],
    }).lift;
    expect(
      e1rmSeries(null, null, bare, ENGINE_CONFIG.lift).at(-1)!.e1rm.value,
    ).toBeCloseTo(72);

    // In a deload week the same session doesn't raise it either.
    await localDb.rows("week").put({
      id: weekId("2026-11-23"),
      userId: 1,
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
      serverSeq: 1,
      blockId: newId(),
      startDate: "2026-11-23",
      type: "deload",
    } as never);
    const deloaded = await readLiftingProgress(localDb, "2026-11-25");
    expect(deloaded.lifts[0]!.e1rm.at(-1)!.value).toBeCloseTo(72);
  });

  it("starts the series at the setup estimate and converts to the settings unit", async () => {
    const main = MAIN_LIFTS[1]!.exerciseId;
    await localDb.rows("settings").put({
      ...(await import("../settings/settings").then((s) => s.readSettings())),
      id: (await import("@workout-app/shared")).SETTINGS_ID,
      userId: 1,
      createdAt: 0,
      deletedAt: null,
      serverSeq: 1,
      weightUnit: "kg",
      timezone: "UTC",
      onboarding: {
        completedAt: Date.parse("2026-11-01T12:00:00Z"),
        lifts: [
          {
            exerciseId: main,
            load: { value: 60, unit: "lb" },
            reps: 6,
            rir: 0,
          },
        ],
        run: null,
        climb: null,
      },
    });
    const progress = await read();
    expect(progress.unit).toBe("kg");
    const [first] = progress.lifts;
    expect(first!.e1rm).toHaveLength(1);
    expect(first!.e1rm[0]!.date).toBe("2026-11-01");
    expect(first!.e1rm[0]!.value).toBeCloseTo(72 * 0.45359237, 3);
    expect(first!.records).toEqual([]);
  });

  it("keeps only records no other set matches in load and reps, first date kept", async () => {
    const id = press.id;
    const first = await session("2026-11-02", [
      { exerciseId: id, loadValue: 50, reps: 10 },
      { exerciseId: id, loadValue: 60, reps: 8 },
      { exerciseId: id, loadValue: 40, reps: 9 }, // beaten by 50 × 10
    ]);
    const second = await session("2026-11-09", [
      { exerciseId: id, loadValue: 60, reps: 8 }, // a repeat
      { exerciseId: id, loadValue: 70, reps: 3 },
    ]);
    expect(
      (await lift(id)).records.map((r) => [
        r.loadValue,
        r.reps,
        r.date,
        r.logId,
      ]),
    ).toEqual([
      [70, 3, "2026-11-09", second.id],
      [60, 8, "2026-11-02", first.id],
      [50, 10, "2026-11-02", first.id],
    ]);
  });

  it("goes by session date, not row id", async () => {
    const id = press.id;
    const late = "ffffffff-ffff-7fff-bfff-ffffffffffff";
    const early = "00000000-0000-7000-8000-000000000000";
    await session("2026-11-09", [
      { id: early, exerciseId: id, loadValue: 60, reps: 6 },
    ]);
    await session("2026-10-26", [
      { id: late, exerciseId: id, loadValue: 60, reps: 6 },
    ]);
    const { weeks, lifts } = await read();
    expect(weeks[0]).toBe("2026-10-26");
    expect(lifts[0]!.bestSet).toMatchObject({ date: "2026-10-26" });
    expect(lifts[0]!.records).toMatchObject([{ date: "2026-10-26" }]);
  });

  it("leaves sets over 12 reps out of the best set", async () => {
    await session("2026-11-02", [
      { exerciseId: press.id, loadValue: 40, reps: 20 },
      { exerciseId: press.id, loadValue: 40, reps: 10 },
    ]);
    expect((await lift(press.id)).bestSet).toMatchObject({ reps: 10 });
  });

  it("gives no estimate for bodyweight moves and timed holds, only records", async () => {
    await session("2026-11-02", [
      { exerciseId: pullUp.id, loadValue: 25, reps: 5, rir: 0 },
      { exerciseId: pullUp.id, loadValue: null, loadUnit: null, reps: 9 },
      { exerciseId: plank.id, loadValue: null, loadUnit: null, reps: 45 },
    ]);
    const chin = await lift(pullUp.id);
    expect(chin).toMatchObject({ e1rm: [], bestSet: null, bodyweight: true });
    expect(chin.records.map((r) => [r.loadValue, r.reps])).toEqual([
      [25, 5],
      [null, 9],
    ]);
    expect(await lift(plank.id)).toMatchObject({ e1rm: [], timed: true });
  });

  it("counts weekly hard sets per muscle, warm-ups and deleted sets left out", async () => {
    await session("2026-10-26", [{ exerciseId: press.id }]);
    await session("2026-11-09", [
      { exerciseId: press.id },
      { exerciseId: press.id },
      { exerciseId: press.id, isWarmup: true },
      { exerciseId: press.id, deletedAt: 1 },
      { exerciseId: pullUp.id },
    ]);
    const { weeks, muscles, cap } = await read();
    expect(weeks).toEqual(["2026-10-26", "2026-11-02", "2026-11-09"]);
    expect(muscles).toEqual([
      { muscle: "chest", hardSets: [1, 0, 2] },
      { muscle: "lats", hardSets: [0, 0, 1] },
    ]);
    expect(cap).toBe(20);
  });

  it("shows at most the last 12 weeks of a long history", async () => {
    await session("2025-11-03", [{ exerciseId: press.id }]);
    await session("2026-11-09", [{ exerciseId: press.id }]);
    const { weeks, muscles, lifts } = await read();
    expect(weeks).toHaveLength(HARD_SET_WEEKS);
    expect(weeks.at(-1)).toBe("2026-11-09");
    expect(muscles[0]!.hardSets.reduce((a, b) => a + b)).toBe(1);
    // The e1RM chart and records still cover everything.
    expect(lifts[0]!.e1rm).toHaveLength(2);
  });
});
