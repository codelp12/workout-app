import {
  addDays,
  MODALITIES,
  type DistanceUnit,
  type Goals,
  type Modality,
  type WeekType,
} from "@workout-app/shared";
import type { EngineConfig } from "./config.js";
import { raceWeekAt } from "./run/race.js";
import type { RunSessionLog } from "./stubs/run.js";
import { toDistanceUnit } from "./units.js";

// The weekly review's pieces (SPEC §5.5): compliance against the plan, the
// running week-on-week comparison and the countdown to the next deload.

export type ComplianceSession = {
  modality: Modality;
  /** Where the session sits in the reviewed week. */
  date: string;
  /** The date a finished log covers it, or null while it isn't done. */
  doneOn: string | null;
  skipped: boolean;
};

export type ModalityCompliance = {
  planned: number;
  done: number;
  /** Planned sessions skipped or dropped from the plan. */
  dropped: number;
  /** Finished sessions logged that weren't planned. */
  extra: number;
};

export type WeekCompliance = Record<Modality, ModalityCompliance>;

/**
 * Done versus planned for the reviewed week, per modality (SPEC §5.5). A
 * session before `from` (the partial first week) that was never done doesn't
 * count at all; a skipped one counts only as dropped — matching the debrief,
 * which leaves skipped sessions out of the plan. Everything else is planned,
 * and done when a finished log covers it.
 */
export function weekCompliance(input: {
  sessions: readonly ComplianceSession[];
  extras: readonly { modality: Modality }[];
  from: string | null;
}): WeekCompliance {
  const compliance = Object.fromEntries(
    MODALITIES.map((m) => [m, { planned: 0, done: 0, dropped: 0, extra: 0 }]),
  ) as WeekCompliance;
  for (const session of input.sessions) {
    const row = compliance[session.modality];
    if (
      input.from !== null &&
      session.date < input.from &&
      session.doneOn === null
    ) {
      continue;
    }
    if (session.skipped) {
      row.dropped++;
      continue;
    }
    row.planned++;
    if (session.doneOn !== null) row.done++;
  }
  for (const extra of input.extras) compliance[extra.modality].extra++;
  return compliance;
}

/** One reviewed week's running totals, distances in `unit`. */
export type RunWeekSummary = {
  runs: number;
  distance: number;
  seconds: number;
  /** Seconds per `unit` over runs with both distance and time, or null. */
  paceSecPerUnit: number | null;
  crossTrainSeconds: number;
};

/**
 * Last week against the week before for running: `weekStart` is the current
 * Monday, so `last` covers `weekStart - 7` through `-1` and `before` `-14`
 * through `-8`. Cross-training isn't a run — it sums only into
 * `crossTrainSeconds`.
 */
export function reviewRunWeek(input: {
  weekStart: string;
  runs: readonly RunSessionLog[];
  unit: DistanceUnit;
}): { last: RunWeekSummary; before: RunWeekSummary } {
  const summarize = (from: string, through: string): RunWeekSummary => {
    let runs = 0;
    let distance = 0;
    let seconds = 0;
    let paceDistance = 0;
    let paceSeconds = 0;
    let crossTrainSeconds = 0;
    for (const { session, run } of input.runs) {
      const date = session.localDate;
      if (date < from || date > through) continue;
      if (run.workoutType === "cross_train") {
        crossTrainSeconds += run.durationSec ?? 0;
        continue;
      }
      runs++;
      const covered =
        run.distanceValue === null
          ? 0
          : toDistanceUnit(
              { value: run.distanceValue, unit: run.distanceUnit },
              input.unit,
            );
      const ran = run.durationSec ?? 0;
      distance += covered;
      seconds += ran;
      if (covered > 0 && ran > 0) {
        paceDistance += covered;
        paceSeconds += ran;
      }
    }
    return {
      runs,
      distance,
      seconds,
      paceSecPerUnit: paceDistance > 0 ? paceSeconds / paceDistance : null,
      crossTrainSeconds,
    };
  };
  return {
    last: summarize(addDays(input.weekStart, -7), addDays(input.weekStart, -1)),
    before: summarize(
      addDays(input.weekStart, -14),
      addDays(input.weekStart, -8),
    ),
  };
}

/**
 * Weeks until the next deload from the week starting `weekStart`; 0 means it
 * is one, null means none is in sight. `week` is that week's row and
 * `blockWeekCount` its block's length — race mode owns the calendar while
 * active, so the block row only counts for weeks race mode doesn't cover.
 */
export function deloadCountdown(input: {
  weekStart: string;
  week: { type: WeekType; index: number } | null;
  blockWeekCount: number | null;
  race: Goals["race"];
  config: EngineConfig;
}): number | null {
  const { week } = input;
  if (week === null) return null;
  if (week.type === "deload") return 0;
  const leftInBlock =
    input.blockWeekCount === null
      ? null
      : input.blockWeekCount - 1 - week.index;
  const blockWeeksLeft =
    leftInBlock !== null && leftInBlock > 0 ? leftInBlock : null;
  for (let n = 1; n <= 52; n++) {
    const race = raceWeekAt(
      input.race,
      addDays(input.weekStart, 7 * n),
      input.config.run,
      input.config.calendar.blockWeeks,
    );
    if (race?.weekType === "deload") return n;
    if (!race && n === blockWeeksLeft) return n;
  }
  return null;
}
