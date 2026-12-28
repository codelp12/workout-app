// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addDays,
  localDateAt,
  weekStartOf,
  type SetLog,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { testExercise } from "../library/test-exercise";
import { Navigation } from "../Navigation";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
});

const press = testExercise({
  name: "Dumbbell Press",
  equipment: ["dumbbell"],
  primaryMuscles: ["chest"],
});
const pullUp = testExercise({
  name: "Pull-up",
  equipment: ["bodyweight"],
  primaryMuscles: ["lats"],
});
const plank = testExercise({
  name: "Plank",
  sourceId: "Plank",
  equipment: ["bodyweight"],
  primaryMuscles: ["abdominals"],
});

const today = () =>
  localDateAt(Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now());

/** Saves one finished lift session on `date` with these sets. */
async function session(
  date: string,
  sets: (Partial<SetLog> & { exerciseId: string })[],
) {
  const log = rows.log({ localDate: date });
  await localDb.rows("session_log").put(log);
  await localDb
    .rows("set_log")
    .bulkPut(sets.map((s, index) => rows.set(log, { index, ...s })));
  return log;
}

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.rows("exercise").bulkPut([press, pullUp, plank]);
});

afterEach(cleanup);

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
    </MemoryRouter>,
  );

describe("Progress", () => {
  it("says when nothing is logged", async () => {
    renderAt("/log?view=progress");
    expect(await screen.findByText("No lifting logged yet.")).toBeTruthy();
  });

  it("renders the estimate, records and hard sets from local rows", async () => {
    const day = today();
    const log = await session(day, [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    renderAt("/log?view=progress");
    const estimate = await screen.findByRole("region", {
      name: "Estimated 1RM",
    });
    // First lift with records is the default; the estimate notes its basis.
    const exercise = within(estimate).getByRole<HTMLSelectElement>("combobox", {
      name: "Exercise",
    });
    expect(exercise.value).toBe(press.id);
    expect(estimate.textContent).toContain("per dumbbell");
    expect(estimate.textContent).toContain("76 lb");
    expect(
      await within(estimate).findByRole("img", { name: /Estimated 1RM/ }),
    ).toBeTruthy();

    const records = screen.getByRole("region", { name: "Records" });
    expect(records.textContent).toContain("Best set: 60 lb × 8");
    expect(records.textContent).toContain("about 76 lb for one rep");
    expect(
      within(records)
        .getByRole("link", { name: /60 lb × 8/ })
        .getAttribute("href"),
    ).toBe(`/log/${log.id}`);

    const hardSets = screen.getByRole("region", { name: "Weekly hard sets" });
    const muscle = within(hardSets).getByRole<HTMLSelectElement>("combobox", {
      name: "Muscle",
    });
    expect(muscle.value).toBe("chest");
    expect(hardSets.textContent).toContain("Cap: 20 a week");
    expect(hardSets.textContent).toContain("this week 1 so far");
    expect(
      await within(hardSets).findByRole("img", {
        name: /Weekly hard sets, Chest/,
      }),
    ).toBeTruthy();
  });

  it("draws one point as a dot with its value and no change", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    renderAt("/log?view=progress");
    const estimate = await screen.findByRole("region", {
      name: "Estimated 1RM",
    });
    expect(
      await within(estimate).findByRole("img", { name: /1 point/ }),
    ).toBeTruthy();
    expect(estimate.querySelector("polyline")).toBeNull();
    expect(estimate.querySelectorAll("circle")).toHaveLength(1);
    expect(estimate.textContent).not.toContain("since");
  });

  it("has no estimate for bodyweight moves or timed holds, only records", async () => {
    await session(today(), [
      { exerciseId: pullUp.id, loadValue: null, loadUnit: null, reps: 9 },
      { exerciseId: plank.id, loadValue: null, loadUnit: null, reps: 45 },
    ]);
    const user = userEvent.setup();
    renderAt("/log?view=progress");
    await screen.findByRole("region", { name: "Estimated 1RM" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Exercise" }),
      "Pull-up",
    );
    expect(
      await screen.findByText("No 1RM estimate for bodyweight moves."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bodyweight × 9/ })).toBeTruthy();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Exercise" }),
      "Plank",
    );
    expect(
      await screen.findByText("No 1RM estimate for timed holds."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Bodyweight × 45 s/ }));
  });

  it("switches the exercise and the muscle through their selects", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
      { exerciseId: pullUp.id, loadValue: null, loadUnit: null, reps: 9 },
    ]);
    const user = userEvent.setup();
    renderAt("/log?view=progress");
    const exercise = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Exercise",
    });
    // The default is the first lift with records, alphabetically before Pull-up.
    expect(exercise.value).toBe(press.id);
    await user.selectOptions(exercise, "Pull-up");
    expect(
      await screen.findByText("No 1RM estimate for bodyweight moves."),
    ).toBeTruthy();

    const hardSets = screen.getByRole("region", { name: "Weekly hard sets" });
    const muscle = within(hardSets).getByRole<HTMLSelectElement>("combobox", {
      name: "Muscle",
    });
    expect(muscle.value).toBe("chest");
    await user.selectOptions(muscle, "Lats");
    expect(
      await within(hardSets).findByRole("img", {
        name: /Weekly hard sets, Lats/,
      }),
    ).toBeTruthy();
  });

  it("falls back to the default lift on an unknown param", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    renderAt("/log?view=progress&lift=not-a-lift");
    const exercise = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Exercise",
    });
    expect(exercise.value).toBe(press.id);
  });

  it("covers a long history: every estimate in the table, twelve week columns", async () => {
    const first = addDays(weekStartOf(today()), -7 * 55);
    for (let i = 0; i < 56; i++) {
      await session(addDays(first, i * 7), [
        { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
      ]);
    }
    renderAt("/log?view=progress");
    const estimate = await screen.findByRole("region", {
      name: "Estimated 1RM",
    });
    const pointsTable = estimate.querySelector("table")!;
    // A row per point, plus the header.
    expect(pointsTable.querySelectorAll("tr")).toHaveLength(57);

    const hardSets = screen.getByRole("region", { name: "Weekly hard sets" });
    expect(
      await within(hardSets).findByRole("img", { name: /12 weeks/ }),
    ).toBeTruthy();
    expect(hardSets.querySelectorAll("rect")).toHaveLength(12);
    const weekTable = hardSets.querySelector("table")!;
    expect(weekTable.querySelectorAll("tr")).toHaveLength(13);
  });

  it("shows a card for running while it has no progress view", async () => {
    renderAt("/log?view=progress&show=run");
    expect(await screen.findByText("No running progress yet.")).toBeTruthy();
  });
});
