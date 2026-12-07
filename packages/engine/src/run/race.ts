import {
  addDays,
  daysBetween,
  weekStartOf,
  type Goals,
  type WeekType,
} from "@workout-app/shared";
import type { Run } from "../config.js";
import type { Reason } from "../types.js";
import { toDistanceUnit } from "../units.js";
import { vdotFromRace } from "./vdot.js";

export type RaceGoal = NonNullable<Goals["race"]>;

export type RacePhase = "base" | "build" | "specific" | "taper" | "recovery";

/** One week of race mode (SPEC §5.2 Race mode), which owns the calendar. */
export type RaceWeek = {
  race: RaceGoal;
  metres: number;
  phase: RacePhase;
  weekType: WeekType;
  /** The block on the race calendar this week sits in. */
  block: { startDate: string; index: number; weekCount: number; name: string };
  /** Weeks until race week; 0 in race week, -1 in the recovery week. */
  weeksToRace: number;
  /** The taper's volume cut this week, or null outside the taper. */
  taperCut: number | null;
};

export const raceMetres = (race: RaceGoal) =>
  toDistanceUnit({ value: race.distanceValue, unit: race.distanceUnit }, "km") *
  1000;

const isShort = (metres: number, config: Run) =>
  metres <= config.race.shortMaxMetres + 1;

/** Weeks from `from`'s week through race week, counting both. */
export const raceLeadWeeks = (race: RaceGoal, from: string) =>
  Math.floor(daysBetween(weekStartOf(from), weekStartOf(race.date)) / 7) + 1;

/**
 * Splits `weeks` into blocks of `size` laid back from their end, so every
 * block's deload falls just before the taper. Leftover weeks make a shorter
 * first block, or join the first one when fewer than 3 (blocks run 3–6 weeks).
 */
export function raceBlocks(weeks: number, size: number): number[] {
  if (weeks <= 0) return [];
  const full = Math.floor(weeks / size);
  const rest = weeks % size;
  const blocks: number[] = Array.from({ length: full }, () => size);
  if (rest === 0) return blocks;
  if (rest >= 3 || full === 0) return [rest, ...blocks];
  blocks[0]! += rest;
  return blocks;
}

const weekTypeAt = (index: number, weekCount: number): WeekType =>
  weekCount > 1 && index === weekCount - 1 ? "deload" : "loading";

/**
 * Where `weekStart` falls in race mode, or null when race mode isn't active
 * that week. Phases count back from race day: the taper (1 week up to 10K,
 * else 2), then base, build and specific in about equal thirds, extra weeks
 * to base. The week after the race is a recovery deload.
 */
export function raceWeekAt(
  race: RaceGoal | null | undefined,
  weekStart: string,
  config: Run,
  blockWeeks: number,
): RaceWeek | null {
  if (!race?.startDate) return null;
  const start = weekStartOf(race.startDate);
  const raceWeek = weekStartOf(race.date);
  if (start > raceWeek) return null;
  const index = Math.floor(daysBetween(start, weekStartOf(weekStart)) / 7);
  const lead = raceLeadWeeks(race, start);
  if (index < 0 || index > lead) return null;
  const metres = raceMetres(race);
  const name = race.name.trim() || "Race";
  const base = { race, metres, weeksToRace: lead - 1 - index };
  if (index === lead) {
    return {
      ...base,
      phase: "recovery",
      weekType: "deload",
      block: {
        startDate: addDays(raceWeek, 7),
        index: 0,
        weekCount: 1,
        name: `${name}: recovery`,
      },
      taperCut: null,
    };
  }
  const { taperWeeks, taperCut } = config.race;
  const taper = Math.min(
    lead,
    isShort(metres, config) ? taperWeeks.short : taperWeeks.long,
  );
  const preTaper = lead - taper;
  if (index >= preTaper) {
    const inTaper = index - preTaper;
    return {
      ...base,
      phase: "taper",
      weekType: "taper",
      block: {
        startDate: addDays(start, 7 * preTaper),
        index: inTaper,
        weekCount: taper,
        name: `${name}: taper`,
      },
      taperCut: index === lead - 1 ? taperCut.raceWeek : taperCut.before,
    };
  }
  const third = Math.floor(preTaper / 3);
  const baseWeeks = preTaper - 2 * third;
  const phase: RacePhase =
    index < baseWeeks
      ? "base"
      : index < baseWeeks + third
        ? "build"
        : "specific";
  let blockStart = 0;
  for (const weekCount of raceBlocks(preTaper, blockWeeks)) {
    if (index < blockStart + weekCount) {
      const at = index - blockStart;
      return {
        ...base,
        phase,
        weekType: weekTypeAt(at, weekCount),
        block: {
          startDate: addDays(start, 7 * blockStart),
          index: at,
          weekCount,
          name,
        },
        taperCut: null,
      };
    }
    blockStart += weekCount;
  }
  return null;
}

/** `1:45:00` or `24:30`, from seconds. */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/**
 * Warnings for a race goal (SPEC §5.2): lead time under the minimum for the
 * distance, or a target time that needs more VDOT than the lead time allows.
 * `from` is the first week of training for it.
 */
export function raceWarnings(
  race: RaceGoal,
  vdot: number | null,
  from: string,
  config: Run,
): Reason[] {
  const { minWeeks, weeksPerVdot } = config.race;
  const metres = raceMetres(race);
  const lead = Math.max(0, raceLeadWeeks(race, from));
  const warnings: Reason[] = [];
  const standard =
    minWeeks.find((m) => metres <= m.metres + 1) ?? minWeeks.at(-1);
  if (standard && lead < standard.weeks) {
    warnings.push({
      code: "race_short_lead",
      text: `Only ${lead} ${lead === 1 ? "week" : "weeks"} to train; ${standard.weeks} is the least for this distance.`,
    });
  }
  if (race.targetSec !== undefined && vdot !== null) {
    const needed = vdotFromRace(metres, race.targetSec);
    const allowed = vdot + lead / weeksPerVdot;
    if (needed > allowed + 1e-9) {
      warnings.push({
        code: "race_target_unrealistic",
        text: `${formatDuration(race.targetSec)} needs VDOT ${needed.toFixed(1)}. From ${vdot.toFixed(1)}, ${lead} weeks usually allow about ${allowed.toFixed(1)}.`,
      });
    }
  }
  return warnings;
}

const PHASE_TEXT: Record<RacePhase, string> = {
  base: "Base phase: threshold runs build aerobic strength.",
  build: "Build phase: threshold and interval weeks alternate.",
  specific: "Race-specific phase.",
  taper: "Taper: less running, same intensity.",
  recovery: "Recovery week after the race.",
};

/** The race-mode reason every run carries this week. */
export function racePhaseReason(week: RaceWeek): Reason {
  const name = week.race.name.trim() || "the race";
  const until =
    week.weeksToRace > 0
      ? ` ${week.weeksToRace} ${week.weeksToRace === 1 ? "week" : "weeks"} to ${name} on ${week.race.date}.`
      : week.weeksToRace === 0
        ? ` Race week: ${name} on ${week.race.date}.`
        : "";
  return {
    code: `race_${week.phase}`,
    text: `${PHASE_TEXT[week.phase]}${until}`,
  };
}
