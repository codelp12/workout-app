import type { DistanceUnit, WeekType } from "@workout-app/shared";
import type { Run } from "../config.js";
import type { Readiness, Reason } from "../types.js";
import { toDistanceUnit } from "../units.js";

export const QUALITY_TYPES = ["threshold", "intervals"] as const;
export type QualityType = (typeof QUALITY_TYPES)[number];

/** Where one quality type's progression stands. */
export type QualityProgress = {
  /** The work total W, in metres at the target pace. */
  work: number;
  /** Sessions advanced so far, which sets the rep length. */
  advances: number;
};

/** The last session of this type and how it went. */
export type QualityExposure = QualityProgress & {
  completed: boolean;
  rpe: number | null;
};

export type QualityInput = {
  type: QualityType;
  last: QualityExposure | null;
  /** This week's planned volume, in `unit`. */
  weeklyDistance: number;
  unit: DistanceUnit;
  /** Target pace for `type`, in seconds per `unit`. */
  pace: number;
  weekType: WeekType;
  readiness: Readiness;
  config: Run;
  /** Repeat instead of advancing, as in a taper. */
  hold?: boolean;
};

export type QualityOutcome = "start" | "advance" | "repeat" | "step_back";

export type QualitySession = {
  type: QualityType;
  outcome: QualityOutcome;
  /** Carried to the next session of this type. */
  progress: QualityProgress;
  /** This session's work in metres; less than `progress.work` in a deload. */
  work: number;
  reps: { count: number; minutes: number; recoveryMinutes: number };
  reasons: Reason[];
};

/** Threshold weeks alternate with interval weeks, starting with threshold. */
export const nextQualityType = (last: QualityType | null): QualityType =>
  last === "threshold" ? "intervals" : "threshold";

const halfMinute = (minutes: number) => Math.round(minutes * 2) / 2;
const pct = (share: number) => `${Math.round(share * 100)}%`;

/**
 * The week's quality run (SPEC §5.2), built from a work total W. W grows 10%
 * after a session at or under target RPE, holds after a harder one, and steps
 * back after a failed session or on a red day. It stays under its cap but not
 * under about 10 minutes of work. Reps get longer as sessions advance.
 */
export function qualitySession(input: QualityInput): QualitySession {
  const { type, last, config } = input;
  const rules = config.quality;
  const metresPerUnit =
    toDistanceUnit({ value: 1, unit: input.unit }, "km") * 1000;
  const metresPerMinute = (metresPerUnit / input.pace) * 60;
  const floor = rules.floorMinutes * metresPerMinute;
  const { share, km } = rules.caps[type];
  const cap = Math.min(
    share * input.weeklyDistance * metresPerUnit,
    km === null ? Infinity : km * 1000,
  );
  const target = config.targetRpe[type].max;

  let outcome: QualityOutcome;
  let work: number;
  let advances: number;
  const reasons: Reason[] = [];
  if (!last) {
    outcome = "start";
    work = floor;
    advances = 0;
    reasons.push({
      code: "quality_start",
      text: `Starting at ${rules.floorMinutes} minutes of work.`,
    });
  } else if (input.readiness === "red" || !last.completed) {
    outcome = "step_back";
    work = last.work / (1 + rules.step);
    advances = Math.max(0, last.advances - 1);
    reasons.push(
      input.readiness === "red"
        ? { code: "quality_red", text: "Red readiness: one step back." }
        : {
            code: "quality_failed",
            text: "Last session wasn't finished: one step back.",
          },
    );
  } else if (input.hold) {
    outcome = "repeat";
    work = last.work;
    advances = last.advances;
    reasons.push({
      code: "quality_taper",
      text: "Taper: same work as last time.",
    });
  } else if (last.rpe !== null && last.rpe <= target) {
    outcome = "advance";
    work = last.work * (1 + rules.step);
    advances = last.advances + 1;
    reasons.push({
      code: "quality_advance",
      text: `Last one was RPE ${last.rpe}, at or under ${target}: ${pct(rules.step)} more work.`,
    });
  } else {
    outcome = "repeat";
    work = last.work;
    advances = last.advances;
    reasons.push(
      last.rpe === null
        ? {
            code: "quality_repeat",
            text: "No RPE logged last time: same again.",
          }
        : {
            code: "quality_repeat",
            text: `Last one was RPE ${last.rpe}, over ${target}: same again.`,
          },
    );
  }
  if (work > cap) {
    work = cap;
    reasons.push({
      code: "quality_cap",
      text:
        km !== null && cap === km * 1000
          ? `Capped at ${km} km of work.`
          : `Capped at ${pct(share)} of the week.`,
    });
  }
  if (work < floor) {
    work = floor;
    reasons.push({
      code: "quality_floor",
      text: `At least ${rules.floorMinutes} minutes of work.`,
    });
  }
  const progress = { work, advances };

  let session = work;
  if (input.weekType === "deload") {
    session = Math.max(floor, work * (1 - config.volume.deloadCut));
    reasons.push({
      code: "quality_deload",
      text: `Deload week: ${pct(config.volume.deloadCut)} less work.`,
    });
  }

  const ladder = rules.repMinutes[type];
  const rung = Math.min(
    Math.floor(advances / rules.advancesPerRepStep),
    ladder.length - 1,
  );
  const workMinutes = session / metresPerMinute;
  const repLength = ladder[rung] ?? rules.floorMinutes;
  const count = Math.max(1, Math.round(workMinutes / repLength));
  const minutes = halfMinute(workMinutes / count);
  return {
    type,
    outcome,
    progress,
    work: Math.round(session),
    reps: {
      count,
      minutes,
      recoveryMinutes:
        count === 1 ? 0 : halfMinute(minutes * rules.recovery[type]),
    },
    reasons,
  };
}

/** Optional strides on the easy run, left off in a deload week. */
export const easyStrides = (weekType: WeekType, config: Run) =>
  weekType === "deload" ? null : config.quality.strides;
