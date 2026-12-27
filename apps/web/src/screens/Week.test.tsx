// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addDays,
  defaultSettings,
  localDateAt,
  moveOverrideId,
  newId,
  SETTINGS_ID,
  sessionLogId,
  weekStartOf,
  type Ascent,
  type PlannedSession,
  type PlanOverride,
  type Project,
  type SetLog,
  type SessionLog,
  type Template,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Navigation } from "../Navigation";
import { testExercise } from "../library/test-exercise";
import { readWeeklyClimbReview } from "../plan/climb-review";
import { readWeeklyLiftReview } from "../plan/lift-review";
import { formatLongDate, formatShortDay } from "../plan/sessions";
import { deviceTimezone } from "../settings/settings";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
});

const today = localDateAt(deviceTimezone(), Date.now());
const monday = weekStartOf(today);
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
  weekId: null,
  date: monday,
  slot: "am",
  modality: "lift",
  workoutType: "push_a",
  templateId: null,
  intent: "support",
  status: "planned",
  generatedBy: "engine@stub-1",
  ...fields,
});

const push = session({ templateId: pushA.id });
const run = session({
  date: addDays(monday, 2),
  slot: "pm",
  modality: "run",
  workoutType: "easy",
});
const climb = session({
  date: addDays(monday, 4),
  slot: "pm",
  modality: "climb",
  workoutType: "limit",
});

const log = (fields: Partial<SessionLog>): SessionLog => ({
  id: newId(),
  ...sync,
  plannedSessionId: null,
  modality: "lift",
  startedAt: 0,
  endedAt: 1,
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

beforeEach(async () => {
  await Promise.all(
    (
      [
        "planned_session",
        "planned_item",
        "plan_override",
        "session_log",
        "set_log",
        "ascent",
        "project",
        "exercise",
        "settings",
        "template",
      ] as const
    ).map((t) => localDb.rows(t).clear()),
  );
  await localDb.outbox.clear();
  await localDb.rows("template").put(pushA);
  await localDb.rows("planned_session").bulkPut([push, run, climb]);
});
afterEach(cleanup);

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
    </MemoryRouter>,
  );
}

const day = async (offset: number) =>
  within(
    await screen.findByRole("listitem", {
      name: formatLongDate(addDays(monday, offset)),
    }),
  );

const radio = (group: string, name: string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", {
    name,
  });

