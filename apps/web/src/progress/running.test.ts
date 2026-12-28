import "fake-indexeddb/auto";
import { vdotFromRace } from "@workout-app/engine";
import {
  defaultSettings,
  type EntityRow,
  type RunLog,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { localDb } from "../sync";
import { readRunningProgress } from "./running";

const TODAY = "2026-11-11";

const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const settings = (
  fields: Partial<EntityRow<"settings">> = {},
): EntityRow<"settings"> => ({
  ...defaultSettings("UTC", 0),
  ...sync,
  ...fields,
});

/** Saves one finished run session on `date` with these run rows. */
async function session(date: string, runs: Partial<RunLog>[] = [{}]) {
  const log = rows.log({ localDate: date, modality: "run" });
  await localDb.rows("session_log").put(log);
  await localDb
    .rows("run_log")
    .bulkPut(runs.map((r, i) => rows.run(log, { updatedAt: i, ...r })));
  return log;
}

const read = (today = TODAY) => readRunningProgress(localDb, today);

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.rows("settings").put(settings());
});

describe("readRunningProgress", () => {
  it("has nothing with no logs and no setup run", async () => {
    const progress = await read();
    expect(progress.hasRuns).toBe(false);
    expect(progress).toMatchObject({
      weeks: [],
      volume: [],
      paces: [],
      vdot: [],
      current: null,
    });
  });

  it("sums distance per week, converting kilometres into the settings unit", async () => {
    await session("2026-11-09", [
      { distanceValue: 10, distanceUnit: "km", durationSec: 3600 },
    ]);
    await session("2026-11-10", [
      { distanceValue: 3, distanceUnit: "mi", durationSec: 1800 },
    ]);
    const progress = await read();
    expect(progress.weeks).toEqual(["2026-11-09"]);
    expect(progress.volume[0]!).toBeCloseTo(10 / 1.609344 + 3, 6);
  });

  it("counts each run once through its latest run_log, and ignores tombstones", async () => {
    // Re-logging a run adds a newer row; only the newest counts.
    await session("2026-11-09", [
      { distanceValue: 2, updatedAt: 1 },
      { distanceValue: 5, updatedAt: 2 },
    ]);
    const gone = await session("2026-11-10", [{ distanceValue: 7 }]);
    await localDb.rows("session_log").update(gone.id, { deletedAt: 1 });
    const dead = rows.log({
      localDate: "2026-11-10",
      modality: "run",
      deletedAt: 1,
    });
    await localDb.rows("session_log").put(dead);
    await localDb.rows("run_log").put(rows.run(dead, { distanceValue: 9 }));

    const progress = await read();
    expect(progress.volume[0]!).toBeCloseTo(5, 6);
  });

  it("ignores sessions dated after today and sessions still running", async () => {
    await session("2026-11-20", [{ distanceValue: 5 }]);
    const progress = await read();
    expect(progress.hasRuns).toBe(false);
    expect(progress.volume).toEqual([]);
  });

  it("excludes cross-training from volume and pace", async () => {
    await session("2026-11-09", [
      { workoutType: "cross_train", distanceValue: 10, durationSec: 3600 },
    ]);
    await session("2026-11-10", [
      { workoutType: "easy", distanceValue: 4, durationSec: 2000 },
    ]);
    const progress = await read();
    expect(progress.volume[0]!).toBeCloseTo(4, 6);
    expect(progress.paces.map((p) => p.type)).toEqual(["easy"]);
  });

  it("paces one point per day: total time over total distance", async () => {
    // 2 mi in 1200 s and 4 mi in 2100 s the same day: 550 s/mi.
    await session("2026-11-09", [
      { workoutType: "easy", distanceValue: 2, durationSec: 1200 },
    ]);
    await session("2026-11-09", [
      { workoutType: "easy", distanceValue: 4, durationSec: 2100 },
    ]);
    const progress = await read();
    const easy = progress.paces.find((p) => p.type === "easy")!;
    expect(easy.points).toHaveLength(1);
    expect(easy.points[0]!.value).toBeCloseTo(3300 / 6, 6);
  });

  it("reads a VDOT point from the setup run, dated by onboarding when undated", async () => {
    await localDb.rows("settings").put(
      settings({
        timezone: "UTC",
        onboarding: {
          completedAt: Date.parse("2026-10-20T12:00:00Z"),
          lifts: [],
          run: {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 1200,
            rpe: 9,
            weeklyDistance: 30,
          },
          climb: null,
        },
      }),
    );
    const progress = await read();
    expect(progress.vdot).toHaveLength(1);
    expect(progress.vdot[0]).toMatchObject({ date: "2026-10-20" });
    expect(progress.vdot[0]!.value).toBeCloseTo(49.8, 1);
    expect(progress.current).toMatchObject({ source: "setup", date: null });
  });

  it("adds a chart point per time trial, and the last point is current", async () => {
    await localDb.rows("settings").put(
      settings({
        onboarding: {
          completedAt: Date.parse("2026-10-20T12:00:00Z"),
          lifts: [],
          run: {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 1200,
            rpe: 9,
            weeklyDistance: 30,
            date: "2026-10-15",
          },
          climb: null,
        },
      }),
    );
    await session("2026-11-05", [
      {
        workoutType: "time_trial",
        distanceValue: 5,
        distanceUnit: "km",
        durationSec: 1170,
      },
    ]);
    const progress = await read();
    expect(progress.vdot.map((p) => p.date)).toEqual([
      "2026-10-15",
      "2026-11-05",
    ]);
    expect(progress.vdot[1]!.value).toBeCloseTo(vdotFromRace(5000, 1170), 6);
    expect(progress.vdot.at(-1)!.value).toBeCloseTo(progress.current!.value, 6);
    expect(progress.current).toMatchObject({
      source: "time_trial",
      date: "2026-11-05",
    });
  });

  it("omits a setup point dated after the first logged point", async () => {
    await localDb.rows("settings").put(
      settings({
        onboarding: {
          completedAt: Date.parse("2026-11-10T12:00:00Z"),
          lifts: [],
          run: {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 1200,
            rpe: 9,
            weeklyDistance: 30,
            // Dated after the logged time trial: superseded.
            date: "2026-11-08",
          },
          climb: null,
        },
      }),
    );
    await session("2026-11-05", [
      {
        workoutType: "time_trial",
        distanceValue: 5,
        distanceUnit: "km",
        durationSec: 1170,
      },
    ]);
    const progress = await read();
    expect(progress.vdot.map((p) => p.date)).toEqual(["2026-11-05"]);
    expect(progress.vdot.at(-1)!.value).toBeCloseTo(progress.current!.value, 6);
  });

  it("keeps a run logged while its session is open out of VDOT twice", async () => {
    // A session re-logged once still feeds groupLogs exactly one run.
    await session("2026-11-09", [
      {
        workoutType: "time_trial",
        distanceValue: 5,
        distanceUnit: "km",
        durationSec: 1500,
        updatedAt: 1,
      },
      {
        workoutType: "time_trial",
        distanceValue: 5,
        distanceUnit: "km",
        durationSec: 1400,
        updatedAt: 2,
      },
    ]);
    const progress = await read();
    expect(progress.vdot).toHaveLength(1);
    expect(progress.current!.value).toBeCloseTo(vdotFromRace(5000, 1400), 6);
  });

  it("trims the volume chart to the last 12 weeks of counted distance", async () => {
    for (const date of ["2026-08-03", "2026-11-09"]) {
      await session(date, [{ distanceValue: 3, durationSec: 1500 }]);
    }
    const progress = await read();
    expect(progress.weeks).toHaveLength(12);
    expect(progress.weeks[0]).toBe("2026-08-24");
    expect(progress.volume[0]).toBe(0);
    expect(progress.volume.at(-1)).toBeCloseTo(3, 6);
  });
});
