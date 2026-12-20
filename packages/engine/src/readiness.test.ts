import { addDays } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import {
  acceptedDailyReadiness,
  assessReadiness,
  type ReadinessEntry,
} from "./readiness.js";

const entry = (
  date: string,
  overrides: Partial<ReadinessEntry> = {},
): ReadinessEntry => ({
  date,
  sleep: 4,
  energy: 4,
  soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
  motivation: null,
  painFlags: [],
  ...overrides,
});

function makeBaseline(
  endDate: string,
  days: number,
  fn?: (offset: number) => Partial<ReadinessEntry>,
): ReadinessEntry[] {
  const rows: ReadinessEntry[] = [];
  for (let i = days; i >= 1; i -= 1) {
    const date = addDays(endDate, -i);
    rows.push(entry(date, fn ? fn(i) : {}));
  }
  return rows;
}

describe("assessReadiness", () => {
  it("stays green (neutral) when fewer than 7 baseline days exist", () => {
    const today = entry("2026-11-10", { sleep: 1, energy: 1 });
    const history = makeBaseline("2026-11-10", 6);
    const result = assessReadiness(today, history);
    expect(result.baselineReady).toBe(false);
    expect(result.baselineDays).toBe(6);
    expect(result.composite).toBeNull();
    expect(result.readiness).toBe("green");
    expect(result.effectiveReadiness).toBe("green");
    expect(result.hasActionableSuggestion).toBe(false);
    expect(result.reasons.map((r) => r.code)).toContain(
      "readiness_baseline_building",
    );
  });

  it("ignores history older than 28 days and entries on or after today", () => {
    const today = entry("2026-11-30", { sleep: 2, energy: 2 });
    const history = [
      entry("2026-11-01"), // 29 days ago — outside window
      ...makeBaseline("2026-11-30", 6),
      entry("2026-11-30"), // today — excluded from baseline
      entry("2026-12-01"), // future — excluded
    ];
    const result = assessReadiness(today, history);
    expect(result.baselineDays).toBe(6);
    expect(result.baselineReady).toBe(false);
  });

  it("classifies green, yellow and red from 28-day z-scores", () => {
    // Alternating 3 and 5 gives mean 4, stdDev 1 for sleep & energy;
    // soreness alternates 0 and 2 (inverted 3 and 1, mean 2, stdDev 1).
    const history = makeBaseline("2026-11-20", 14, (i) => ({
      sleep: i % 2 === 0 ? 5 : 3,
      energy: i % 2 === 0 ? 5 : 3,
      soreness:
        i % 2 === 0
          ? { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 }
          : { legs: 2, upperPush: 2, upperPull: 2, forearmsFingers: 2 },
    }));

    const green = assessReadiness(
      entry("2026-11-20", {
        sleep: 4,
        energy: 4,
        soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
      }),
      history,
    );
    expect(green.baselineReady).toBe(true);
    expect(green.composite).toBeCloseTo(0, 5);
    expect(green.readiness).toBe("green");
    expect(green.hasActionableSuggestion).toBe(false);
    expect(green.suggestions).toEqual([]);

    const yellow = assessReadiness(
      entry("2026-11-20", {
        sleep: 3,
        energy: 3,
        soreness: { legs: 2, upperPush: 2, upperPull: 2, forearmsFingers: 2 },
      }),
      history,
    );
    expect(yellow.composite).toBeCloseTo(-1, 5);
    expect(yellow.readiness).toBe("yellow");
    expect(yellow.effectiveReadiness).toBe("yellow");
    expect(yellow.hasActionableSuggestion).toBe(true);
    expect(yellow.suggestions.length).toBeGreaterThanOrEqual(3);

    const red = assessReadiness(
      entry("2026-11-20", {
        sleep: 2,
        energy: 2,
        soreness: { legs: 3, upperPush: 3, upperPull: 3, forearmsFingers: 3 },
      }),
      history,
    );
    expect(red.composite).toBeCloseTo(-2, 5);
    expect(red.readiness).toBe("red");
    expect(red.effectiveReadiness).toBe("red");
    expect(red.hasActionableSuggestion).toBe(true);
    expect(red.suggestions[0]).toContain("easy aerobic work");
  });

  it("includes motivation in the composite when provided and in baseline", () => {
    const history = makeBaseline("2026-11-20", 8, (i) => ({
      sleep: i % 2 === 0 ? 5 : 3,
      energy: i % 2 === 0 ? 5 : 3,
      soreness:
        i % 2 === 0
          ? { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 }
          : { legs: 2, upperPush: 2, upperPull: 2, forearmsFingers: 2 },
      motivation: i % 2 === 0 ? 5 : 3,
    }));

    const res = assessReadiness(
      entry("2026-11-20", {
        sleep: 4,
        energy: 4,
        soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
        motivation: 1, // z = -3 -> composite = (0 + 0 + 0 - 3) / 4 = -0.75 (yellow)
      }),
      history,
    );
    expect(res.zScores?.motivation).toBeCloseTo(-3, 5);
    expect(res.composite).toBeCloseTo(-0.75, 5);
    expect(res.readiness).toBe("yellow");
  });

  it("handles a flat baseline (zero variance) without NaN", () => {
    const history = makeBaseline("2026-11-20", 7);
    const same = assessReadiness(entry("2026-11-20"), history);
    expect(same.composite).toBe(0);
    expect(same.readiness).toBe("green");

    const drop = assessReadiness(
      entry("2026-11-20", { sleep: 2, energy: 2 }),
      history,
    );
    expect(Number.isFinite(drop.composite)).toBe(true);
    expect(drop.readiness).toBe("yellow");
  });

  it("elevates 4+/10 pain flags to red suggestions even before baseline is ready", () => {
    const today = entry("2026-11-10", {
      painFlags: [{ region: "shoulder", severity: 5 }],
    });
    const res = assessReadiness(today, []);
    expect(res.readiness).toBe("green");
    expect(res.effectiveReadiness).toBe("red");
    expect(res.severePain).toEqual([{ region: "shoulder", severity: 5 }]);
    expect(res.hasActionableSuggestion).toBe(true);
    expect(res.suggestions[0]).toContain("shoulder");
  });

  it("keeps 1–3/10 pain non-swapping with a freeze-progression note", () => {
    const today = entry("2026-11-10", {
      painFlags: [{ region: "low_back", severity: 2 }],
    });
    const res = assessReadiness(today, []);
    expect(res.effectiveReadiness).toBe("green");
    expect(res.mildPain).toEqual([{ region: "low_back", severity: 2 }]);
    expect(res.hasActionableSuggestion).toBe(false);
    expect(res.suggestions[0]).toContain("Freeze progression");
    expect(res.suggestions[0]).toContain("low back");
  });

  it("suggests seeing a clinician when the same pain flag persists 7+ days", () => {
    const history = makeBaseline("2026-11-20", 6, () => ({
      painFlags: [{ region: "knee", severity: 2 }],
    }));
    // 6 prior days (Nov 14..19) + today (Nov 20) = 7 days span.
    const sevenDays = assessReadiness(
      entry("2026-11-20", { painFlags: [{ region: "knee", severity: 2 }] }),
      history,
    );
    expect(sevenDays.persistentPain).toEqual(["knee"]);
    expect(
      sevenDays.suggestions.some((s) => s.includes("seeing a clinician")),
    ).toBe(true);

    // 5 prior days + today = 6 days -> not yet persistent.
    const sixDays = assessReadiness(
      entry("2026-11-20", { painFlags: [{ region: "knee", severity: 2 }] }),
      history.slice(1),
    );
    expect(sixDays.persistentPain).toEqual([]);
  });

  it("derives acceptedDailyReadiness for accepted check-ins and non-overridden mild pain", () => {
    const checkins = [
      {
        ...entry("2026-11-02", {
          painFlags: [{ region: "shoulder", severity: 5 }],
        }),
        suggestionAction: "accepted" as const,
        deletedAt: null,
      },
      {
        ...entry("2026-11-03", {
          painFlags: [{ region: "shoulder", severity: 5 }],
        }),
        suggestionAction: "overridden" as const,
        deletedAt: null,
      },
      {
        ...entry("2026-11-04", {
          painFlags: [{ region: "knee", severity: 2 }],
        }),
        suggestionAction: null,
        deletedAt: null,
      },
    ];
    const daily = acceptedDailyReadiness(checkins, "2026-11-02");
    expect(daily["2026-11-02"]).toEqual({
      readiness: "red",
      pain: [{ region: "shoulder", severity: 5 }],
    });
    expect(daily["2026-11-03"]).toBeUndefined();
    expect(daily["2026-11-04"]).toEqual({
      readiness: "green",
      pain: [{ region: "knee", severity: 2 }],
    });
  });
});
