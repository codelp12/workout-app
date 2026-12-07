import type { EngineConfig } from "../config.js";
import type { ClimbLevel } from "./state.js";

export type ClimbEmphasis = "volume" | "limit" | "balanced";

export function climbEmphasis(
  level: Pick<ClimbLevel, "limit" | "volume">,
  config: EngineConfig["climb"]["emphasis"],
): ClimbEmphasis | null {
  if (!level.limit || !level.volume) return null;
  const gap = level.limit.index - level.volume.index;
  if (gap > config.volumeGap) return "volume";
  if (gap <= config.limitGap) return "limit";
  return "balanced";
}