describe("Week", () => {
  it("shows the week's sessions by day and slot", async () => {
    renderAt("/week");
    const mon = await day(0);
    expect(await mon.findByRole("button", { name: "Push A, AM" })).toBeTruthy();
    expect(mon.getByText("PM: nothing planned")).toBeTruthy();
    expect(
      (await day(2)).getByRole("button", { name: "Easy run, PM" }),
    ).toBeTruthy();
    expect(
      (await day(4)).getByRole("button", { name: "Limit climb, PM" }),
    ).toBeTruthy();
    const current = screen
      .getAllByRole("listitem")
      .find((li) => li.getAttribute("aria-current") === "date");
    expect(current?.getAttribute("aria-label")).toBe(formatLongDate(today));
  });

  it("keeps the short combine hint when several lifts are available", async () => {
    await localDb
      .rows("planned_session")
      .bulkPut([
        session({ workoutType: "pull_a" }),
        session({ workoutType: "legs_a" }),
      ]);
    renderAt("/week");
    const button = await (
      await day(0)
    ).findByRole("button", {
      name: "Push A, AM, can combine",
    });
    expect(within(button).getByText("Can combine")).toBeTruthy();
    expect(button.textContent).not.toContain("Pull A");
  });

  it("filters to one modality, in the URL", async () => {
    const user = userEvent.setup();
    renderAt("/week");
    await (await day(0)).findByRole("button", { name: "Push A, AM" });
    await user.click(radio("Show", "Running"));
    expect(
      await screen.findByRole("button", { name: "Easy run, PM" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Push A, AM" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Limit climb, PM" }),
    ).toBeNull();
    const tally = within(
      screen.getByRole("region", { name: "Last week vs this week" }),
    );
    expect(tally.getByRole("rowheader", { name: "Running" })).toBeTruthy();
    expect(tally.queryByRole("rowheader", { name: "Lifting" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Last week's lifting" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Last week's climbing" }),
    ).toBeNull();

    cleanup();
    renderAt("/week?show=climb");
    expect(
      await screen.findByRole("button", { name: "Limit climb, PM" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Easy run, PM" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Last week's lifting" }),
    ).toBeNull();
    expect(
      await screen.findByRole("region", { name: "Last week's climbing" }),
    ).toBeTruthy();
    expect(
      await within(
        screen.getByRole("region", { name: "Last week's climbing" }),
      ).findByText("No climbing logged last week."),
    ).toBeTruthy();

    cleanup();
    renderAt("/week?show=lift");
    expect(
      await screen.findByRole("region", { name: "Last week's lifting" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Last week's climbing" }),
    ).toBeNull();
  });

  it("moves a session as a synced override and can put it back", async () => {
    const user = userEvent.setup();
    renderAt("/week");
    await user.click(
      await (await day(0)).findByRole("button", { name: "Push A, AM" }),
    );
    const sheet = within(await screen.findByRole("dialog", { name: "Push A" }));
    const move = sheet.getByRole("button", { name: "Move" });
    expect((move as HTMLButtonElement).disabled).toBe(true);
    await user.click(radio("Day", formatShortDay(addDays(monday, 5))));
    await user.click(radio("Time", "PM"));
    await user.click(move);

    const sat = await day(5);
    expect(
      await sat.findByRole("button", { name: "Push A, PM, moved" }),
    ).toBeTruthy();
    expect(
      (await day(0)).queryByRole("button", { name: /^Push A/ }),
    ).toBeNull();

    const override = await localDb
      .rows("plan_override")
      .get(moveOverrideId(push.id));
    expect(override).toMatchObject({
      kind: "move",
      plannedSessionId: push.id,
      data: { date: addDays(monday, 5), slot: "pm" },
      deletedAt: null,
    });
    const ops = await localDb.outbox.toArray();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({
      entity: "plan_override",
      opId: override!.opId,
    });

    await user.click(sat.getByRole("button", { name: "Push A, PM, moved" }));
    const again = within(await screen.findByRole("dialog", { name: "Push A" }));
    expect(again.getByText(/^Planned for /)).toBeTruthy();
    await user.click(again.getByRole("button", { name: "Put back" }));
    expect(
      await (await day(0)).findByRole("button", { name: "Push A, AM" }),
    ).toBeTruthy();
    const removed = await localDb
      .rows("plan_override")
      .get(moveOverrideId(push.id));
    expect(removed?.deletedAt).not.toBeNull();
  });

  it("labels an open log and offers to resume it", async () => {
    await localDb.rows("session_log").put(
      log({
        id: sessionLogId(push.id),
        plannedSessionId: push.id,
        endedAt: null,
      }),
    );
    const user = userEvent.setup();
    renderAt("/week");
    await user.click(
      await screen.findByRole("button", { name: "Push A, AM, In progress" }),
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Resume session",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Lift player" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Workout overview" }),
    ).toBeNull();
  });

  it("keeps finished sessions in place", async () => {
    const user = userEvent.setup();
    await localDb
      .rows("planned_session")
      .put({ ...run, status: "done", updatedAt: 1 });
    renderAt("/week");
    await user.click(
      await (await day(2)).findByRole("button", { name: "Easy run, PM, Done" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Easy run" }),
    );
    expect(sheet.getByText("Done sessions stay where they are.")).toBeTruthy();
    expect(sheet.queryByRole("button", { name: "Move" })).toBeNull();
  });

  it("compares sessions done of planned with last week", async () => {
    const lastWeek = addDays(monday, -7);
    await localDb
      .rows("planned_session")
      .bulkPut([
        session({ date: lastWeek }),
        session({ date: addDays(lastWeek, 1) }),
      ]);
    await localDb
      .rows("session_log")
      .bulkPut([
        log({ localDate: lastWeek }),
        log({ localDate: addDays(lastWeek, 1), endedAt: null }),
        log({ localDate: monday }),
        log({ localDate: monday, deletedAt: 1 }),
      ]);
    renderAt("/week");
    const lifting = within(
      (await screen.findByRole("rowheader", { name: "Lifting" })).closest(
        "tr",
      )!,
    );
    expect(lifting.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "1 of 2",
      "1 of 1",
    ]);
    const running = within(
      screen.getByRole("rowheader", { name: "Running" }).closest("tr")!,
    );
    expect(running.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "–",
      "0 of 1",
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
      plannedSessionId: push.id,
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
    await localDb.rows("planned_session").put(previous);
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

    renderAt("/week");
    const reviewElement = await screen.findByRole("region", {
      name: "Last week's lifting",
    });
    const review = within(reviewElement);
    expect(
      screen
        .getByRole("list", { name: "Days" })
        .compareDocumentPosition(reviewElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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
    renderAt("/week");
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
    await localDb.rows("planned_session").clear();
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

    renderAt("/week");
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

  it("shows live constraint warnings when moving and allows owner override", async () => {
    const user = userEvent.setup();
    renderAt("/week");
    await user.click(
      await screen.findByRole("button", { name: "Limit climb, PM" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Limit climb" }),
    );
    // Move Limit climb onto Monday AM where Push A already sits.
    await user.click(radio("Day", formatShortDay(monday)));
    await user.click(radio("Time", "AM"));
    const alert = await sheet.findByRole("alert");
    expect(alert.textContent).toContain("Constraint warnings");
    // Owner can still override.
    await user.click(sheet.getByRole("button", { name: "Move" }));
    expect(
      await (
        await day(0)
      ).findByRole("button", {
        name: "Limit climb, AM, moved",
      }),
    ).toBeTruthy();
  });

  it("lets the owner pick and apply an alternate schedule", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${monday}T12:00:00`));
    try {
      const user = userEvent.setup();
      renderAt("/week");
      await user.click(
        await screen.findByRole("button", { name: "Alternate plans" }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: "Alternate plans" }),
      );
      expect(dialog.getByText("Best plan")).toBeTruthy();
      expect(dialog.getByText("Alternate 1")).toBeTruthy();
      const applyButtons = dialog.getAllByRole("button", { name: "Apply" });
      await user.click(applyButtons[1]!);
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Alternate plans" }),
        ).toBeNull();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows this week's training load, the average and a spike warning", async () => {
    const hour = 60 * 60 * 1000;
    await localDb.rows("session_log").bulkPut([
      // A 5-week baseline of 300 a week (the oldest isn't itself a baseline).
      ...[5, 4, 3, 2, 1].map((w) =>
        log({ localDate: addDays(monday, -7 * w), rpe: 5, endedAt: hour }),
      ),
      // This week: a hard lift and a climb, 900 against a 300 average.
      log({ rpe: 10, endedAt: hour }),
      log({
        modality: "climb",
        localDate: addDays(monday, 2),
        rpe: 5,
        endedAt: hour,
      }),
    ]);
    renderAt("/week");
    const region = within(
      await screen.findByRole("region", { name: "Training load" }),
    );
    const cells = (name: string) =>
      within(region.getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(
      await region.findByRole("rowheader", { name: "Total" }),
    ).toBeTruthy();
    expect(cells("Lifting")).toEqual(["300", "600"]);
    expect(cells("Climbing")).toEqual(["0", "300"]);
    expect(cells("Total")).toEqual(["300", "900"]);
    expect(region.queryByRole("rowheader", { name: "Running" })).toBeNull();
    expect(region.getByText("4-week average: 300.")).toBeTruthy();
    expect(
      region.getByText("This week's load is 200% above your 4-week average."),
    ).toBeTruthy();
    expect(
      region.getByText("A heads-up, not an injury prediction."),
    ).toBeTruthy();
    expect(region.getByText("Load is session RPE × minutes.")).toBeTruthy();
  });

  it("shows zero load and the history note when there's no baseline", async () => {
    renderAt("/week");
    const region = within(
      await screen.findByRole("region", { name: "Training load" }),
    );
    const total = within(
      (await region.findByRole("rowheader", { name: "Total" })).closest("tr")!,
    );
    expect(total.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "0",
      "0",
    ]);
    expect(
      region.getByText(
        "Needs a few more weeks of history for a 4-week average.",
      ),
    ).toBeTruthy();
    expect(region.queryByText(/heads-up/)).toBeNull();
    expect(region.queryByRole("rowheader", { name: "Lifting" })).toBeNull();
  });

  it("narrows the load breakdown to the filtered modality", async () => {
    const hour = 60 * 60 * 1000;
    await localDb.rows("session_log").bulkPut([
      log({ rpe: 8, endedAt: hour }),
      log({
        modality: "climb",
        localDate: addDays(monday, 1),
        rpe: 5,
        endedAt: hour,
      }),
    ]);
    renderAt("/week?show=climb");
    const region = within(
      await screen.findByRole("region", { name: "Training load" }),
    );
    expect(
      await region.findByRole("rowheader", { name: "Climbing" }),
    ).toBeTruthy();
    expect(region.queryByRole("rowheader", { name: "Lifting" })).toBeNull();
    expect(region.getByRole("rowheader", { name: "Total" })).toBeTruthy();
  });
});

describe("moved sessions elsewhere", () => {
  it("show on Today on the day they were moved to", async () => {
    const override: PlanOverride = {
      id: moveOverrideId(climb.id),
      ...sync,
      kind: "move",
      plannedSessionId: climb.id,
      weekId: null,
      data: { date: today, slot: "am" },
      opId: newId(),
      supersededAt: null,
    };
    await localDb.rows("plan_override").put(override);
    renderAt("/");
    const am = within(await screen.findByRole("region", { name: "AM" }));
    expect(
      await am.findByRole("listitem", { name: "Limit climb" }),
    ).toBeTruthy();
    cleanup();
    renderAt(`/session/${climb.id}`);
    expect(
      await screen.findByText(`${formatLongDate(today)}, AM`),
    ).toBeTruthy();
  });
});
