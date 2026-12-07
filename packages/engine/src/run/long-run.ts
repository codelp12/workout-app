import type { Run } from "../config.js";
import type { Reason } from "../types.js";

export type LongRunInput = {
  /** This week's planned volume, from `weeklyVolume`. */
  weeklyDistance: number;
  /** Easy pace in seconds per distance unit, or `null` with no VDOT yet. */
  easyPace: number | null;
  /** Last week's long run in minutes, or `null` if there wasn't one. */
  lastMinutes: number | null;
  /**
   * Whether weekly volume (a rise over the early 5%) and quality work both
   * step up this week. Then the long run holds, so all three never ramp at once.
   */
  othersRamping: boolean;
  /** Why the long run can't grow this week, e.g. a pain flag. */
  hold?: Reason | null;
  config: Run;
};

export type LongRun = {
  distance: number;
  /** At easy pace, or `null` with no pace to time it. */
  minutes: number | null;
  reasons: Reason[];
};

const tenth = (value: number) => Math.round(value * 10) / 10;
const pct = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Sizes the long run (SPEC §5.2): 40% of the week, kept under 150 minutes
 * and at most 10 minutes longer than last week's, and no longer at all when
 * volume and quality both ramp this week.
 */
export function longRun(input: LongRunInput): LongRun {
  const { longRun: rules } = input.config;
  const { easyPace, lastMinutes } = input;
  const share = rules.share.target;
  let distance = input.weeklyDistance * share;
  const reasons: Reason[] = [
    {
      code: "long_run_share",
      text: `${pct(share)} of the week's ${tenth(input.weeklyDistance)}.`,
    },
  ];
  if (easyPace === null || easyPace <= 0) {
    reasons.push({
      code: "long_run_untimed",
      text: "No pace yet, so no time cap.",
    });
    return { distance: tenth(distance), minutes: null, reasons };
  }

  const minutesFor = (d: number) => (d * easyPace) / 60;
  let cap = rules.maxMinutes;
  let capReason: Reason = {
    code: "long_run_time_cap",
    text: `Capped at ${rules.maxMinutes} minutes.`,
  };
  if (lastMinutes !== null && lastMinutes > 0) {
    const grow =
      input.hold || input.othersRamping ? 0 : rules.maxIncreaseMinutes;
    if (lastMinutes + grow < cap) {
      cap = lastMinutes + grow;
      capReason = input.hold
        ? input.hold
        : input.othersRamping
          ? {
              code: "long_run_hold",
              text: `Volume and quality both step up this week, so the long run stays at ${Math.round(lastMinutes)} minutes.`,
            }
          : {
              code: "long_run_increase_cap",
              text: `At most ${grow} minutes longer than last week's ${Math.round(lastMinutes)}.`,
            };
    }
  }
  // The cap is checked on the rounded distance, and a capped one is rounded
  // down, so the run as prescribed always fits.
  distance = tenth(distance);
  if (minutesFor(distance) > cap) {
    distance = Math.floor(((cap * 60) / easyPace) * 10) / 10;
    reasons.push(capReason);
  }
  return { distance, minutes: Math.round(minutesFor(distance)), reasons };
}
