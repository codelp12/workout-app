import "fake-indexeddb/auto";
import {
  addDays,
  DEFAULT_AVAILABILITY,
  defaultSettings,
  dropOverrideId,
  moveOverrideId,
  newId,
  type PlannedSession,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { openLocalDb } from "../sync/local-db";
import {
  applyReplanResult,
  applyScheduleOption,
  computeWeekSchedules,
  isRaceSession,
} from "./schedule-ui";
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

describe("replan persistence", () => {
  const db = openLocalDb(`schedule-ui-test-${newId()}`);
  const availability = (am: boolean, pm: boolean) =>
    Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1,
      am: index === 0 ? am : false,
      pm: index === 0 ? pm : false,
      gym: false,
    }));
  const mondayOnly = {
    ...defaultSettings("UTC", 0),
    availability: availability(true, false),
  };
  const mondaySlots = {
    ...defaultSettings("UTC", 0),
    availability: availability(true, true),
  };

  beforeEach(async () => {
    await Promise.all([
      db.rows("planned_session").clear(),
      db.rows("plan_override").clear(),
      db.outbox.clear(),
    ]);
  });

  it("persists capacity-drop reasons for dropped and combined sessions", async () => {
    const kept = makeView(
      { date: MONDAY, slot: "am", intent: "key" },
      "Heavy Push",
    );
    const combined = makeView(
      {
        date: addDays(MONDAY, 2),
        slot: "pm",
        workoutType: "pull_a",
      },
      "Pull A",
    );
    const dropped = {
      ...makeView(
        {
          date: addDays(MONDAY, 2),
          slot: "pm",
          workoutType: "legs_a",
        },
        "Legs A",
      ),
      combinedWith: [combined.session.id],
    };
    await db
      .rows("planned_session")
      .bulkPut([dropped.session, combined.session]);

    const { replan } = computeWeekSchedules(
      [kept, dropped],
      [],
      mondayOnly,
      MONDAY,
      MONDAY,
    );
    const reason = replan?.dropped.find(
      (entry) => entry.key === dropped.session.id,
    )?.reason;
    expect(reason).toMatch(/^Dropped support session/);

    await applyReplanResult(
      db,
      [kept, dropped],
      mondayOnly,
      MONDAY,
      MONDAY,
      replan!,
    );

    for (const id of [dropped.session.id, combined.session.id]) {
      expect((await db.rows("planned_session").get(id))?.status).toBe(
        "skipped",
      );
      const override = await db.rows("plan_override").get(dropOverrideId(id));
      expect(override).toMatchObject({
        kind: "drop",
        plannedSessionId: id,
        data: { reason },
        deletedAt: null,
      });
      expect(
        (await db.outbox.toArray()).some(
          (op) => op.entity === "plan_override" && op.opId === override!.opId,
        ),
      ).toBe(true);
    }

    const recomputed = computeWeekSchedules(
      [
        kept,
        {
          ...dropped,
          session: { ...dropped.session, status: "skipped" },
        },
      ],
      [],
      mondayOnly,
      MONDAY,
      MONDAY,
    );
    expect(
      recomputed.replan?.dropped.some(
        (entry) => entry.key === dropped.session.id,
      ),
    ).toBe(false);
    expect(
      recomputed.replan?.moved.some(
        (entry) => entry.key === dropped.session.id,
      ),
    ).toBe(false);
  });

  it("stores moved reasons and keeps them when an unchanged option reapplies", async () => {
    const upcoming = makeView(
      { date: MONDAY, slot: "am", workoutType: "pull_a" },
      "Pull A",
    );
    const reason =
      "Moved from Monday AM to Tuesday AM after schedule move (Tuesday AM: Pull A is clear of limit climbing.)";
    const replan = {
      placements: [
        {
          key: upcoming.session.id,
          weekday: 2,
          slot: "am" as const,
          explanation: reason,
        },
      ],
      moved: [
        {
          key: upcoming.session.id,
          fromWeekday: 1,
          fromSlot: "am" as const,
          toWeekday: 2,
          toSlot: "am" as const,
          byOwner: false,
          reason,
        },
      ],
      dropped: [],
      evaluation: { feasible: true, violations: [], score: 0, penalties: [] },
      alternates: [],
    };

    await applyReplanResult(
      db,
      [upcoming],
      mondaySlots,
      MONDAY,
      MONDAY,
      replan,
    );
    const first = await db
      .rows("plan_override")
      .get(moveOverrideId(upcoming.session.id));
    expect(first?.data).toMatchObject({
      date: addDays(MONDAY, 1),
      slot: "am",
      reason,
    });

    const alreadyPlaced = {
      ...upcoming,
      session: {
        ...upcoming.session,
        date: addDays(MONDAY, 1),
        slot: "am" as const,
      },
    };
    await applyScheduleOption(
      db,
      [alreadyPlaced],
      mondaySlots,
      MONDAY,
      MONDAY,
      {
        placements: [
          {
            key: upcoming.session.id,
            weekday: 2,
            slot: "am",
            explanation: "",
          },
        ],
        score: 0,
        penalties: [],
      },
    );
    const second = await db
      .rows("plan_override")
      .get(moveOverrideId(upcoming.session.id));
    expect(second).toMatchObject({
      opId: first!.opId,
      data: { date: addDays(MONDAY, 1), slot: "am", reason },
    });
  });
});
