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
  // A run logged as another type isn't compared with this plan's targets.
  const sameType =
    planned.workoutType === undefined ||
    planned.workoutType === run.workoutType;
  const trial = planned.trial ?? null;
  const quality =
    run.workoutType === "threshold" || run.workoutType === "intervals";
  const splits = run.splits.filter(
    (s) => s.distanceValue > 0 && s.durationSec > 0,
  );
  // Splits count as reps only when there's one per planned rep.
  const repCount = planned.quality?.reps.count;
  const reps =
    quality &&
    splits.length >= 2 &&
    (repCount === undefined || splits.length === repCount)
      ? splits
      : null;

  if (sameType && trial && run.distance !== null) {
    // A time trial logs just its all-out part, so compare with that.
    reasons.push({
      code: "distance_vs_plan",
      text: `Distance: ${fmt(run.distance, unit)} of the ${fmt(toDistanceUnit(trial.distance, unit), unit)} time trial.`,
    });
    if (trial.goalSec !== null && run.durationSec !== null) {
      reasons.push({
        code: "time_vs_goal",
        text: `Time: ${formatPace(run.durationSec)} against a goal of about ${formatPace(trial.goalSec)}.`,
      });
    }
  } else if (sameType) {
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
  }

  const range =
    sameType && !trial && planned.pace && planned.distance
      ? planned.pace
      : null;
  if (range && planned.distance) {
    // Pace ranges are per the plan's unit; compare in the logged unit.
    const perUnit = toDistanceUnit({ value: 1, unit }, planned.distance.unit);
    const min = range.min * perUnit;
    const max = range.max * perUnit;
    const against = `${formatPace(min)}–${formatPace(max)}/${unit}`;
    if (quality) {
      // Warm-up and recovery jogs skew a quality run's average, so only
      // its reps are compared with the target pace.
      if (reps) {
        const distance = reps.reduce((sum, r) => sum + r.distanceValue, 0);
        const time = reps.reduce((sum, r) => sum + r.durationSec, 0);
        reasons.push({
          code: "rep_pace_vs_plan",
          text: `Rep pace: ${formatPace(time / distance)}/${unit} against ${against}.`,
        });
      }
    } else if (run.distance && run.durationSec) {
      const pace = run.durationSec / run.distance;
      reasons.push({
        code: "pace_vs_plan",
        text: `Pace: ${formatPace(pace)}/${unit} against ${against}.`,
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
  }
  if (reps) {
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
