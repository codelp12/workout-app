import type { Onboarding, ProjectStatus } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG, type ClimbWorkoutType } from "../config.js";
import type { ClimbSessionLog } from "./state.js";
import { reviewClimbWeek, type ClimbReviewInput } from "./review.js";

const weekStart = "2026-11-09";
const onboarding: Onboarding = {
  completedAt: Date.parse("2026-11-01T12:00:00Z"),
  lifts: [],
  run: null,
  climb: { discipline: "boulder", limitGrade: "V4", volumeGrade: "V2" },
};

const send = (
  grade: string,
  attempts = 1,
  projectId?: string,
): ClimbSessionLog["ascents"][number] => ({
  grade,
  style: "send",
  attempts,
  ...(projectId ? { projectId } : {}),
});

const attempt = (
  grade: string,
  attempts = 1,
  projectId?: string,
): ClimbSessionLog["ascents"][number] => ({
  grade,
  style: "attempt",
  attempts,
  ...(projectId ? { projectId } : {}),
});

const session = (
  localDate: string,
  ascents: ClimbSessionLog["ascents"],
  options: { workoutType?: ClimbWorkoutType; held?: true } = {},
): ClimbSessionLog => ({
  session: { localDate },
  ...options,
  ascents,
});

const project = (
  id: string,
  name: string,
  grade: string,
  status: ProjectStatus = "active",
): ClimbReviewInput["projects"][number] => ({
  id,
  name,
  grade,
  status,
  sentAt: null,
});

const review = (
  overrides: Partial<ClimbReviewInput> = {},
): ReturnType<typeof reviewClimbWeek> =>
  reviewClimbWeek({
    weekStart,
    onboarding: null,
    onboardingDate: null,
    logs: [],
    planned: [],
    projects: [],
    config: ENGINE_CONFIG.climb,
    ...overrides,
  });

