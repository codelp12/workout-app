import { ENGINE_CONFIG } from "@workout-app/engine";
import { describe, expect, it } from "vitest";
import {
  configGroups,
  flattenOverrides,
  formatOverride,
} from "./engine-config";

const groups = configGroups();
const leaves = (key: string) => groups.find((g) => g.key === key)!.leaves;

describe("configGroups", () => {
  it("has the eight top-level groups in config order", () => {
    expect(groups.map((g) => g.title)).toEqual([
      "Calendar",
      "Readiness",
      "Deload",
      "Load",
      "Scheduler",
      "Lifting",
      "Running",
      "Climbing",
    ]);
  });

  it("lists every leaf, with unique paths and non-empty values", () => {
    // An independent walk: anything that isn't a plain object (other than
    // a {min,max} range) is a leaf.
    const count = (value: unknown): number => {
      if (typeof value !== "object" || value === null) return 1;
      if (Array.isArray(value)) return 1;
      const keys = Object.keys(value);
      if (keys.length === 2 && keys.includes("min") && keys.includes("max"))
        return 1;
      return Object.values(value as Record<string, unknown>).reduce<number>(
        (sum, v) => sum + count(v),
        0,
      );
    };
    const expected = Object.values(ENGINE_CONFIG).reduce(
      (sum, group) => sum + count(group),
      0,
    );
    const all = groups.flatMap((g) =>
      g.leaves.map((l) => ({ ...l, path: `${g.key}.${l.path}` })),
    );
    expect(all).toHaveLength(expected);
    expect(new Set(all.map((l) => l.path)).size).toBe(all.length);
    for (const leaf of all) expect(leaf.value.length).toBeGreaterThan(0);
  });

  it("humanises nested camelCase paths", () => {
    const leaf = leaves("lift").find((l) => l.path === "block.hardSetCap")!;
    expect(leaf.label).toBe("Block › Hard set cap");
    expect(leaf.value).toBe("20");
  });

  it("renders {min,max} ranges as one leaf", () => {
    const leaf = leaves("climb").find(
      (l) => l.path === "limit.warmupProblems",
    )!;
    expect(leaf.label).toBe("Limit › Warmup problems");
    expect(leaf.value).toBe("6–8");
  });

  it("renders arrays of objects with '; ' separators", () => {
    const leaf = leaves("run").find((l) => l.path === "race.minWeeks")!;
    expect(leaf.value).toContain("metres 5000, weeks ");
    expect(leaf.value).toContain("; ");
  });

  it("renders arrays of scalars comma-joined and null as none", () => {
    const regions = leaves("run").find((l) => l.path === "pain.regions")!;
    expect(regions.value).toContain(", ");
    const nullLeaf = leaves("run").find(
      (l) => l.path === "quality.caps.threshold.km",
    )!;
    expect(nullLeaf.value).toBe("none");
  });
});

describe("flattenOverrides", () => {
  it("accepts dotted keys and nested objects alike", () => {
    expect(flattenOverrides({ "lift.block.hardSetCap": 18 })).toEqual({
      "lift.block.hardSetCap": 18,
    });
    expect(flattenOverrides({ lift: { block: { hardSetCap: 18 } } })).toEqual({
      "lift.block.hardSetCap": 18,
    });
    expect(flattenOverrides({ "lift.block": { hardSetCap: 18 } })).toEqual({
      "lift.block.hardSetCap": 18,
    });
  });

  it("keeps leaf values as they are, ranges included", () => {
    expect(
      flattenOverrides({
        climb: { problems: { limit: { min: 2, max: 5 } } },
        unknown: { deep: { thing: [1, 2] } },
      }),
    ).toEqual({
      "climb.problems.limit": { min: 2, max: 5 },
      "unknown.deep.thing": [1, 2],
    });
  });
});

describe("formatOverride", () => {
  it("formats like a leaf", () => {
    expect(formatOverride(18)).toBe("18");
    expect(formatOverride({ min: 2, max: 5 })).toBe("2–5");
    expect(formatOverride(null)).toBe("none");
  });
});
