import {
  addDays,
  DEFAULT_AVAILABILITY,
  defaultSettings,
  newId,
  type PlannedSession,
} from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { computeWeekSchedules, isRaceSession } from "./schedule-ui";
import type { SessionView } from "./sessions";

const MONDAY = "2026-11-09";
const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

function makeView(fields: Partial<PlannedSession>, title: string): SessionView {
  const session: PlannedSession = {
    id: newId(),
    ...sync,
    weekId: null,
    date: MONDAY,
    slot: "am",
    modality: "lift",
    workoutType: "push_a",
    templateId: null,
    intent: "support",
    status: "planned",
    generatedBy: "engine@v1",
    ...fields,
  };
  return {
    session,
    planned: { date: session.date, slot: session.slot },
    combinedWith: [],
    inProgress: false,
    combineCandidates: [],
    title,
    items: [],
    exerciseNames: new Map(),
  };
}

describe("schedule-ui", () => {
  it("pins scheduled race sessions across all alternate plans", () => {
    const raceDate = addDays(MONDAY, 5); // Saturday
    const settings = {
      ...defaultSettings("UTC", 0),
      availability: DEFAULT_AVAILABILITY,
      goals: {
        race: {
          name: "Fall 10K",
          distanceValue: 10,
          distanceUnit: "km" as const,
          date: raceDate,
        },
        targetLifts: [],
      },
    };
    const race = makeView(
      {
        date: raceDate,
        slot: "am",
        modality: "run",
        workoutType: "time_trial",
        intent: "key",
      },
      "Time trial",
    );
    const push = makeView(
      { date: MONDAY, slot: "am", modality: "lift", workoutType: "push_a" },
      "Push A",
    );
    const climb = makeView(
      {
        date: addDays(MONDAY, 2),
        slot: "pm",
        modality: "climb",
        workoutType: "limit",
        intent: "key",
      },
      "Limit climb",
    );
    expect(isRaceSession(race, settings)).toBe(true);
    const { options } = computeWeekSchedules(
      [race, push, climb],
      [],
      settings,
      MONDAY,
      MONDAY,
    );
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      const placed = option.placements.find((p) => p.key === race.session.id)!;
      expect(placed.weekday).toBe(6);
      expect(placed.slot).toBe("am");
    }
  });

  it("never backdates upcoming workouts into past days midweek", () => {
    const settings = {
      ...defaultSettings("UTC", 0),
      availability: DEFAULT_AVAILABILITY,
    };
    const wednesday = addDays(MONDAY, 2); // weekday 3
    const pastDone = makeView(
      {
        date: MONDAY,
        slot: "am",
        modality: "lift",
        workoutType: "push_a",
        status: "done",
      },
      "Push A",
    );
    const upcomingLift = makeView(
      {
        date: addDays(MONDAY, 3),
        slot: "am",
        modality: "lift",
        workoutType: "pull_a",
      },
      "Pull A",
    );
    const upcomingClimb = makeView(
      {
        date: addDays(MONDAY, 4),
        slot: "pm",
        modality: "climb",
        workoutType: "limit",
      },
      "Limit climb",
    );
    const { options } = computeWeekSchedules(
      [pastDone, upcomingLift, upcomingClimb],
      [],
      settings,
      MONDAY,
      wednesday,
    );
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      const liftPlacement = option.placements.find(
        (p) => p.key === upcomingLift.session.id,
      )!;
      const climbPlacement = option.placements.find(
        (p) => p.key === upcomingClimb.session.id,
      )!;
      expect(liftPlacement.weekday).toBeGreaterThanOrEqual(3);
      expect(climbPlacement.weekday).toBeGreaterThanOrEqual(3);
    }
  });
});
