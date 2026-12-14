import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import type { PainFlag } from "../types.js";
import { climbPain } from "./pain.js";

const config = ENGINE_CONFIG.climb.pain;

describe("climb pain", () => {
  it("selects the worst configured region and keeps the first on ties", () => {
    const flags: PainFlag[] = [
      { region: "knee", severity: 10 },
      { region: "fingers", severity: 2 },
      { region: "wrist", severity: 5 },
      { region: "elbow", severity: 5 },
      { region: "shoulder", severity: 3 },
    ];

    expect(climbPain(flags, config)).toEqual({
      region: "wrist",
      severity: 5,
    });
  });

  it.each(["fingers", "wrist", "elbow", "shoulder"] as const)(
    "recognizes pain in %s",
    (region) => {
      expect(climbPain([{ region, severity: 1 }], config)).toEqual({
        region,
        severity: 1,
      });
    },
  );

  it("ignores unconfigured regions and zero severity", () => {
    expect(
      climbPain(
        [
          { region: "knee", severity: 10 },
          { region: "low_back", severity: 10 },
          { region: "neck", severity: 10 },
          { region: "fingers", severity: 0 },
        ],
        config,
      ),
    ).toBeNull();
  });
});
