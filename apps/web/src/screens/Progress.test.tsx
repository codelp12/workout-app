// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addDays,
  localDateAt,
  weekStartOf,
  type Ascent,
  type RunLog,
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

/** Saves one finished run session on `date` with these run rows. */
async function runSession(date: string, runs: Partial<RunLog>[] = [{}]) {
  const log = rows.log({ localDate: date, modality: "run" });
  await localDb.rows("session_log").put(log);
  await localDb
    .rows("run_log")
    .bulkPut(runs.map((r, i) => rows.run(log, { updatedAt: i, ...r })));
  return log;
}

/** Saves one finished climb session on `date` with these ascents. */
async function climbSession(date: string, ascents: Partial<Ascent>[] = [{}]) {
  const log = rows.log({ localDate: date, modality: "climb" });
  await localDb.rows("session_log").put(log);
  await localDb.rows("ascent").bulkPut(ascents.map((a) => rows.ascent(log, a)));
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

  it("shows every section's empty state when nothing is logged", async () => {
    renderAt("/log?view=progress");
    expect(
      await screen.findByRole("region", { name: "Consistency" }),
    ).toBeTruthy();
    expect(await screen.findByText("No sessions finished yet.")).toBeTruthy();
    expect(await screen.findByText("No lifting logged yet.")).toBeTruthy();
    expect(await screen.findByText("No running logged yet.")).toBeTruthy();
    expect(
      await screen.findByText("No climbing sends logged yet."),
    ).toBeTruthy();
  });

  it("draws the consistency calendar with letters and a summary", async () => {
    const day = today();
    await session(day, [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    await session(day, []);
    await runSession(day);
    renderAt("/log?view=progress");
    const region = await screen.findByRole("region", { name: "Consistency" });
    const table = within(region).getByRole("table", {
      name: "Consistency calendar",
    });
    expect(within(table).getByText(/: 2 Lifting, Running$/)).toBeTruthy();
    expect(region.textContent).toContain("3 sessions on 1 day in the last");
    // Legend letters for the modalities.
    expect(region.textContent).toMatch(/Lifting.*Running.*Climbing.*Mobility/s);
  });

  it("shows running volume, pace and VDOT for logged runs", async () => {
    const day = today();
    await runSession(day, [
      {
        workoutType: "easy",
        distanceValue: 3.1,
        distanceUnit: "mi",
        durationSec: 1581,
      },
    ]);
    renderAt("/log?view=progress");
    const volume = await screen.findByRole("region", {
      name: "Running volume",
    });
    expect(
      await within(volume).findByRole("img", {
        name: /Weekly running distance \(mi\)/,
      }),
    ).toBeTruthy();
    expect(volume.textContent).toContain("This week 3.1 mi so far");

    const pace = screen.getByRole("region", { name: "Running pace" });
    const type = within(pace).getByRole<HTMLSelectElement>("combobox", {
      name: "Run type",
    });
    expect(type.value).toBe("easy");
    expect(
      await within(pace).findByRole("img", { name: /Average pace, Easy run/ }),
    ).toBeTruthy();
    expect(pace.textContent).toContain("8:30 /mi");

    const vdot = screen.getByRole("region", { name: "VDOT" });
    expect(vdot.textContent).toContain("No VDOT yet.");
  });

  it("switches the pace chart through the Run type select", async () => {
    const day = today();
    await runSession(day, [
      { workoutType: "easy", distanceValue: 4, durationSec: 2160 },
    ]);
    await runSession(addDays(day, -1), [
      { workoutType: "long", distanceValue: 8, durationSec: 4800 },
    ]);
    const user = userEvent.setup();
    renderAt("/log?view=progress");
    const pace = await screen.findByRole("region", { name: "Running pace" });
    // "easy" is the default when present.
    const type = within(pace).getByRole<HTMLSelectElement>("combobox", {
      name: "Run type",
    });
    expect(type.value).toBe("easy");
    await user.selectOptions(type, "Long run");
    expect(
      await within(pace).findByRole("img", { name: /Average pace, Long run/ }),
    ).toBeTruthy();
  });

  it("shows the pyramid and hardest sends for logged climbs", async () => {
    const day = today();
    const log = await climbSession(day, [
      { grade: "V3", style: "send" },
      { grade: "V5", style: "flash" },
      { grade: "5.11a", style: "onsight" },
    ]);
    renderAt("/log?view=progress");
    const boulders = await screen.findByRole("region", {
      name: "Boulder pyramid (V-scale)",
    });
    expect(boulders.textContent).toContain("2 sends");
    expect(boulders.textContent).toContain("hardest V5");
    const routes = screen.getByRole("region", { name: "Route pyramid (YDS)" });
    expect(routes.textContent).toContain("hardest 5.11a");

    const hardest = screen.getByRole("region", { name: "Hardest boulders" });
    const rows = within(hardest).getAllByRole("link");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("V5 · Flash"),
      expect.stringContaining("V3 · Send"),
    ]);
    expect(rows[0]!.getAttribute("href")).toBe(`/log/${log.id}`);
    expect(
      screen.getByRole("region", { name: "Hardest routes" }).textContent,
    ).toContain("5.11a · Onsight");
  });

  it("switches the pyramid between the last weeks and all time", async () => {
    const old = addDays(weekStartOf(today()), -7 * 6);
    await climbSession(old, [{ grade: "V4", style: "send" }]);
    await climbSession(today(), [{ grade: "V2", style: "send" }]);
    const user = userEvent.setup();
    renderAt("/log?view=progress");
    const pyramid = await screen.findByRole("region", {
      name: "Boulder pyramid (V-scale)",
    });
    // Default is the last four weeks: only today's send.
    expect(pyramid.textContent).toContain("1 send");
    await user.click(screen.getByRole("radio", { name: "All time" }));
    expect(
      await screen.findByRole("region", { name: "Boulder pyramid (V-scale)" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Boulder pyramid (V-scale)" })
        .textContent,
    ).toContain("2 sends");
  });

  it("shows the calendar and just lifting under the Lifting filter", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    await runSession(today());
    renderAt("/log?view=progress&show=lift");
    expect(
      await screen.findByRole("region", { name: "Consistency" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("region", { name: "Estimated 1RM" }),
    ).toBeTruthy();
    // Only lifting counts in the calendar, and the run section is gone.
    const table = screen.getByRole("table", { name: "Consistency calendar" });
    expect(within(table).getByText(/: Lifting$/)).toBeTruthy();
    expect(within(table).queryByText(/Running/)).toBeNull();
    expect(screen.queryByRole("region", { name: "Running volume" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Hardest boulders" }),
    ).toBeNull();
  });

  it("shows the calendar and just running under the Running filter", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    await runSession(today());
    renderAt("/log?view=progress&show=run");
    expect(
      await screen.findByRole("region", { name: "Consistency" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("region", { name: "Running volume" }),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Estimated 1RM" })).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Hardest boulders" }),
    ).toBeNull();
  });

  it("shows the calendar and just climbing under the Climbing filter", async () => {
    await session(today(), [
      { exerciseId: press.id, loadValue: 60, reps: 8, rir: 0 },
    ]);
    await climbSession(today(), [{ grade: "V3", style: "send" }]);
    renderAt("/log?view=progress&show=climb");
    expect(
      await screen.findByRole("region", { name: "Consistency" }),
    ).toBeTruthy();
    expect(
      await screen.findByRole("region", { name: "Boulder pyramid (V-scale)" }),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Estimated 1RM" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Running volume" })).toBeNull();
  });
});
