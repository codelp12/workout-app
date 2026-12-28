import "fake-indexeddb/auto";
import type { Ascent } from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { localDb } from "../sync";
import { inPyramidRange, readClimbingProgress } from "./climbing";

const TODAY = "2026-11-11";

/** Saves one finished climb session on `date` with these ascents. */
async function session(date: string, ascents: Partial<Ascent>[] = [{}]) {
  const log = rows.log({ localDate: date, modality: "climb" });
  await localDb.rows("session_log").put(log);
  await localDb.rows("ascent").bulkPut(ascents.map((a) => rows.ascent(log, a)));
  return log;
}

const read = (today = TODAY) => readClimbingProgress(localDb, today);
const scale = async (discipline: "boulder" | "route", today = TODAY) =>
  (await read(today)).scales.find((s) => s.discipline === discipline);

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
});

describe("readClimbingProgress", () => {
  it("is empty with nothing logged", async () => {
    expect((await read()).scales).toEqual([]);
  });

  it("is empty with attempts only — only sends count", async () => {
    await session("2026-11-09", [{ grade: "V5", style: "attempt" }]);
    expect((await read()).scales).toEqual([]);
  });

  it("keeps the V-scale and YDS in separate scales", async () => {
    await session("2026-11-09", [
      { grade: "V4", style: "send" },
      { grade: "5.11a", style: "flash" },
    ]);
    const progress = await read();
    expect(progress.scales.map((s) => s.discipline)).toEqual([
      "boulder",
      "route",
    ]);
    expect(progress.scales[0]!.ascents.map((a) => a.grade)).toEqual(["V4"]);
    expect(progress.scales[1]!.ascents.map((a) => a.grade)).toEqual(["5.11a"]);
  });

  it("lists the first send of each grade, hardest first, at most 5", async () => {
    await session("2026-11-02", [
      { grade: "V2", style: "send" },
      { grade: "V4", style: "send" },
      { grade: "V5", style: "flash" },
      { grade: "V6", style: "send" },
      { grade: "V7", style: "send" },
      { grade: "V8", style: "send" },
    ]);
    // A later send of the same grade doesn't replace the first.
    await session("2026-11-09", [{ grade: "V4", style: "onsight" }]);
    const boulder = (await scale("boulder"))!;
    expect(boulder.hardest.map((h) => h.grade)).toEqual([
      "V8",
      "V7",
      "V6",
      "V5",
      "V4",
    ]);
    expect(boulder.hardest.at(-1)).toMatchObject({
      grade: "V4",
      style: "send",
      date: "2026-11-02",
    });
  });

  it("prefers onsight over flash over send for the same grade and day", async () => {
    await session("2026-11-09", [
      { grade: "V4", style: "send" },
      { grade: "V4", style: "onsight" },
      { grade: "V4", style: "flash" },
    ]);
    const boulder = (await scale("boulder"))!;
    expect(boulder.hardest).toHaveLength(1);
    expect(boulder.hardest[0]!.style).toBe("onsight");
  });

  it("links a hardest row to the session that sent it", async () => {
    const first = await session("2026-11-02", [{ grade: "V4", style: "send" }]);
    await session("2026-11-09", [{ grade: "V4", style: "send" }]);
    const boulder = (await scale("boulder"))!;
    expect(boulder.hardest[0]!.logId).toBe(first.id);
  });

  it("keeps every ascent so the component can window the pyramid", async () => {
    // 27 days ago is inside the 28-day window; 28 is not.
    await session("2026-10-15", [{ grade: "V3", style: "send" }]);
    await session("2026-10-14", [{ grade: "V4", style: "send" }]);
    const boulder = (await scale("boulder"))!;
    expect(boulder.ascents).toHaveLength(2);
    expect(boulder.hardest.map((h) => h.grade)).toEqual(["V4", "V3"]);
    const ranged = inPyramidRange(boulder.ascents, 28, TODAY);
    expect(ranged.map((a) => a.grade)).toEqual(["V3"]);
  });

  it("ignores tombstoned sessions and ascents, and future dates", async () => {
    const gone = await session("2026-11-09", [{ grade: "V9", style: "send" }]);
    await localDb.rows("session_log").update(gone.id, { deletedAt: 1 });
    const dead = await session("2026-11-09", [{ grade: "V8", style: "send" }]);
    await localDb
      .rows("ascent")
      .update(
        (await localDb.rows("ascent").toArray()).find(
          (a) => a.sessionLogId === dead.id,
        )!.id,
        { deletedAt: 1 },
      );
    await session("2026-11-20", [{ grade: "V10", style: "send" }]);
    expect((await read()).scales).toEqual([]);
  });
});
