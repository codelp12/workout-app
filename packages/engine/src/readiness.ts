import {
  addDays,
  daysBetween,
  SORENESS_REGIONS,
  type PainFlagEntry,
  type ReadinessCheckin,
  type ReadinessSoreness,
  type StressTag,
} from "@workout-app/shared";
import { ENGINE_CONFIG, type EngineConfig } from "./config.js";
import type { PainFlag, Readiness, Reason } from "./types.js";

/** Minimum fields needed to score a day's check-in against its baseline. */
export type ReadinessEntry = {
  date: string;
  sleep: number;
  energy: number;
  soreness: ReadinessSoreness;
  motivation: number | null;
  painFlags: readonly PainFlagEntry[];
};

export type ReadinessZScores = {
  sleep: number;
  energy: number;
  soreness: number;
  motivation: number | null;
};

export type ReadinessAssessment = {
  /** Z-score readiness level (green while building the 7-day baseline). */
  readiness: Readiness;
  /** Red when readiness is red or any pain flag is 4+/10; otherwise `readiness`. */
  effectiveReadiness: Readiness;
  /** Mean of the available z-scores, or null when fewer than `minBaselineDays` exist. */
  composite: number | null;
  baselineDays: number;
  baselineReady: boolean;
  zScores: ReadinessZScores | null;
  /** Active pain flags at or above `severePainFrom` (default 4/10). */
  severePain: PainFlag[];
  /** Active pain flags in 1..3/10. */
  mildPain: PainFlag[];
  /** Regions with active pain that has persisted for 7+ days. */
  persistentPain: StressTag[];
  /** Plain-English advisory adjustments for today (empty on an unflagged green day). */
  suggestions: string[];
  /** True when the suggestions ask to modify today's sessions (yellow, red, or 4+ pain). */
  hasActionableSuggestion: boolean;
  reasons: Reason[];
};

const STRESS_TAG_LABELS: Record<StressTag, string> = {
  neck: "neck",
  shoulder: "shoulder",
  elbow: "elbow",
  wrist: "wrist",
  fingers: "fingers",
  upper_back: "upper back",
  low_back: "low back",
  hip: "hip",
  knee: "knee",
  shin: "shin",
  ankle_foot: "ankle/foot",
};

/** Human-readable label for a body region from the shared `stress_tags` list. */
export function formatStressTag(tag: StressTag): string {
  return STRESS_TAG_LABELS[tag];
}

