import type { EngineConfig } from "../config.js";
import type { PainFlag } from "../types.js";

type ClimbPainConfig = EngineConfig["climb"]["pain"];

/** The worst positive pain flag on a climbing region; ties keep the first. */
export function climbPain(
  flags: readonly PainFlag[],
  config: ClimbPainConfig,
): PainFlag | null {
  return flags
    .filter((flag) => flag.severity > 0 && config.regions.includes(flag.region))
    .reduce<PainFlag | null>(
      (worst, flag) =>
        worst && worst.severity >= flag.severity ? worst : flag,
      null,
    );
}
