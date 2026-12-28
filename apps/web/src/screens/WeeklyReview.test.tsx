// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  addDays,
  defaultSettings,
  localDateAt,
  newId,
  SETTINGS_ID,
  sessionLogId,
  weekId,
  weekStartOf,
  type Ascent,
  type Block,
  type PlannedItem,
  type PlannedSession,
  type Project,
  type SetLog,
  type SessionLog,
  type Template,
  type Week,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Navigation } from "../Navigation";
import { testExercise } from "../library/test-exercise";
import { readWeeklyClimbReview } from "../plan/climb-review";
import { readWeeklyLiftReview } from "../plan/lift-review";
import { deviceTimezone } from "../settings/settings";
import { weeklyReviewSeen } from "../settings/weekly-review-seen";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
});

const today = localDateAt(deviceTimezone(), Date.now());
const monday = weekStartOf(today);
const lastMonday = addDays(monday, -7);
const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const pushA: Template = {
  id: newId(),
  ...sync,
  name: "Push A",
  modality: "lift",
  intensityClass: "heavy",
  intent: "support",
  slots: [],
};

const session = (fields: Partial<PlannedSession>): PlannedSession => ({
  id: newId(),
  ...sync,
  weekId: weekId(lastMonday),
  date: lastMonday,
  slot: "am",
  modality: "lift",
  workoutType: "push_a",
  templateId: null,
  intent: "support",
  status: "planned",
  generatedBy: "engine@stub-1",
  ...fields,
});

const item = (
  plannedSessionId: string,
  fields: Partial<PlannedItem>,
): PlannedItem => ({
  id: newId(),
  ...sync,
  plannedSessionId,
  position: 0,
  kind: "exercise",
  exerciseId: null,
  targets: {},
  reasons: [],
  ...fields,
});

const log = (fields: Partial<SessionLog>): SessionLog => ({
  id: newId(),
  ...sync,
  plannedSessionId: null,
  modality: "lift",
  startedAt: 0,
  endedAt: 60 * 60 * 1000,
  localDate: monday,
  timezone: "UTC",
  rpe: null,
  notes: null,
  checked: [],
  ...fields,
});

const climbAscent = (
  id: string,
  grade: string,
  style: Ascent["style"],
  attempts: number,
  projectId: string | null,
): Ascent => ({
  id: newId(),
  ...sync,
  sessionLogId: id,
  projectId,
  grade,
  style,
  attempts,
  tags: [],
});

const block = (startDate: string): Block => ({
  id: newId(),
  ...sync,
  name: "Block",
  startDate,
  weekCount: 4,
  engineVersion: "test",
});

const week = (
  blockId: string,
  startDate: string,
  index: number,
  type: Week["type"],
): Week => ({
  id: weekId(startDate),
  ...sync,
  blockId,
  index,
  startDate,
  type,
  engineVersion: "test",
});

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.outbox.clear();
  localStorage.clear();
  await localDb.rows("template").put(pushA);
});
afterEach(cleanup);

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
    </MemoryRouter>,
  );
}

