import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import { climbEmphasis } from "./emphasis.js";
import type { ClimbLevel } from "./state.js";

const level = (gap: number | null): Pick<ClimbLevel, "limit" | "volume"> => ({
  limit: {
    grade: "V5",
    index: 5,
    date: null,
    source: "setup",
    held: false,
  },
  volume:
    gap === null
      ? null
      : {
          grade: `V${5 - gap}`,
          index: 5 - gap,
          date: null,
          source: "setup",
          held: false,
        },
});

describe("climb emphasis", () => {
  const config = ENGINE_CONFIG.climb.emphasis;

  it.each([
    [3, "volume"],
    [2, "balanced"],
    [1, "limit"],
    [0, "limit"],
  ] as const)("classifies a gap of %i as %s", (gap, expected) => {
    expect(climbEmphasis(level(gap), config)).toBe(expected);
  });

  it("returns null when either grade is missing", () => {
    expect(climbEmphasis(level(null), config)).toBeNull();
    expect(
      climbEmphasis({ limit: null, volume: level(0).volume }, config),
    ).toBeNull();
  });
});
