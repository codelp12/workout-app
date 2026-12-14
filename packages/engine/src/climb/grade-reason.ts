import type { EngineConfig } from "../config.js";

export function gradeWindow(
  kind: "limit" | "volume",
  config: Pick<EngineConfig["climb"]["level"], "limitDays" | "volumeDays">,
): string {
  const days = kind === "limit" ? config.limitDays : config.volumeDays;
  return `the last ${days / 7} weeks`;
}