describe("reviewClimbWeek", () => {
  it("includes setup grades when reviewing the first week", () => {
    const scale = review({
      onboarding,
      onboardingDate: "2026-11-01",
      logs: [session("2026-11-03", [attempt("V3", 2)])],
    }).scales[0]!;

    expect(scale.limit).toEqual({
      before: "V4",
      after: "V4",
      reason: "Held at V4.",
    });
    expect(scale.hardAttempts).toEqual({ last: 2, before: 0 });
  });

  it("keeps scales separate and summarizes sessions, pyramids and projects", () => {
    const result = review({
      logs: [
        session("2026-10-30", [send("V3"), send("5.10a")]),
        session("2026-11-03", [
          send("V4", 2, "boulder-project"),
          send("5.10b", 1, "route-project"),
        ]),
        session("2026-11-06", [
          attempt("V5", 3, "boulder-project"),
          send("5.10a", 1, "route-project"),
        ]),
      ],
      planned: [
        { date: "2026-11-02", workoutType: "limit", done: true },
        { date: "2026-11-06", workoutType: "volume", done: false },
        { date: "2026-11-09", workoutType: "limit", done: true },
      ],
      projects: [
        project("boulder-project", "Moon Crack", "V4"),
        project("route-project", "Redpoint", "5.10a", "sent"),
        project("untouched", "Quiet Wall", "V7"),
      ],
    });

    expect(result.sessions).toEqual({ done: 1, planned: 2 });
    expect(result.scales.map(({ discipline }) => discipline)).toEqual([
      "boulder",
      "route",
    ]);
    expect(result.scales[0]).toMatchObject({
      sends: { last: 1, before: 1 },
      hardest: { last: "V4", before: "V3" },
      pyramid: [
        { grade: "V4", last: 1, before: 0 },
        { grade: "V3", last: 0, before: 1 },
      ],
      projects: [
        {
          id: "boulder-project",
          name: "Moon Crack",
          grade: "V4",
          attempts: 5,
          sessions: 2,
          sent: true,
        },
      ],
    });
    expect(result.scales[1]).toMatchObject({
      sends: { last: 2, before: 1 },
      hardest: { last: "5.10b", before: "5.10a" },
      pyramid: [
        { grade: "5.10b", last: 1, before: 0 },
        { grade: "5.10a", last: 1, before: 1 },
      ],
      projects: [
        {
          id: "route-project",
          name: "Redpoint",
          grade: "5.10a",
          attempts: 2,
          sessions: 2,
          sent: true,
        },
      ],
    });
  });

  it("explains limit grade increases, decreases and holds", () => {
    const up = review({
      logs: [
        session("2026-11-01", [send("V4")]),
        session("2026-11-03", [send("V5"), send("V5"), send("V5")]),
      ],
    }).scales[0]!;
    expect(up.limit).toEqual({
      before: "V4",
      after: "V5",
      reason: "Up to V5: 3 sends at V5 in the last 6 weeks.",
    });

    const down = review({
      logs: [
        session("2026-09-21", [send("V4")]),
        session("2026-10-30", [send("V3")]),
      ],
    }).scales[0]!;
    expect(down.limit).toEqual({
      before: "V4",
      after: "V3",
      reason: "Down to V3: no send at V4 in the last 6 weeks.",
    });

    const held = review({
      logs: [session("2026-10-30", [send("V3")])],
    }).scales[0]!;
    expect(held.limit).toEqual({
      before: "V3",
      after: "V3",
      reason: "Held at V3.",
    });
  });

  it("explains volume grade changes using its one-session send threshold", () => {
    const up = review({
      logs: [
        session("2026-10-28", [send("5.8"), send("5.8"), send("5.8")]),
        session("2026-11-03", [send("5.9"), send("5.9"), send("5.9")]),
      ],
    }).scales[0]!;
    expect(up.volume).toEqual({
      before: "5.8",
      after: "5.9",
      reason: "Up to 5.9: your limit grade rose, and volume can go up to it.",
    });

    const uncapped = review({
      logs: [
        session("2026-10-28", [send("5.9")]),
        session("2026-10-28", [send("5.8"), send("5.8"), send("5.8")]),
        session("2026-11-03", [send("5.9"), send("5.9"), send("5.9")]),
      ],
    }).scales[0]!;
    expect(uncapped.volume).toEqual({
      before: "5.8",
      after: "5.9",
      reason:
        "Up to 5.9: 3+ sends at 5.9 or harder in one session in the last 3 weeks.",
    });

    const down = review({
      logs: [
        session("2026-10-12", [send("5.9"), send("5.9"), send("5.9")]),
        session("2026-11-03", [send("5.8"), send("5.8"), send("5.8")]),
      ],
    }).scales[0]!;
    expect(down.volume).toEqual({
      before: "5.9",
      after: "5.8",
      reason:
        "Down to 5.8: no session with 3+ sends at 5.9 or harder in the last 3 weeks.",
    });
  });

  it("explains when a rising limit uncaps the volume grade", () => {
    const result = review({
      config: {
        ...ENGINE_CONFIG.climb,
        level: { ...ENGINE_CONFIG.climb.level, limitDays: 7 },
      },
      logs: [
        session("2026-10-20", [send("V4"), send("V4"), send("V4")]),
        session("2026-10-30", [send("V3")]),
        session("2026-11-03", [send("V4")]),
      ],
    }).scales[0]!;

    expect(result.limit).toMatchObject({ before: "V3", after: "V4" });
    expect(result.volume).toEqual({
      before: "V3",
      after: "V4",
      reason: "Up to V4: your limit grade rose, and volume can go up to it.",
    });
  });

  it("counts held sends and project progress normally", () => {
    const result = review({
      logs: [
        session("2026-10-20", [send("V3")]),
        session(
          "2026-11-03",
          [send("V4", 2, "project"), attempt("V3", 3, "project")],
          { workoutType: "limit", held: true },
        ),
      ],
      projects: [project("project", "Roof", "V4")],
    });

    expect(result.scales[0]).toMatchObject({
      limit: {
        before: "V3",
        after: "V4",
        reason: "Up to V4: 1 send at V4 in the last 6 weeks.",
      },
      hardAttempts: { last: 5, before: 0 },
      sends: { last: 1, before: 0 },
      projects: [
        {
          id: "project",
          name: "Roof",
          grade: "V4",
          attempts: 5,
          sessions: 1,
          sent: true,
        },
      ],
    });
  });

  it("counts a project marked sent last week even without a send", () => {
    const result = review({
      logs: [session("2026-11-03", [attempt("V4", 2, "project")])],
      projects: [
        {
          ...project("project", "Roof", "V4", "sent"),
          sentAt: "2026-11-05",
        },
      ],
    });

    expect(result.scales[0]?.projects).toMatchObject([
      {
        id: "project",
        attempts: 2,
        sessions: 1,
        sent: true,
      },
    ]);
  });

  it("sums hard attempts separately for both comparison weeks", () => {
    const result = review({
      logs: [
        session("2026-10-20", [send("V4")]),
        session("2026-10-30", [attempt("V3", 2), attempt("V2", 4)]),
        session("2026-11-03", [attempt("V3", 3), attempt("V2", 5)]),
      ],
    });

    expect(result.scales[0]?.hardAttempts).toEqual({ last: 3, before: 2 });
  });

  it("returns no scales or grades when there are no climbing logs", () => {
    expect(review()).toEqual({
      sessions: { done: 0, planned: 0 },
      scales: [],
    });
  });

  it("reports no grade yet for a scale with attempts but no sends", () => {
    const scale = review({
      logs: [session("2026-11-03", [attempt("V2", 4)])],
    }).scales[0]!;
    expect(scale.limit).toMatchObject({
      before: null,
      after: null,
      reason: "No grade yet.",
    });
    expect(scale.volume.reason).toBe("No grade yet.");
  });
});
