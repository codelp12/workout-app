import type { DistanceUnit, Onboarding } from "@workout-app/shared";
import type { Range, Run } from "../config.js";
import type { RunSessionLog } from "../stubs/run.js";
import { toDistanceUnit } from "../units.js";

// Daniels–Gilbert VDOT model (SPEC §5.2 Paces). Velocities are metres per
// minute and times are minutes, as in the published equations.

const METRES_PER: Record<DistanceUnit, number> = { km: 1000, mi: 1609.344 };

export const PACE_ZONES = [
  "easy",
  "marathon",
  "threshold",
  "interval",
  "repetition",
] as const;
export type PaceZone = (typeof PACE_ZONES)[number];

/** Oxygen cost (ml/kg/min) of running at `v` metres per minute. */
export const vo2AtVelocity = (v: number): number =>
  -4.6 + 0.182258 * v + 0.000104 * v * v;

/** Share of VO2max a runner can hold for a race lasting `t` minutes. */
export const vo2maxFraction = (t: number): number =>
  0.8 +
  0.1894393 * Math.exp(-0.012778 * t) +
  0.2989558 * Math.exp(-0.1932605 * t);

/** Velocity (metres per minute) whose oxygen cost is `vo2`. */
export function velocityAtVo2(vo2: number): number {
  const a = 0.000104;
  const b = 0.182258;
  const c = -4.6 - vo2;
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
}

/** VDOT from a race or time trial: `metres` covered in `seconds`. */
export function vdotFromRace(metres: number, seconds: number): number {
  const t = seconds / 60;
  return vo2AtVelocity(metres / t) / vo2maxFraction(t);
}

/** Shortest effort VDOT is read from; Daniels' tables start at 1500 m. */
export const MIN_VDOT_METRES = 1500;

export type Vdot = {
  value: number;
  /** When the race or time trial was, if known. */
  date: string | null;
  /** Setup, a logged time trial, or a drop after failed quality sessions. */
  source: "setup" | "time_trial" | "quality_drop";
};

/** VDOT from the setup run, or `null` without one long enough to read. */
export function vdotFromSetup(run: Onboarding["run"]): Vdot | null {
  if (!run) return null;
  const metres =
    toDistanceUnit({ value: run.distanceValue, unit: run.distanceUnit }, "km") *
    1000;
  if (metres < MIN_VDOT_METRES) return null;
  return {
    value: vdotFromRace(metres, run.durationSec),
    date: run.date ?? null,
    source: "setup",
  };
}

/**
 * The VDOT series, oldest first: the setup run's value (`on` its date), then
 * one entry each time a later time trial long enough to read replaces it or a
 * run of quality sessions over their target RPE drops it (`on` that log's
 * date; SPEC §5.2 open-block mode). Logs are read in the order given.
 */
export function vdotSeries(
  setup: Onboarding["run"],
  logs: readonly RunSessionLog[],
  config: Run,
): { vdot: Vdot; on: string | null }[] {
  const check = config.fitnessCheck;
  let vdot = vdotFromSetup(setup);
  const series: { vdot: Vdot; on: string | null }[] = [];
  if (vdot) series.push({ vdot, on: vdot.date });
  let overTarget = 0;
  for (const { session, run, planned } of logs) {
    const type = run.workoutType;
    if (
      type === "time_trial" &&
      run.distanceValue !== null &&
      run.durationSec !== null &&
      run.durationSec > 0
    ) {
      const metres =
        toDistanceUnit(
          { value: run.distanceValue, unit: run.distanceUnit },
          "km",
        ) * 1000;
      if (metres >= MIN_VDOT_METRES) {
        vdot = {
          value: vdotFromRace(metres, run.durationSec),
          date: session.localDate,
          source: "time_trial",
        };
        overTarget = 0;
        series.push({ vdot, on: session.localDate });
      }
    }
    if (
      (type === "threshold" || type === "intervals") &&
      planned &&
      typeof run.rpe === "number"
    ) {
      if (run.rpe > config.targetRpe[type].max) overTarget++;
      else overTarget = 0;
      if (vdot && overTarget >= check.failedSessions) {
        vdot = {
          ...vdot,
          value: vdot.value - check.vdotDrop,
          source: "quality_drop",
        };
        overTarget = 0;
        series.push({ vdot, on: session.localDate });
      }
    }
  }
  return series;
}

/**
 * Current VDOT: the last value of {@link vdotSeries}. A quality drop keeps
 * `date` from the earlier value — the weekly fitness check relies on that.
 */
export function currentVdot(
  setup: Onboarding["run"],
  logs: readonly RunSessionLog[],
  config: Run,
): Vdot | null {
  return vdotSeries(setup, logs, config).at(-1)?.vdot ?? null;
}

/** Seconds per `unit` at `fraction` of VDOT. */
export const paceAt = (
  vdot: number,
  fraction: number,
  unit: DistanceUnit,
): number => (METRES_PER[unit] / velocityAtVo2(vdot * fraction)) * 60;

export type TrainingPace = {
  zone: PaceZone;
  /** Seconds per unit; `min` is the faster end. */
  pace: Range;
  rpe: Range;
  /** Talk-test cue, since hills, heat and fatigue skew pace. */
  talk: string;
};

const TALK: Record<PaceZone, string> = {
  easy: "You can talk in full sentences.",
  marathon: "You can talk in short sentences.",
  threshold: "You can say a few words at a time.",
  interval: "You can get out a word or two.",
  repetition: "No talking: fast but relaxed.",
};

/** Training paces for `vdot` in seconds per `unit`, as ranges with cues. */
export function trainingPaces(
  vdot: number,
  unit: DistanceUnit,
  config: Run,
): TrainingPace[] {
  return PACE_ZONES.map((zone) => {
    const { vdot: share, rpe } = config.paces[zone];
    return {
      zone,
      pace: {
        min: paceAt(vdot, share.max, unit),
        max: paceAt(vdot, share.min, unit),
      },
      rpe,
      talk: TALK[zone],
    };
  });
}

/** `8:15`, from seconds; rounds to the nearest second. */
export function formatPace(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Seconds to race `metres` at `vdot`: `vdotFromRace` solved for time. */
export function raceTime(vdot: number, metres: number): number {
  let fast = 60;
  let slow = 36000;
  for (let i = 0; i < 60; i++) {
    const mid = (fast + slow) / 2;
    if (vdotFromRace(metres, mid) > vdot) fast = mid;
    else slow = mid;
  }
  return (fast + slow) / 2;
}
