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
  newId,
  sessionLogId,
  weekId,
  weekStartOf,
  type Block,
  type PlannedSession,
  type SessionLog,
  type Template,
  type Week,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider } from "../components/Toast";
import { testExercise } from "../library/test-exercise";
import { Navigation } from "../Navigation";
import {
  deviceTimezone,
  readSettings,
  type SettingsData,
} from "../settings/settings";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
  // jsdom has no pointer capture, which Radix's dialog handling calls.
  if (!("hasPointerCapture" in Element.prototype))
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    });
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

const bench = testExercise({
  name: "Barbell Bench Press",
  equipment: ["barbell"],
  primaryMuscles: ["chest"],
});
const dumbbellCurl = testExercise({
  name: "Dumbbell Curl",
  equipment: ["dumbbell"],
  primaryMuscles: ["biceps"],
});
const plank = testExercise({
  name: "Plank",
  sourceId: "Plank",
  equipment: ["bodyweight"],
});

const pushA: Template = {
  id: newId(),
  ...sync,
  name: "Push A",
  modality: "lift",
  intensityClass: "heavy",
  intent: "support",
  slots: [],
};

const block = (fields: Partial<Block> = {}): Block => ({
  id: newId(),
  ...sync,
  name: "Block A",
  startDate: addDays(monday, -14),
  weekCount: 4,
  engineVersion: "test",
  ...fields,
});

const week = (blockId: string, fields: Partial<Week> = {}): Week => ({
  id: weekId(monday),
  ...sync,
  blockId,
  index: 2,
  startDate: monday,
  type: "loading",
  engineVersion: "test",
  ...fields,
});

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

const settings = (
  change: (s: SettingsData) => Partial<SettingsData> = () => ({}),
) => ({
  ...defaultSettings(deviceTimezone(), 1000),
  ...sync,
  ...change(defaultSettings(deviceTimezone(), 1000)),
});

beforeEach(async () => {
  await Promise.all([
    ...localDb.tables.map((t) => t.clear()),
    localDb.outbox.clear(),
  ]);
  localStorage.clear();
  await localDb.rows("exercise").bulkPut([bench, dumbbellCurl, plank]);
});
afterEach(cleanup);

const renderAt = (path: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Navigation />
      </MemoryRouter>
    </ToastProvider>,
  );

const currentBlock = () =>
  screen.findByRole("region", { name: "Current block" });

