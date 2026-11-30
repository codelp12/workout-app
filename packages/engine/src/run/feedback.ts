import type { DistanceUnit } from "@workout-app/shared";
import type { Run } from "../config.js";
import type { Reason } from "../types.js";
import { toDistanceUnit } from "../units.js";
import type { RunTargets } from "./plan.js";
import { formatPace } from "./vdot.js";

export type LoggedRun = {
  workoutType: string;
  distance: number | null;
  unit: DistanceUnit;
  durationSec: number | null;
  /** Split distances in `unit`. */
  splits: readonly { distanceValue: number; durationSec: number }[];
};

export type WeekVolume = {
  planned: number;
  actual: number;
  unit: DistanceUnit;
};

const tenth = (value: number) => Math.round(value * 10) / 10;
const fmt = (value: number, unit: DistanceUnit) => `${tenth(value)} ${unit}`;

/**
 * Post-run feedback (SPEC §5.2): planned versus actual distance, time and
 * pace, a "slow down" note for an easy run that was too fast, how even a
 * quality run's reps were, and the week's volume against the plan.
 */
export function runFeedback(input: {
  planned: Partial<RunTargets> | null;
  run: LoggedRun;
  week: WeekVolume | null;
  config: Run;
}): Reason[] {
  const { run, config } = input;
  const planned = input.planned ?? {};
  const reasons: Reason[] = [];
  const unit = run.unit;
  const plannedDistance = planned.distance
    ? toDistanceUnit(planned.distance, unit)
    : null;
  if (plannedDistance !== null && run.distance !== null) {
    reasons.push({
      code: "distance_vs_plan",
      text: `Distance: ${fmt(run.distance, unit)} of ${fmt(plannedDistance, unit)} planned.`,
    });
  }
  if (planned.minutes != null && run.durationSec !== null) {
    reasons.push({
      code: "time_vs_plan",
      text: `Time: ${Math.round(run.durationSec / 60)} min of about ${planned.minutes} planned.`,
    });
  }
  const pace =
    run.distance && run.durationSec ? run.durationSec / run.distance : null;
  const range = planned.pace && planned.distance ? planned.pace : null;
  if (pace !== null && range && planned.distance) {
    // Pace ranges are per the plan's unit; compare in the logged unit.
    const perUnit = toDistanceUnit({ value: 1, unit }, planned.distance.unit);
    const min = range.min * perUnit;
    const max = range.max * perUnit;
    reasons.push({
      code: "pace_vs_plan",
      text: `Pace: ${formatPace(pace)}/${unit} against ${formatPace(min)}–${formatPace(max)}/${unit}.`,
    });
    const easy = run.workoutType === "easy" || run.workoutType === "long";
    const margin =
      config.feedback.slowDownSecPerMile *
      toDistanceUnit({ value: 1, unit }, "mi");
    if (easy && pace < min - margin) {
      reasons.push({
        code: "slow_down",
        text: `Slow down: that was ${Math.round(min - pace)} s/${unit} faster than easy pace. Easy days are what let the hard ones work.`,
      });
    }
  }
  const quality =
    run.workoutType === "threshold" || run.workoutType === "intervals";
  const reps = run.splits.filter(
    (s) => s.distanceValue > 0 && s.durationSec > 0,
  );
  if (quality && reps.length >= 2) {
    const paces = reps.map((s) => s.durationSec / s.distanceValue);
    const spread = Math.max(...paces) - Math.min(...paces);
    const mean = paces.reduce((a, b) => a + b, 0) / paces.length;
    const even = spread <= mean * config.feedback.evenRepShare;
    reasons.push({
      code: even ? "reps_even" : "reps_uneven",
      text: even
        ? `Reps were even: within ${Math.round(spread)} s/${unit} of each other.`
        : `Reps varied by ${Math.round(spread)} s/${unit}. Aim to hold the same pace on every rep.`,
    });
  }
  if (input.week && input.week.planned > 0) {
    const { planned: weekPlanned, actual } = input.week;
    reasons.push({
      code: "week_vs_plan",
      text: `This week: ${fmt(actual, input.week.unit)} of ${fmt(weekPlanned, input.week.unit)} planned. Missed runs aren't made up.`,
    });
  }
  return reasons;
}
