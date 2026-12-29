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
  dropOverrideId,
  isoWeekday,
  localDateAt,
  moveOverrideId,
  newId,
  sessionLogId,
  weekStartOf,
  type PlannedSession,
  type PlanOverride,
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
    // The reviews moved to the weekly review screen; Week links to it.
    expect(
      screen.queryByRole("region", { name: "Last week's lifting" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Last week's climbing" }),
    ).toBeNull();
    expect(screen.getByRole("link", { name: "Weekly review" })).toBeTruthy();
    const plan = screen.getByRole("link", { name: "Plan" });
    expect(plan.getAttribute("href")).toBe("/week/plan");

    cleanup();
    renderAt("/week?show=climb");
    expect(
      await screen.findByRole("button", { name: "Limit climb, PM" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Easy run, PM" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Last week's climbing" }),
    ).toBeNull();

    cleanup();
    renderAt("/week?show=lift");
    expect(
      await screen.findByRole("button", { name: "Push A, AM" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Last week's lifting" }),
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

  it("previews a replan with reasons and writes nothing until Apply", async () => {
    const weekday = isoWeekday(today);
    const moveLift = session({ date: today, templateId: pushA.id });
    const recoveryRun = session({
      date: today,
      slot: "pm",
      modality: "run",
      workoutType: "easy",
      intent: "recovery",
    });
    const keyClimb = session({
      date: today,
      slot: "pm",
      modality: "climb",
      workoutType: "limit",
      intent: "key",
    });
    await localDb.rows("planned_session").clear();
    await localDb
      .rows("planned_session")
      .bulkPut([moveLift, recoveryRun, keyClimb]);
    await localDb.rows("settings").put({
      ...defaultSettings(deviceTimezone(), 0),
      userId: 1,
      serverSeq: 1,
      availability: Array.from({ length: 7 }, (_, index) => ({
        weekday: index + 1,
        am: index + 1 === weekday,
        pm: false,
        gym: false,
      })),
    });

    const user = userEvent.setup();
    renderAt("/week");
    const dayCell = await day(weekday - 1);
    await user.click(
      await dayCell.findByRole("button", { name: "Push A, AM" }),
    );
    let sheet = within(await screen.findByRole("dialog", { name: "Push A" }));
    await user.click(radio("Time", "PM"));
    await user.click(
      sheet.getByRole("button", { name: "Replan around this slot" }),
    );

    expect(
      await sheet.findByText(
        /Dropped recovery session to keep key workouts without stacking volume\./,
      ),
    ).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Apply replan" })).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(await localDb.rows("plan_override").count()).toBe(0);
    expect(await localDb.outbox.count()).toBe(0);

    await user.click(sheet.getByRole("button", { name: "Back" }));
    expect(
      sheet.getByRole("button", { name: "Replan around this slot" }),
    ).toBeTruthy();
    expect(await localDb.rows("plan_override").count()).toBe(0);
    expect(await localDb.outbox.count()).toBe(0);

    await user.click(
      sheet.getByRole("button", { name: "Replan around this slot" }),
    );
    await user.click(sheet.getByRole("button", { name: "Apply replan" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Push A" })).toBeNull(),
    );

    expect(
      await localDb.rows("planned_session").get(recoveryRun.id),
    ).toMatchObject({ status: "skipped" });
    const drop = await localDb
      .rows("plan_override")
      .get(dropOverrideId(recoveryRun.id));
    expect(drop).toMatchObject({
      kind: "drop",
      plannedSessionId: recoveryRun.id,
      data: {
        reason:
          "Dropped recovery session to keep key workouts without stacking volume.",
      },
    });
    expect(
      await localDb.rows("plan_override").get(moveOverrideId(moveLift.id)),
    ).toMatchObject({ kind: "move", data: { date: today, slot: "pm" } });
    expect(await localDb.outbox.count()).toBeGreaterThan(0);

    await user.click(
      await dayCell.findByRole("button", { name: "Easy run, PM, Skipped" }),
    );
    sheet = within(await screen.findByRole("dialog", { name: "Easy run" }));
    expect(
      sheet.getByText(
        "Dropped recovery session to keep key workouts without stacking volume.",
      ),
    ).toBeTruthy();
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