describe("Plan", () => {
  it("shows the block, this week's type and the deload countdown", async () => {
    const b = block();
    await localDb.rows("block").put(b);
    await localDb.rows("week").put(week(b.id));
    renderAt("/week/plan");

    const section = await currentBlock();
    await within(section).findByText("Block A");
    expect(
      within(section).getByText(/Week 3 of 4 · Loading week/),
    ).toBeTruthy();
    expect(within(section).getByText("Next deload in 1 week.")).toBeTruthy();
    const weeks = within(section).getByRole("list", {
      name: "Block weeks",
    });
    expect(within(weeks).getAllByRole("listitem")).toHaveLength(4);
    const current = within(weeks).getAllByRole("listitem")[2]!;
    expect(current.getAttribute("aria-current")).toBe("step");
    expect(current.textContent).toContain("this week");
    expect(within(weeks).getAllByRole("listitem")[3]!.textContent).toContain(
      "Deload",
    );
  });

  it("shows the race block, phase and weeks to race in race mode", async () => {
    const b = block();
    await localDb.rows("block").put(b);
    await localDb.rows("week").put(week(b.id));
    await localDb.rows("settings").put(
      settings(() => ({
        goals: {
          race: {
            name: "Spring 5K",
            date: addDays(monday, 35),
            distanceValue: 5,
            distanceUnit: "km",
            startDate: monday,
          },
          targetLifts: [],
        },
      })),
    );
    renderAt("/week/plan");

    const section = await currentBlock();
    await within(section).findByText("Spring 5K");
    expect(
      within(section).getByText(/Base phase · 5 weeks to race/),
    ).toBeTruthy();
  });

  it("says so when this week isn't planned yet", async () => {
    renderAt("/week/plan");
    expect(
      await within(await currentBlock()).findByText(
        /This week isn't planned yet\./,
      ),
    ).toBeTruthy();
    // The rest of the screen still works.
    expect(screen.getByRole("region", { name: "Goals" })).toBeTruthy();
  });

  it("counts done of planned per modality, leaving skips out", async () => {
    const done = session({ modality: "lift", templateId: pushA.id });
    const pending = session({ modality: "lift", date: addDays(monday, 1) });
    const skipped = session({
      modality: "lift",
      date: addDays(monday, 2),
      status: "skipped",
    });
    const run = session({
      modality: "run",
      workoutType: "easy",
      date: addDays(monday, 3),
    });
    await localDb.rows("template").put(pushA);
    await localDb
      .rows("planned_session")
      .bulkPut([done, pending, skipped, run]);
    await localDb.rows("session_log").put(
      log({
        id: sessionLogId(done.id),
        plannedSessionId: done.id,
        localDate: monday,
      }),
    );
    renderAt("/week/plan");

    const section = await screen.findByRole("region", {
      name: "This week",
    });
    expect(await within(section).findByText(/1 of 2 done/)).toBeTruthy();
    expect(within(section).getByText(/0 of 1 done/)).toBeTruthy();
    const skippedRow = within(section)
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes("Skipped"));
    expect(skippedRow).toBeTruthy();
    // A skipped session doesn't count in the total.
    expect(within(section).queryByText(/of 3 done/)).toBeNull();
  });

  it("links each template to its editor", async () => {
    await localDb.rows("template").put(pushA);
    renderAt("/week/plan");
    const section = await screen.findByRole("region", {
      name: "Lifting templates",
    });
    const link = await within(section).findByRole("link", {
      name: /Push A/,
    });
    expect(link.getAttribute("href")).toBe(`/settings/templates/${pushA.id}`);
  });

  it("adds a target lift to settings and the outbox, race untouched", async () => {
    const race = {
      name: "Spring 5K",
      date: addDays(monday, 35),
      distanceValue: 5,
      distanceUnit: "km" as const,
    };
    await localDb.rows("settings").put(
      settings(() => ({
        goals: { race, targetLifts: [] },
      })),
    );
    const user = userEvent.setup();
    renderAt("/week/plan");

    const goals = await screen.findByRole("region", { name: "Goals" });
    await user.click(
      within(goals).getByRole("button", { name: "Add target lift" }),
    );
    // Ineligible exercises (bodyweight, timed holds) are never offered.
    await screen.findByRole("button", { name: "Barbell Bench Press" });
    expect(screen.queryByRole("button", { name: "Plank" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Barbell Bench Press" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Save target" }),
    );

    await waitFor(async () => {
      const saved = await readSettings();
      expect(saved.goals.targetLifts).toEqual([
        { exerciseId: bench.id, load: { value: 45, unit: "lb" }, reps: 5 },
      ]);
      expect(saved.goals.race).toEqual(race);
    });
    const ops = await localDb.outbox.toArray();
    expect(ops.some((op) => op.entity === "settings")).toBe(true);
  });

  it("edits and removes a target lift", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        goals: {
          race: null,
          targetLifts: [
            {
              exerciseId: bench.id,
              load: { value: 45, unit: "kg" },
              reps: 5,
            },
          ],
        },
      })),
    );
    const user = userEvent.setup();
    renderAt("/week/plan");

    const goals = await screen.findByRole("region", { name: "Goals" });
    const row = (await within(goals).findByText(/Target .* × 5/))
      .parentElement!;
    // The stored kg load shows converted to the settings unit, rounded to
    // one decimal, as is the implied one-rep value.
    expect(within(goals).getByText(/Target 99\.2 lb × 5 total/)).toBeTruthy();
    expect(within(goals).getByText(/about 115\.7 lb for one rep/)).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    const repsInput = await screen.findByRole("spinbutton", {
      name: "Reps",
    });
    await user.clear(repsInput);
    await user.type(repsInput, "3{Enter}");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    await waitFor(async () => {
      const saved = await readSettings();
      // Editing rewrites the stored load in the unit it was edited in.
      expect(saved.goals.targetLifts).toEqual([
        { exerciseId: bench.id, load: { value: 99.2, unit: "lb" }, reps: 3 },
      ]);
    });

    await user.click(
      within(
        (await within(goals).findByText(/Target .* × 3/)).parentElement!,
      ).getByRole("button", { name: "Remove" }),
    );
    await waitFor(async () => {
      expect((await readSettings()).goals.targetLifts).toEqual([]);
    });
  });

  it("reopens the edit sheet on the saved target, not the picker", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        goals: {
          race: null,
          targetLifts: [
            {
              exerciseId: bench.id,
              load: { value: 45, unit: "lb" },
              reps: 5,
            },
          ],
        },
      })),
    );
    const user = userEvent.setup();
    renderAt("/week/plan");

    const goals = await screen.findByRole("region", { name: "Goals" });
    await user.click(within(goals).getByRole("button", { name: "Edit" }));
    const repsInput = await screen.findByRole("spinbutton", { name: "Reps" });
    await user.clear(repsInput);
    await user.type(repsInput, "3{Enter}");
    await user.click(screen.getByRole("button", { name: "Save target" }));
    await within(goals).findByText(/Target 45 lb × 3/);

    // Editing again shows the target's form with the saved values.
    await user.click(within(goals).getByRole("button", { name: "Edit" }));
    expect(
      await screen.findByRole("dialog", {
        name: "Target: Barbell Bench Press",
      }),
    ).toBeTruthy();
    expect(
      (
        await screen.findByRole<HTMLInputElement>("spinbutton", {
          name: "Target load",
        })
      ).value,
    ).toBe("45");
    expect(
      (
        await screen.findByRole<HTMLInputElement>("spinbutton", {
          name: "Reps",
        })
      ).value,
    ).toBe("3");
  });

  it("resets a cancelled add to the picker and a cancelled edit to the saved load", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        goals: {
          race: null,
          targetLifts: [
            {
              exerciseId: bench.id,
              load: { value: 45, unit: "lb" },
              reps: 5,
            },
          ],
        },
      })),
    );
    const user = userEvent.setup();
    renderAt("/week/plan");

    const goals = await screen.findByRole("region", { name: "Goals" });
    // Add → pick → close: the next Add starts at the picker again.
    await user.click(
      within(goals).getByRole("button", { name: "Add target lift" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Barbell Bench Press" }),
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(
      within(goals).getByRole("button", { name: "Add target lift" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Add a target lift" }),
    ).toBeTruthy();
    await screen.findByRole("button", { name: "Barbell Bench Press" });
    await user.click(screen.getByRole("button", { name: "Close" }));

    // Edit → change the load → close: the next Edit shows the saved load.
    await user.click(within(goals).getByRole("button", { name: "Edit" }));
    const loadInput = await screen.findByRole("spinbutton", {
      name: "Target load",
    });
    await user.clear(loadInput);
    await user.type(loadInput, "60{Enter}");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(within(goals).getByRole("button", { name: "Edit" }));
    expect(
      (
        await screen.findByRole<HTMLInputElement>("spinbutton", {
          name: "Target load",
        })
      ).value,
    ).toBe("45");
  });

  it("marks a reached target and says so when there's no estimate", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        goals: {
          race: null,
          targetLifts: [
            {
              exerciseId: bench.id,
              load: { value: 10, unit: "lb" },
              reps: 1,
            },
            {
              exerciseId: dumbbellCurl.id,
              load: { value: 50, unit: "lb" },
              reps: 5,
            },
          ],
        },
        onboarding: {
          completedAt: 500,
          lifts: [
            {
              exerciseId: bench.id,
              load: { value: 100, unit: "lb" },
              reps: 5,
              rir: 2,
            },
          ],
          run: null,
          climb: null,
        },
      })),
    );
    renderAt("/week/plan");

    const goals = await screen.findByRole("region", { name: "Goals" });
    await within(goals).findByText("Reached");
    const reached = within(goals).getByRole("progressbar", {
      name: /Barbell Bench Press/,
    });
    expect(reached.getAttribute("aria-valuenow")).toBe("100");
    await within(goals).findByText("No estimate yet.");
    const none = within(goals).getByRole("progressbar", {
      name: /Dumbbell Curl/,
    });
    expect(none.getAttribute("aria-valuenow")).toBe("0");
    expect(within(goals).getByText(/per dumbbell/)).toBeTruthy();
  });

  it("toggles a weekly availability slot", async () => {
    const user = userEvent.setup();
    renderAt("/week/plan");
    const section = await screen.findByRole("region", {
      name: "Weekly availability",
    });
    await user.click(
      within(section).getByRole("button", { name: "Sunday PM" }),
    );
    await waitFor(async () => {
      const day = (await readSettings()).availability.find(
        (d) => d.weekday === 7,
      );
      // Everything defaults to available, so the tap turns Sunday PM off.
      expect(day?.pm).toBe(false);
    });
  });
});
