import "fake-indexeddb/auto";
import type { Modality, SessionLog } from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { localDb } from "../sync";
import { readConsistency } from "./consistency";

const TODAY = "2026-11-11"; // a Wednesday

const session = (fields: Partial<SessionLog> = {}) => rows.log(fields);

const seed = (logs: SessionLog[]) => localDb.rows("session_log").bulkPut(logs);

const read = (today = TODAY, modality: Modality | null = null) =>
  readConsistency(localDb, today, modality);

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
});

describe("readConsistency", () => {
  it("is null with nothing finished", async () => {
    expect(await read()).toBeNull();
  });

  it("counts finished sessions only: not open or tombstoned ones", async () => {
    await seed([
      session({ localDate: "2026-11-09", modality: "lift" }),
      // Still running: no endedAt.
      session({ localDate: "2026-11-09", modality: "run", endedAt: null }),
      session({
        localDate: "2026-11-09",
        modality: "climb",
        deletedAt: 1,
      }),
      // After today: never counted.
      session({ localDate: "2026-11-20", modality: "mobility" }),
    ]);
    const progress = (await read())!;
    expect(progress.sessions).toBe(1);
    expect(progress.days).toBe(1);
    const mon = progress.weeks.at(-1)![0]!;
    expect(mon.modalities).toEqual(["lift"]);
  });

  it("puts one chip per modality on a day, and counts the sessions", async () => {
    await seed([
      session({ localDate: "2026-11-09", modality: "lift" }),
      session({ localDate: "2026-11-09", modality: "lift" }),
      session({ localDate: "2026-11-09", modality: "run" }),
      session({ localDate: "2026-11-11", modality: "climb" }),
    ]);
    const progress = (await read())!;
    expect(progress.sessions).toBe(4);
    expect(progress.days).toBe(2);
    const mon = progress.weeks.at(-1)![0]!;
    expect(mon.modalities).toEqual(["lift", "run"]);
    expect(mon.sessions).toBe(3);
    expect(mon.counts).toEqual({ lift: 2, run: 1 });
  });

  it("starts at the first finished week and ends with the current one", async () => {
    await seed([session({ localDate: "2026-10-26" })]);
    const progress = (await read())!;
    expect(progress.weeks.map((w) => w[0]!.date)).toEqual([
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
    ]);
    // Each row runs Monday through Sunday.
    expect(progress.weeks[2]!.map((d) => d.date)).toEqual([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-14",
      "2026-11-15",
    ]);
    expect(progress.weeks[2]![3]!.future).toBe(true);
    expect(progress.weeks[2]![2]!.future).toBe(false);
  });

  it("caps at 12 weeks", async () => {
    await seed([session({ localDate: "2026-07-01" })]);
    const progress = (await read())!;
    expect(progress.weeks).toHaveLength(12);
    expect(progress.weeks[0]![0]!.date).toBe("2026-08-24");
    // The out-of-range session doesn't count in the summary.
    expect(progress.sessions).toBe(0);
    expect(progress.days).toBe(0);
  });

  it("counts only the filtered modality", async () => {
    await seed([
      session({ localDate: "2026-11-09", modality: "lift" }),
      session({ localDate: "2026-11-10", modality: "run" }),
    ]);
    const runs = (await read(TODAY, "run"))!;
    expect(runs.sessions).toBe(1);
    expect(runs.weeks.at(-1)![1]!.modalities).toEqual(["run"]);
    expect(runs.weeks.at(-1)![0]!.modalities).toEqual([]);
    // The calendar still starts at the modality's own first week.
    expect(runs.weeks[0]![0]!.date).toBe("2026-11-09");
  });

  it("starts at the modality's first week even with earlier other sessions", async () => {
    await seed([
      session({ localDate: "2026-09-07", modality: "lift" }),
      session({ localDate: "2026-11-09", modality: "run" }),
    ]);
    const progress = (await read(TODAY, "lift"))!;
    expect(progress.weeks).toHaveLength(10);
  });
});
