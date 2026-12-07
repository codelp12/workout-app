import { addDays } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import {
  formatDuration,
  raceBlocks,
  raceWarnings,
  raceWeekAt,
  type RaceGoal,
} from "./race.js";
import { vdotFromRace } from "./vdot.js";

const config = ENGINE_CONFIG.run;
const START = "2026-11-02";
const week = (i: number) => addDays(START, 7 * i);
const half: RaceGoal = {
  name: "Spring Half",
  date: addDays(week(13), 6),
  distanceValue: 21.0975,
  distanceUnit: "km",
  startDate: START,
};
const at = (race: RaceGoal, i: number) =>
  raceWeekAt(race, week(i), config, ENGINE_CONFIG.calendar.blockWeeks);

describe("raceBlocks", () => {
  it.each([
    [12, [4, 4, 4]],
    [7, [3, 4]],
    [13, [5, 4, 4]],
    [6, [6]],
    [2, [2]],
    [0, []],
  ])("lays %i weeks back from the taper as %j", (weeks, blocks) => {
    expect(raceBlocks(weeks, 4)).toEqual(blocks);
  });
});

describe("raceWeekAt", () => {
  it("builds base, build, specific and a 2-week taper back from a half", () => {
    const weeks = Array.from({ length: 15 }, (_, i) => at(half, i)!);
    expect(weeks.map((w) => w.phase)).toEqual([
      ...Array<string>(4).fill("base"),
      ...Array<string>(4).fill("build"),
      ...Array<string>(4).fill("specific"),
      "taper",
      "taper",
      "recovery",
    ]);
    expect(
      weeks.flatMap((w, i) => (w.weekType === "deload" ? [i] : [])),
    ).toEqual([3, 7, 11, 14]);
    expect(weeks.map((w) => w.taperCut).slice(11)).toEqual([
      null,
      0.25,
      0.4,
      null,
    ]);
    expect(weeks.map((w) => w.weeksToRace).slice(12)).toEqual([1, 0, -1]);
    expect(weeks[12]!.block).toMatchObject({
      startDate: week(12),
      weekCount: 2,
    });
  });

  it("gives extra weeks to base and a 1-week taper to a 5K", () => {
    const fiveK: RaceGoal = {
      ...half,
      distanceValue: 5,
      date: addDays(week(10), 2),
    };
    const phases = Array.from({ length: 11 }, (_, i) => at(fiveK, i)!.phase);
    expect(phases).toEqual([
      ...Array<string>(4).fill("base"),
      ...Array<string>(3).fill("build"),
      ...Array<string>(3).fill("specific"),
      "taper",
    ]);
    expect(at(fiveK, 10)!.taperCut).toBe(0.4);
  });

  it("is off before the start, after recovery and without a start date", () => {
    expect(at(half, -1)).toBeNull();
    expect(at(half, 15)).toBeNull();
    expect(at({ ...half, startDate: undefined }, 0)).toBeNull();
    expect(raceWeekAt(null, START, config, 4)).toBeNull();
  });
});

describe("raceWarnings", () => {
  const codes = (race: RaceGoal, vdot: number | null, from = START) =>
    raceWarnings(race, vdot, from, config).map((r) => r.code);

  it("warns when the lead time is under the distance's minimum", () => {
    expect(codes(half, 40)).toEqual([]);
    expect(codes(half, 40, week(3))).toEqual(["race_short_lead"]);
    // A 15 km race uses the half's 12 weeks.
    expect(codes({ ...half, distanceValue: 15 }, 40, week(3))).toEqual([
      "race_short_lead",
    ]);
    expect(
      codes({ ...half, distanceValue: 50, date: addDays(week(14), 6) }, 40),
    ).toEqual(["race_short_lead"]);
  });

  it("warns when the target needs more than 1 VDOT point per 4 weeks", () => {
    // 14 weeks from VDOT 40 allow about 43.5.
    const timeFor = (vdot: number) => {
      let sec = 3 * 3600;
      while (vdotFromRace(21097.5, sec) < vdot) sec -= 1;
      return sec;
    };
    expect(codes({ ...half, targetSec: timeFor(43) }, 40)).toEqual([]);
    expect(codes({ ...half, targetSec: timeFor(44) }, 40)).toEqual([
      "race_target_unrealistic",
    ]);
    expect(codes({ ...half, targetSec: timeFor(44) }, null)).toEqual([]);
  });
});

it("formats durations", () => {
  expect(formatDuration(1 * 3600 + 45 * 60)).toBe("1:45:00");
  expect(formatDuration(24 * 60 + 30)).toBe("24:30");
});