describe("WeeklyReview", () => {
  it("titles itself by last week's dates and marks the review seen", async () => {
    renderAt("/week/review");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Weekly review" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("region", { name: "Done vs planned" }),
    ).toBeTruthy();
    expect(weeklyReviewSeen()).toBe(monday);
  });

  it("shows this week's type and the deload countdown", async () => {
    const current = block(addDays(monday, -14));
    await localDb.rows("block").put(current);
    await localDb.rows("week").put(week(current.id, monday, 1, "loading"));
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "This week" }),
    );
    expect(region.getByText("Loading week")).toBeTruthy();
    expect(region.getByText("Next deload in 2 weeks.")).toBeTruthy();
  });

  it("says so when this week is a deload", async () => {
    const current = block(addDays(monday, -14));
    await localDb.rows("block").put(current);
    await localDb.rows("week").put(week(current.id, monday, 3, "deload"));
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "This week" }),
    );
    expect(await region.findByText("Deload week")).toBeTruthy();
    expect(region.queryByText(/deload in/i)).toBeNull();
  });

  it("counts done of planned, dropped and extras last week", async () => {
    const done = session({ modality: "lift" });
    const undone = session({ modality: "lift", date: addDays(lastMonday, 2) });
    const skipped = session({
      modality: "run",
      status: "skipped",
      date: addDays(lastMonday, 1),
    });
    await localDb.rows("planned_session").bulkPut([done, undone, skipped]);
    await localDb.rows("session_log").bulkPut([
      log({
        id: sessionLogId(done.id),
        plannedSessionId: done.id,
        localDate: done.date,
      }),
      // A long-ago log keeps the week from reading as a partial first week.
      log({ localDate: addDays(lastMonday, -14) }),
      log({ modality: "climb", localDate: addDays(lastMonday, 4) }),
    ]);
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "Done vs planned" }),
    );
    const cells = (name: string) =>
      within(region.getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(cells("Lifting")).toEqual(["1 of 2"]);
    expect(cells("Total")).toEqual(["1 of 2"]);
    expect(region.getByText("1 session dropped from the plan.")).toBeTruthy();
    expect(region.getByText("1 extra session not in the plan.")).toBeTruthy();
    expect(region.queryByText(/Partial week/)).toBeNull();
  });

  it("flags a partial first week with the day counting began", async () => {
    await localDb.rows("settings").put({
      ...defaultSettings("UTC", 0),
      ...sync,
      id: SETTINGS_ID,
      onboarding: {
        completedAt: Date.parse(`${addDays(lastMonday, 2)}T12:00:00Z`),
        lifts: [],
        run: null,
        climb: null,
      },
    });
    await localDb
      .rows("planned_session")
      .put(session({ modality: "lift", date: lastMonday }));
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "Done vs planned" }),
    );
    expect(await region.findByText(/Partial week: counted from /)).toBeTruthy();
  });

  it("words last week's load warnings as last week's", async () => {
    const hour = 60 * 60 * 1000;
    await localDb.rows("session_log").bulkPut([
      // A 300/week baseline over the four weeks before last week (the
      // oldest seeds the history; it isn't itself a baseline).
      ...[6, 5, 4, 3, 2].map((w) =>
        log({ localDate: addDays(monday, -7 * w), rpe: 5, endedAt: hour }),
      ),
      // Last week spikes to 900.
      log({ localDate: addDays(monday, -7), rpe: 15, endedAt: hour }),
    ]);
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "Training load" }),
    );
    expect(
      await region.findByRole("img", {
        name: /^Weekly training load: 5 weeks, \w+ \d+ to \w+ \d+, up to 900\.$/,
      }),
    ).toBeTruthy();
    expect(
      await region.findByText(
        "Last week's load is 200% above your 4-week average.",
      ),
    ).toBeTruthy();
    expect(region.getByText("4-week average: 300.")).toBeTruthy();
  });

  it("compares last week's running against the week before", async () => {
    const lastRun = log({
      modality: "run",
      localDate: addDays(monday, -6),
    });
    const earlierRun = log({
      modality: "run",
      localDate: addDays(monday, -13),
    });
    const thisRun = session({
      modality: "run",
      workoutType: "long",
      weekId: weekId(monday),
      date: addDays(monday, 5),
    });
    await localDb.rows("planned_session").put(thisRun);
    await localDb.rows("planned_item").put(
      item(thisRun.id, {
        targets: {
          workoutType: "long",
          distance: { value: 9, unit: "mi" },
          targetRpe: { min: 3, max: 5 },
        },
        reasons: ["The long run grows."],
      }),
    );
    await localDb.rows("session_log").bulkPut([lastRun, earlierRun]);
    await localDb.rows("run_log").bulkPut([
      {
        id: newId(),
        ...sync,
        sessionLogId: lastRun.id,
        workoutType: "easy",
        distanceValue: 6,
        distanceUnit: "mi",
        durationSec: 3000,
        avgHr: null,
        elevationValue: null,
        elevationUnit: null,
        rpe: 4,
        splits: [],
        completed: true,
      },
      {
        id: newId(),
        ...sync,
        sessionLogId: earlierRun.id,
        workoutType: "easy",
        distanceValue: 5,
        distanceUnit: "mi",
        durationSec: 2500,
        avgHr: null,
        elevationValue: null,
        elevationUnit: null,
        rpe: 4,
        splits: [],
        completed: true,
      },
    ]);
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "Running" }),
    );
    const cells = (name: string) =>
      within(region.getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(cells("Runs")).toEqual(["1", "1"]);
    expect(cells("Distance")).toEqual(["5 mi", "6 mi"]);
    expect(cells("Time")).toEqual(["41:40", "50:00"]);
    expect(cells("Avg pace")).toEqual(["8:20/mi", "8:20/mi"]);
    expect(await region.findByText(/Planned distance:/)).toBeTruthy();
    expect(await region.findByText("The long run grows.")).toBeTruthy();
  });

  it("dashes the running time for a week with no runs", async () => {
    const lastRun = log({
      modality: "run",
      localDate: addDays(monday, -6),
    });
    await localDb.rows("session_log").put(lastRun);
    await localDb.rows("run_log").put({
      id: newId(),
      ...sync,
      sessionLogId: lastRun.id,
      workoutType: "easy",
      distanceValue: 6,
      distanceUnit: "mi",
      durationSec: 3000,
      avgHr: null,
      elevationValue: null,
      elevationUnit: null,
      rpe: 4,
      splits: [],
      completed: true,
    });
    renderAt("/week/review");
    const region = within(
      await screen.findByRole("region", { name: "Running" }),
    );
    const time = within(
      (await region.findByRole("rowheader", { name: "Time" })).closest("tr")!,
    );
    expect(time.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "—",
      "50:00",
    ]);
  });

  it("shows last week's lift review and hard sets per muscle", async () => {
    const bench = testExercise({
      name: "Dumbbell Bench Press",
      equipment: ["dumbbell"],
      primaryMuscles: ["chest", "triceps"],
    });
    const fly = testExercise({
      name: "Cable Fly",
      equipment: ["cable"],
      primaryMuscles: ["chest"],
    });
    const plank = testExercise({
      name: "Plank",
      sourceId: "Plank",
      primaryMuscles: ["abs"],
    });
    const previous = session({
      date: addDays(monday, -7),
      templateId: null,
    });
    const previousLog = log({
      id: sessionLogId(previous.id),
      plannedSessionId: previous.id,
      localDate: previous.date,
      startedAt: 10,
      endedAt: 20,
    });
    const thisWeek = session({ templateId: pushA.id, date: monday });
    const onboardingSettings = {
      ...defaultSettings("UTC", 0),
      ...sync,
      id: SETTINGS_ID,
      onboarding: {
        completedAt: 0,
        lifts: [
          {
            exerciseId: bench.id,
            load: { value: 100, unit: "lb" as const },
            reps: 8,
            rir: 2,
          },
        ],
        run: null,
        climb: null,
      },
    };
    const targets = {
      sets: 3,
      load: { value: 140, unit: "lb" },
      band: null,
      repMin: 8,
      repMax: 10,
      targetRir: 2,
      restSec: 120,
    };
    const plannedItem = {
      id: newId(),
      ...sync,
      plannedSessionId: thisWeek.id,
      position: 0,
      kind: "exercise" as const,
      exerciseId: bench.id,
      targets,
      reasons: ["The plan set this target."],
    };
    const sets: SetLog[] = Array.from({ length: 3 }, (_, index) => ({
      id: newId(),
      ...sync,
      sessionLogId: previousLog.id,
      exerciseId: bench.id,
      index,
      loadValue: 135,
      loadUnit: "lb",
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      completedAt: 20 + index,
    }));
    const flySets: SetLog[] = Array.from({ length: 18 }, (_, index) => ({
      id: newId(),
      ...sync,
      sessionLogId: previousLog.id,
      exerciseId: fly.id,
      index: index + 3,
      loadValue: 45,
      loadUnit: "lb",
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      completedAt: 23 + index,
    }));
    const plankSets: SetLog[] = Array.from({ length: 3 }, (_, index) => ({
      id: newId(),
      ...sync,
      sessionLogId: previousLog.id,
      exerciseId: plank.id,
      index: index + 21,
      loadValue: null,
      loadUnit: null,
      band: null,
      reps: 30,
      rir: null,
      isWarmup: false,
      completedAt: 41 + index,
    }));
    await localDb.rows("exercise").bulkPut([bench, fly, plank]);
    await localDb.rows("settings").put(onboardingSettings);
    await localDb.rows("planned_session").bulkPut([previous, thisWeek]);
    await localDb.rows("planned_item").put(plannedItem);
    await localDb.rows("session_log").put(previousLog);
    await localDb.rows("set_log").bulkPut([...sets, ...flySets, ...plankSets]);

    const localReview = await readWeeklyLiftReview(monday);
    expect(localReview.exercises).toHaveLength(3);
    expect(localReview.muscles).toContainEqual({
      muscle: "chest",
      hardSets: 21,
      cap: 20,
    });

    renderAt("/week/review");
    const review = within(
      await screen.findByRole("region", { name: "Last week's lifting" }),
    );
    const exerciseRowElement = (
      await review.findByRole("heading", {
        level: 3,
        name: "Dumbbell Bench Press",
      })
    ).closest("li")!;
    const exerciseRow = within(exerciseRowElement);
    expect(exerciseRowElement.textContent).toContain(
      "Top set 135 lb × 8 · 3 sets · 24 reps",
    );
    expect(exerciseRowElement.textContent).toMatch(
      /e1RM \d+(?:\.\d+)? lb \(\+\d+(?:\.\d+)? lb\)/,
    );
    expect(exerciseRowElement.textContent).toContain(
      "This week: 3 × 8–10 · 140 lb · RIR 2 · rest 2:00",
    );
    expect(exerciseRow.getByText("The plan set this target.")).toBeTruthy();
    const plankRow = (
      await review.findByRole("heading", { level: 3, name: "Plank" })
    ).closest("li")!;
    expect(plankRow.textContent).toContain(
      "Top set Bodyweight × 30 s · 3 sets · 90 s total",
    );
    const muscles = within(
      review.getByRole("heading", { name: "Hard sets per muscle" })
        .parentElement!,
    );
    expect(muscles.getByText("Chest")).toBeTruthy();
    expect(muscles.getByText("Triceps")).toBeTruthy();
    expect(muscles.getByText("21 / 20")).toBeTruthy();
    expect(muscles.getByText("Over cap")).toBeTruthy();
    expect(muscles.getAllByText("3 / 20")).toHaveLength(2);
  });

  it("shows the empty lift review when last week has no working sets", async () => {
    renderAt("/week/review");
    const review = within(
      await screen.findByRole("region", { name: "Last week's lifting" }),
    );
    expect(
      await review.findByText("No lifting logged last week."),
    ).toBeTruthy();
  });

  it("shows last week's climbing review with separate grades and projects", async () => {
    const reviewMonday = weekStartOf(
      localDateAt("Pacific/Kiritimati", Date.now()),
    );
    const doneClimb = session({
      date: addDays(reviewMonday, -7),
      modality: "climb",
      workoutType: "limit",
    });
    const undoneClimb = session({
      date: addDays(reviewMonday, -5),
      modality: "climb",
      workoutType: "volume",
    });
    const unfinishedClimb = session({
      date: addDays(reviewMonday, -4),
      modality: "climb",
      workoutType: "volume",
    });
    const earlier = log({
      id: newId(),
      plannedSessionId: null,
      modality: "climb",
      localDate: addDays(reviewMonday, -8),
    });
    const lastWeek = log({
      id: sessionLogId(doneClimb.id),
      plannedSessionId: doneClimb.id,
      modality: "climb",
      localDate: doneClimb.date,
    });
    const unfinishedLog = log({
      id: newId(),
      plannedSessionId: unfinishedClimb.id,
      modality: "climb",
      localDate: unfinishedClimb.date,
      endedAt: null,
    });
    const deletedLog = log({
      id: newId(),
      plannedSessionId: undoneClimb.id,
      modality: "climb",
      localDate: undoneClimb.date,
      deletedAt: 1,
    });
    const boulderProject: Project = {
      id: newId(),
      ...sync,
      name: "Moon Crack",
      grade: "V4",
      status: "active",
      sentAt: null,
      notes: null,
    };
    const routeProject: Project = {
      id: newId(),
      ...sync,
      name: "Redpoint",
      grade: "5.10b",
      status: "sent",
      sentAt: 1,
      notes: null,
    };
    const manualProject: Project = {
      id: newId(),
      ...sync,
      name: "Manual Redpoint",
      grade: "5.9",
      status: "sent",
      sentAt: Date.parse(`${addDays(reviewMonday, -8)}T12:00:00Z`),
      notes: null,
    };
    const onboardingSettings = {
      ...defaultSettings("Pacific/Kiritimati", 0),
      ...sync,
      id: SETTINGS_ID,
      onboarding: {
        completedAt: Date.parse(`${addDays(reviewMonday, -9)}T12:00:00Z`),
        lifts: [],
        run: null,
        climb: {
          discipline: "boulder" as const,
          limitGrade: "V4",
          volumeGrade: "V2",
        },
      },
    };
    const deletedProject: Project = {
      id: newId(),
      ...sync,
      deletedAt: 1,
      name: "Discarded",
      grade: "V4",
      status: "dropped",
      sentAt: null,
      notes: null,
    };
    await localDb
      .rows("planned_session")
      .bulkPut([doneClimb, undoneClimb, unfinishedClimb]);
    await localDb
      .rows("session_log")
      .bulkPut([earlier, lastWeek, unfinishedLog, deletedLog]);
    await localDb
      .rows("ascent")
      .bulkPut([
        climbAscent(earlier.id, "V3", "send", 1, boulderProject.id),
        climbAscent(earlier.id, "5.10a", "send", 1, routeProject.id),
        climbAscent(lastWeek.id, "V4", "send", 2, boulderProject.id),
        climbAscent(lastWeek.id, "V3", "attempt", 3, boulderProject.id),
        climbAscent(lastWeek.id, "V2", "attempt", 1, deletedProject.id),
        climbAscent(lastWeek.id, "5.10b", "send", 1, routeProject.id),
        climbAscent(lastWeek.id, "5.9", "attempt", 2, manualProject.id),
      ]);
    await localDb
      .rows("project")
      .bulkPut([boulderProject, routeProject, manualProject, deletedProject]);
    await localDb.rows("settings").put(onboardingSettings);

    const localReview = await readWeeklyClimbReview(reviewMonday);
    expect(localReview.sessions).toEqual({ done: 1, planned: 3 });
    expect(localReview.scales[0]?.limit).toMatchObject({
      before: "V4",
      after: "V4",
    });
    expect(localReview.scales.map(({ discipline }) => discipline)).toEqual([
      "boulder",
      "route",
    ]);

    renderAt("/week/review");
    const review = within(
      await screen.findByRole("region", { name: "Last week's climbing" }),
    );
    const liftReview = await screen.findByRole("region", {
      name: "Last week's lifting",
    });
    expect(
      liftReview.compareDocumentPosition(
        screen.getByRole("region", { name: "Last week's climbing" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(await review.findByText("Sessions: 1 of 3 planned.")).toBeTruthy();
    expect(
      review.getByRole("heading", { name: "Bouldering (V-scale)" }),
    ).toBeTruthy();
    expect(review.getByRole("heading", { name: "Routes (YDS)" })).toBeTruthy();
    expect(
      within(
        review.getByRole("table", {
          name: "Bouldering (V-scale) send pyramid",
        }),
      ).getByRole("rowheader", { name: "V4" }),
    ).toBeTruthy();
    expect(
      within(
        review.getByRole("table", { name: "Routes (YDS) send pyramid" }),
      ).getByRole("rowheader", { name: "5.10b" }),
    ).toBeTruthy();
    expect(
      review.getByText("Moon Crack V4: 5 attempts over 1 session, sent"),
    ).toBeTruthy();
    expect(
      review.getByText("Redpoint 5.10b: 1 attempt over 1 session, sent"),
    ).toBeTruthy();
    expect(
      review.getByText("Manual Redpoint 5.9: 2 attempts over 1 session, sent"),
    ).toBeTruthy();
    expect(review.queryByText(/Discarded/)).toBeNull();
  });
});
