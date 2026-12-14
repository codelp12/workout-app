import { addDays, type ClimbDiscipline } from "@workout-app/shared";
import type { EngineConfig } from "../config.js";
import { GRADE_SCALES } from "../grades.js";
import { limitGradeAt, type ClimbEngineState } from "./state.js";

type ClimbConfig = EngineConfig["climb"];

export type LimitBand = {
  /** The band is centre−1 to centre+1, as grade indexes. */
  centre: number;
  limit: number;
  /** Qualifying limit sessions in a row since the band last moved up. */
  streak: number;
  /** The last limit session that raised the band. */
  raisedOn: string | null;
};

const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), max);

/**
 * The limit session's band on `date` (§5.3), from limit sessions before it.
 * The centre starts at the limit grade and moves up one grade after
 * `sessionsToRaise` qualifying limit sessions in a row. It stays between
 * limit and limit+1, so it follows the limit grade when that moves.
 */
export function limitBand(
  state: ClimbEngineState,
  discipline: ClimbDiscipline,
  date: string,
  config: ClimbConfig,
): LimitBand | null {
  const { sendWithin, sessionsToRaise } = config.limit;
  let raised: number | null = null;
  let streak = 0;
  let raisedOn: string | null = null;
  for (const entry of state.entries[discipline]) {
    if (entry.workoutType !== "limit" || entry.date === null) continue;
    if (entry.date >= date) break;
    if (entry.deload || entry.held) continue;
    const before = limitGradeAt(
      state,
      discipline,
      addDays(entry.date, -1),
      config,
    );
    if (!before) continue;
    const centre = clamp(
      raised ?? before.index,
      before.index,
      before.index + 1,
    );
    const qualifies = entry.climbs.some(
      (c) =>
        c.sent &&
        (c.index > centre || (c.index === centre && c.attempts <= sendWithin)),
    );
    raised = centre;
    if (!qualifies) {
      streak = 0;
    } else if (++streak >= sessionsToRaise) {
      raised = centre + 1;
      streak = 0;
      raisedOn = entry.date;
    }
  }
  const limit = limitGradeAt(state, discipline, date, config);
  if (!limit) return null;
  const top = GRADE_SCALES[discipline].length - 1;
  return {
    centre: Math.min(
      clamp(raised ?? limit.index, limit.index, limit.index + 1),
      top,
    ),
    limit: limit.index,
    streak,
    raisedOn,
  };
}
