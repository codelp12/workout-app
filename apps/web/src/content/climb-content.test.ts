import { readFileSync } from "node:fs";
import { CLIMB_WORKOUT_TYPES } from "@workout-app/engine";
import { describe, expect, it } from "vitest";
import type { ClimbTargets } from "../plan/sessions";
import {
  CLIMB_CONTENT_VERSION,
  climbDrill,
  climbDrillsFor,
  type ClimbDrill,
} from "./climb-content";

const baseTargets: ClimbTargets = {
  workoutType: "limit",
  discipline: "boulder",
  warmup: null,
  grades: null,
  problems: { min: 3, max: 5 },
  restSec: null,
  format: null,
  layout: null,
  rounds: null,
  backoff: null,
  maxHardAttempts: null,
  hardFrom: null,
  pain: null,
};

function expectDrillContent(value: unknown): asserts value is ClimbDrill[] {
  expect(value).toEqual(expect.any(Array));
  for (const drill of value as ClimbDrill[]) {
    expect(typeof drill.id).toBe("string");
    expect(typeof drill.title).toBe("string");
    expect(drill.title.trim()).not.toBe("");
    expect(typeof drill.summary).toBe("string");
    expect(drill.summary.trim()).not.toBe("");
    expect(Array.isArray(drill.steps)).toBe(true);
    expect(drill.steps.length).toBeGreaterThan(0);
    expect(drill.steps.every((step) => step.trim().length > 0)).toBe(true);
    expect(Array.isArray(drill.cues)).toBe(true);
    expect(drill.cues.every((cue) => cue.trim().length > 0)).toBe(true);
    expect(typeof drill.diagram.src).toBe("string");
    expect(drill.diagram.src.startsWith("/")).toBe(true);
    expect(typeof drill.diagram.alt).toBe("string");
    expect(drill.diagram.alt.trim()).not.toBe("");
  }
}

describe("climbing drill content", () => {
  it("ships valid versioned content with unique, available diagrams", () => {
    const content: unknown = JSON.parse(
      readFileSync(new URL("./climb-sessions.json", import.meta.url), "utf8"),
    );
    expect(Number.isInteger(CLIMB_CONTENT_VERSION)).toBe(true);
    expect(CLIMB_CONTENT_VERSION).toBeGreaterThan(0);
    expect((content as { version: number }).version).toBe(
      CLIMB_CONTENT_VERSION,
    );

    const drills = (content as { drills: unknown }).drills;
    expectDrillContent(drills);
    const ids = drills.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain("arc");
    expect(ids).not.toContain("hangboard");

    for (const drill of drills) {
      const svg = readFileSync(
        new URL(`../../public${drill.diagram.src}`, import.meta.url),
      );
      expect(svg.byteLength).toBeLessThan(4 * 1024);
      const source = svg.toString("utf8");
      expect(source).toMatch(/^<svg\b/);
      expect(source).toMatch(/<\/svg>\s*$/);
    }
  });

  it("maps every climb workout type and both volume formats to drill content", () => {
    for (const workoutType of CLIMB_WORKOUT_TYPES) {
      const targets =
        workoutType === "volume"
          ? { ...baseTargets, workoutType, format: "pyramid" as const }
          : { ...baseTargets, workoutType };
      const drills = climbDrillsFor(targets);
      expect(drills.length).toBeGreaterThan(0);
      expect(drills.every((drill) => drill.steps.length > 0)).toBe(true);
    }

    for (const format of ["pyramid", "4x4"] as const) {
      const drills = climbDrillsFor({
        ...baseTargets,
        workoutType: "volume",
        format,
      });
      expect(drills).toHaveLength(1);
      expect(drills[0]?.id).toBe(format);
      expect(drills[0]?.steps.length).toBeGreaterThan(0);
    }
  });

  it("returns no drill for unknown ids, workout types, or volume formats", () => {
    expect(climbDrill("arc")).toBeUndefined();
    expect(
      climbDrillsFor({
        ...baseTargets,
        workoutType: "unknown",
      } as unknown as ClimbTargets),
    ).toEqual([]);
    expect(
      climbDrillsFor({
        ...baseTargets,
        workoutType: "volume",
        format: null,
      }),
    ).toEqual([]);
  });
});