function listRegions(tags: readonly StressTag[]): string {
  const names = tags.map(formatStressTag);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Inverted mean soreness across the 4 tracked regions (0–3 scale → 3 = fresh,
 * 0 = max soreness) so higher means better, matching sleep and energy.
 */
function invertedSoreness(soreness: ReadinessSoreness): number {
  let sum = 0;
  for (const region of SORENESS_REGIONS) sum += soreness[region];
  return 3 - sum / SORENESS_REGIONS.length;
}

/**
 * Heuristic z-score against a personal baseline. When every baseline value is
 * identical (stdDev === 0), returns 0 on a match or `value - mean` so a sudden
 * drop from a flat baseline still registers instead of dividing by zero.
 */
function zScore(value: number, baseline: readonly number[]): number {
  const mean = baseline.reduce((a, b) => a + b, 0) / baseline.length;
  const variance =
    baseline.reduce((sum, x) => sum + (x - mean) ** 2, 0) / baseline.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return value - mean;
  return (value - mean) / stdDev;
}

/** Deduplicate pain flags by region, keeping the highest severity per region. */
function normalizePainFlags(flags: readonly PainFlagEntry[]): PainFlag[] {
  const byRegion = new Map<StressTag, number>();
  for (const flag of flags) {
    if (flag.severity <= 0) continue;
    const prev = byRegion.get(flag.region) ?? 0;
    if (flag.severity > prev) byRegion.set(flag.region, flag.severity);
  }
  return [...byRegion.entries()].map(([region, severity]) => ({
    region,
    severity,
  }));
}

/**
 * Regions with active pain today whose trailing check-in streak spans at least
 * `persistentPainDays` (default 7) calendar days without a gap larger than
 * `persistentPainMaxGapDays`.
 */
function findPersistentPain(
  today: ReadinessEntry,
  activeRegions: readonly StressTag[],
  history: readonly ReadinessEntry[],
  cfg: EngineConfig["readiness"],
): StressTag[] {
  if (activeRegions.length === 0) return [];
  const prior = history
    .filter((entry) => entry.date < today.date)
    .sort((a, b) => b.date.localeCompare(a.date));

  const persistent: StressTag[] = [];
  for (const region of activeRegions) {
    let earliest = today.date;
    let prevDate = today.date;
    let streakCount = 1;
    for (const entry of prior) {
      if (entry.date === prevDate) continue;
      const gap = daysBetween(entry.date, prevDate);
      if (gap > cfg.persistentPainMaxGapDays) break;
      const hasPain = entry.painFlags.some(
        (f) => f.region === region && f.severity >= cfg.mildPainFrom,
      );
      if (!hasPain) break;
      earliest = entry.date;
      prevDate = entry.date;
      streakCount += 1;
    }
    const spanDays = daysBetween(earliest, today.date) + 1;
    if (streakCount >= 2 && spanDays >= cfg.persistentPainDays) {
      persistent.push(region);
    }
  }
  return persistent;
}

/**
 * Score today's readiness check-in against the trailing 28-day personal
 * baseline (SPEC §5.5, heuristic). Neutral (green) until 7+ baseline check-ins
 * exist. Pain flags ≥ 4/10 always trigger red-level suggestions regardless of
 * baseline maturity.
 */
export function assessReadiness(
  today: ReadinessEntry,
  history: readonly ReadinessEntry[],
  config: EngineConfig = ENGINE_CONFIG,
): ReadinessAssessment {
  const cfg = config.readiness;
  // Deduplicate baseline entries by date (latest in array wins if duplicated).
  const byDate = new Map<string, ReadinessEntry>();
  for (const entry of history) {
    const days = daysBetween(entry.date, today.date);
    if (days >= 1 && days <= cfg.baselineDays) {
      byDate.set(entry.date, entry);
    }
  }
  const baseline = [...byDate.values()];
  const baselineDays = baseline.length;
  const baselineReady = baselineDays >= cfg.minBaselineDays;

  let readiness: Readiness = "green";
  let composite: number | null = null;
  let zScores: ReadinessZScores | null = null;
  const reasons: Reason[] = [];

  if (!baselineReady) {
    reasons.push({
      code: "readiness_baseline_building",
      text: `Baseline needs ${cfg.minBaselineDays} days (${baselineDays} logged); readiness stays green for now.`,
    });
  } else {
    const sleepZ = zScore(
      today.sleep,
      baseline.map((b) => b.sleep),
    );
    const energyZ = zScore(
      today.energy,
      baseline.map((b) => b.energy),
    );
    const sorenessZ = zScore(
      invertedSoreness(today.soreness),
      baseline.map((b) => invertedSoreness(b.soreness)),
    );
    const baselineMotivation = baseline
      .map((b) => b.motivation)
      .filter((m): m is number => m !== null);
    const motivationZ =
      today.motivation !== null && baselineMotivation.length >= 2
        ? zScore(today.motivation, baselineMotivation)
        : null;

    const parts = [
      sleepZ,
      energyZ,
      sorenessZ,
      ...(motivationZ !== null ? [motivationZ] : []),
    ];
    composite = parts.reduce((a, b) => a + b, 0) / parts.length;
    zScores = {
      sleep: sleepZ,
      energy: energyZ,
      soreness: sorenessZ,
      motivation: motivationZ,
    };

    if (composite >= cfg.greenMin) {
      readiness = "green";
      reasons.push({
        code: "readiness_green",
        text: `Readiness is green (composite ${composite.toFixed(2)}).`,
      });
    } else if (composite >= cfg.yellowMin) {
      readiness = "yellow";
      reasons.push({
        code: "readiness_yellow",
        text: `Readiness is yellow (composite ${composite.toFixed(2)} vs 28-day baseline).`,
      });
    } else {
      readiness = "red";
      reasons.push({
        code: "readiness_red",
        text: `Readiness is red (composite ${composite.toFixed(2)} vs 28-day baseline).`,
      });
    }
  }

  const activePain = normalizePainFlags(today.painFlags);
  const severePain = activePain.filter((f) => f.severity >= cfg.severePainFrom);
  const mildPain = activePain.filter(
    (f) => f.severity >= cfg.mildPainFrom && f.severity < cfg.severePainFrom,
  );
  const persistentPain = findPersistentPain(
    today,
    activePain.map((f) => f.region),
    history,
    cfg,
  );

  const effectiveReadiness: Readiness =
    readiness === "red" || severePain.length > 0 ? "red" : readiness;

  const suggestions: string[] = [];

  if (effectiveReadiness === "red") {
    const painNote =
      severePain.length > 0
        ? ` and exclude exercises that load ${listRegions(severePain.map((f) => f.region))}`
        : "";
    suggestions.push(
      `Switch to easy aerobic work, mobility or rest${painNote}.`,
    );
    if (severePain.length > 0) {
      reasons.push({
        code: "pain_severe",
        text: `Pain flag at ${cfg.severePainFrom}+/10 (${severePain.map((f) => `${formatStressTag(f.region)} ${f.severity}/10`).join(", ")}).`,
      });
    }
  } else if (effectiveReadiness === "yellow") {
    const pct = Math.round(cfg.yellowLiftSetCut * 100);
    suggestions.push(
      `Lifting: +${cfg.yellowLiftRirAdd} RIR and cut about ${pct}% of sets.`,
    );
    suggestions.push("Running: swap any quality run for a steady easy run.");
    suggestions.push("Climbing: swap a limit session for volume.");
  }

  if (mildPain.length > 0) {
    const regions = listRegions(mildPain.map((f) => f.region));
    suggestions.push(
      `Freeze progression on work that loads ${regions} (pain 1–3/10).`,
    );
    reasons.push({
      code: "pain_mild",
      text: `Mild pain flag (${mildPain.map((f) => `${formatStressTag(f.region)} ${f.severity}/10`).join(", ")}): freeze progression on affected work.`,
    });
  }

  if (persistentPain.length > 0) {
    const regions = listRegions(persistentPain);
    suggestions.push(
      `Pain in ${regions} has persisted for ${cfg.persistentPainDays}+ days — consider seeing a clinician.`,
    );
    reasons.push({
      code: "pain_persistent",
      text: `${regions} pain persisted ${cfg.persistentPainDays}+ days.`,
    });
  }

  const hasActionableSuggestion =
    effectiveReadiness === "yellow" || effectiveReadiness === "red";

  return {
    readiness,
    effectiveReadiness,
    composite,
    baselineDays,
    baselineReady,
    zScores,
    severePain,
    mildPain,
    persistentPain,
    suggestions,
    hasActionableSuggestion,
    reasons,
  };
}

/** Per-day readiness and pain flags applied by `planWeek` (SPEC §5.5). */
export type DailyReadiness = {
  readiness: Readiness;
  pain: readonly PainFlag[];
};

/**
 * Derives per-date readiness and pain flags for `weekStart..weekStart+6`
 * from synced check-ins:
 * - Accepted check-ins apply their full effective readiness and pain flags.
 * - Non-overridden check-ins with 1–3/10 mild pain apply only the mild pain
 *   freeze-progression flags (no swaps).
 */
export function acceptedDailyReadiness(
  checkins: readonly (ReadinessEntry & {
    suggestionAction: ReadinessCheckin["suggestionAction"];
    deletedAt: number | null;
  })[],
  weekStart: string,
  config: EngineConfig = ENGINE_CONFIG,
): Record<string, DailyReadiness> {
  const weekEnd = addDays(weekStart, 6);
  const live = checkins
    .filter((c) => c.deletedAt === null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const result: Record<string, DailyReadiness> = {};
  for (const checkin of live) {
    if (checkin.date < weekStart || checkin.date > weekEnd) continue;
    if (checkin.suggestionAction === "overridden") continue;
    const history = live.filter((other) => other.date < checkin.date);
    const assessment = assessReadiness(checkin, history, config);
    if (checkin.suggestionAction === "accepted") {
      result[checkin.date] = {
        readiness: assessment.effectiveReadiness,
        pain: checkin.painFlags,
      };
    } else if (assessment.mildPain.length > 0) {
      result[checkin.date] = {
        readiness: "green",
        pain: assessment.mildPain,
      };
    }
  }
  return result;
}
