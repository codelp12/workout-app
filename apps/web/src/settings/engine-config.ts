import { ENGINE_CONFIG } from "@workout-app/engine";

/** One displayable leaf in ENGINE_CONFIG: a threshold, range or list. */
export type ConfigLeaf = {
  /** Dotted path below the group, e.g. "block.hardSetCap". */
  path: string;
  /** Humanised path label, e.g. "Block › Hard set cap". */
  label: string;
  /** The default value, formatted. */
  value: string;
};

export type ConfigGroup = {
  /** ENGINE_CONFIG's top-level key, e.g. "lift". */
  key: string;
  title: string;
  leaves: ConfigLeaf[];
};

const GROUP_TITLES: Record<string, string> = {
  calendar: "Calendar",
  readiness: "Readiness",
  deload: "Deload",
  load: "Load",
  scheduler: "Scheduler",
  lift: "Lifting",
  run: "Running",
  climb: "Climbing",
};

const ACRONYMS: Record<string, string> = {
  e1rm: "E1RM",
  hr: "HR",
  km: "km",
  rir: "RIR",
  rpe: "RPE",
  vdot: "VDOT",
};

/** "hardSetCap" → "Hard set cap", "time_trial" → "Time trial". */
function humanise(key: string): string {
  const words = key
    .split("_")
    .flatMap((part) => part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" "))
    .map((word) => {
      const lower = word.toLowerCase();
      return ACRONYMS[lower] ?? lower;
    });
  const first = words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1);
  return [first, ...words.slice(1)].join(" ");
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A {min, max} pair is one leaf ("0.62–0.7"), not a nested group. */
const isRange = (value: unknown): value is { min: number; max: number } =>
  isPlainObject(value) &&
  typeof value.min === "number" &&
  typeof value.max === "number" &&
  Object.keys(value).length === 2;

/**
 * A leaf's value as text; `null` when the value is a nested object that
 * should be recursed into instead.
 */
function formatLeaf(value: unknown): string | null {
  if (value === null) return "none";
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "string") return value;
  if (isRange(value)) {
    return value.min === value.max
      ? String(value.min)
      : `${value.min}–${value.max}`;
  }
  if (Array.isArray(value)) {
    // Scalars join with ", "; objects print "key value" pairs joined by "; ".
    const objects = value.some((item) => isPlainObject(item));
    return value
      .map((item) =>
        isPlainObject(item)
          ? Object.entries(item)
              .map(([key, v]) => `${key} ${formatLeaf(v) ?? String(v)}`)
              .join(", ")
          : (formatLeaf(item) ?? String(item)),
      )
      .join(objects ? "; " : ", ");
  }
  return null;
}

/** Every leaf under `value`, with dotted paths relative to `value`'s root. */
function leavesOf(
  value: Record<string, unknown>,
  prefix: string[] = [],
): ConfigLeaf[] {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = [...prefix, key];
    const formatted = formatLeaf(child);
    if (formatted !== null) {
      return [
        {
          path: path.join("."),
          label: path.map(humanise).join(" › "),
          value: formatted,
        },
      ];
    }
    // Anything formatLeaf leaves alone is a nested object to recurse into.
    return isPlainObject(child) ? leavesOf(child, path) : [];
  });
}

/** One group per top-level ENGINE_CONFIG key, leaves generated — not listed by hand. */
export function configGroups(): ConfigGroup[] {
  return Object.entries(ENGINE_CONFIG).map(([key, group]) => ({
    key,
    title: GROUP_TITLES[key] ?? humanise(key),
    leaves: leavesOf(group as Record<string, unknown>),
  }));
}

/**
 * settings.engineConfig as dotted leaf paths, so {"lift.block.hardSetCap": 18}
 * and {lift: {block: {hardSetCap: 18}}} match the same leaf. Stored but NOT
 * applied by any engine (see DECISIONS.md).
 */
export function flattenOverrides(
  overrides: Record<string, unknown>,
  prefix: string[] = [],
): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    const path = [...prefix, ...key.split(".")];
    if (isPlainObject(value) && !isRange(value)) {
      Object.assign(flat, flattenOverrides(value, path));
    } else {
      flat[path.join(".")] = value;
    }
  }
  return flat;
}

/** An override's value for display, formatted like a leaf's. */
export const formatOverride = (value: unknown): string =>
  formatLeaf(value) ?? String(value);
