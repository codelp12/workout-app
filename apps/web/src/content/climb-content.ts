import climbSessions from "./climb-sessions.json";
import type { ClimbTargets } from "../plan/sessions";

export type ClimbDrillId = "pyramid" | "4x4" | "project-attempts";

export type ClimbDrill = {
  id: ClimbDrillId;
  title: string;
  summary: string;
  steps: string[];
  cues: string[];
  diagram: { src: string; alt: string };
};

type ClimbSessionContent = {
  version: number;
  drills: ClimbDrill[];
};

const content = climbSessions as ClimbSessionContent;
const drillsById = new Map(content.drills.map((drill) => [drill.id, drill]));

export const CLIMB_CONTENT_VERSION = content.version;

export function climbDrill(id: string): ClimbDrill | undefined {
  return drillsById.get(id as ClimbDrillId);
}

export function climbDrillsFor(targets: ClimbTargets): ClimbDrill[] {
  if (targets.workoutType === "limit") {
    const drill = climbDrill("project-attempts");
    return drill ? [drill] : [];
  }
  if (targets.workoutType === "volume") {
    if (targets.format !== "pyramid" && targets.format !== "4x4") return [];
    const drill = climbDrill(targets.format);
    return drill ? [drill] : [];
  }
  return [];
}
