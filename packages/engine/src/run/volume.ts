import type { WeekType } from "@workout-app/shared";
import type { Run } from "../config.js";
import type { Readiness, Reason } from "../types.js";

/** One past week of running, in the plan's distance unit. */
export type VolumeWeek = {
  type: WeekType;
  /** What the plan asked for, or `null` before the running engine planned it. */
  planned: number | null;
  /** What was logged. Missed runs just count as nothing. */
  actual: number;
};

export type VolumeInput = {
  /** Past weeks, oldest first, not including the week being planned. */
  history: readonly VolumeWeek[];
  /** Typical weekly distance from setup, for a start with no history. */
  setupWeekly: number | null;
  weekType: WeekType;
  readiness: Readiness;
  config: Run;
  /** In a taper week, the share of volume to cut. */
  taperCut?: number | null;
  /** Why volume can't rise this week, e.g. a pain flag. */
  hold?: Reason | null;
};

export type WeeklyVolume = { distance: number | null; reasons: Reason[] };

const pct = (share: number) => `${Math.round(share * 100)}%`;
const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * Next week's run volume (SPEC §5.2): the trailing loading-week average, up at
 * most 10% (5% early on or on a yellow day; none on a red one), cut back in a
 * deload. It works from what was logged, so missed runs are never made up.
 */
export function weeklyVolume(input: VolumeInput): WeeklyVolume {
  const { history, config } = input;
  const { volume } = config;
  const loading = history
    .filter((w) => w.type === "loading")
    .slice(-volume.trailingWeeks);
  const logged = loading.filter((w) => w.actual > 0);
  const base =
    logged.length > 0
      ? logged.reduce((sum, w) => sum + w.actual, 0) / logged.length
      : input.setupWeekly;
  if (base === null || base <= 0) {
    return {
      distance: null,
      reasons: [
        { code: "no_volume", text: "No weekly volume to build from yet." },
      ],
    };
  }
  const baseReason: Reason =
    logged.length > 0
      ? {
          code: "trailing_volume",
          text: `Your last ${logged.length} loading ${logged.length === 1 ? "week averaged" : "weeks averaged"} ${tenth(base)}.`,
        }
      : { code: "setup_volume", text: `Your setup week was ${tenth(base)}.` };

  const lastPlanned = loading.at(-1)?.planned ?? null;
  const capped = lastPlanned !== null && lastPlanned > 0;
  if (input.weekType === "deload" || input.weekType === "taper") {
    const from = capped ? Math.min(base, lastPlanned) : base;
    const taper = input.weekType === "taper";
    const cut = taper ? (input.taperCut ?? volume.deloadCut) : volume.deloadCut;
    return {
      distance: tenth(from * (1 - cut)),
      reasons: [
        baseReason,
        taper
          ? { code: "taper_volume", text: `Taper week: ${pct(cut)} less.` }
          : { code: "deload_volume", text: `Deload week: ${pct(cut)} less.` },
      ],
    };
  }

  const ranWeeks = history.filter((w) => w.actual > 0).length;
  let rise = volume.maxRise;
  let riseReason: Reason = {
    code: "volume_rise",
    text: `Up to ${pct(rise)} more.`,
  };
  if (input.hold) {
    rise = 0;
    riseReason = input.hold;
  } else if (input.readiness === "red") {
    rise = 0;
    riseReason = { code: "red_hold", text: "Red readiness: no increase." };
  } else if (input.readiness === "yellow") {
    rise = volume.earlyRise;
    riseReason = {
      code: "yellow_rise",
      text: `Yellow readiness: ${pct(rise)} at most.`,
    };
  } else if (ranWeeks < volume.earlyWeeks) {
    rise = volume.earlyRise;
    riseReason = {
      code: "early_rise",
      text: `First weeks: ${pct(rise)} at most.`,
    };
  }
  let distance = base * (1 + rise);
  const lastActual = loading.at(-1)?.actual ?? 0;
  if (input.hold?.code === "repeat_week_loads" && lastActual > 0) {
    distance = Math.min(distance, lastActual);
  }
  // Never more than a rise on the last loading week's plan, even after a
  // bigger week than planned.
  if (capped) {
    distance = Math.min(distance, lastPlanned * (1 + rise));
  }
  return { distance: tenth(distance), reasons: [baseReason, riseReason] };
}
