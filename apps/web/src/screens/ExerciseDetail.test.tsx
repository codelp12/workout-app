// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider } from "../components/Toast";
import { rows } from "../history/test-rows";
import { testExercise } from "../library/test-exercise";
import { Navigation } from "../Navigation";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
  // jsdom has no pointer capture, which Radix's toast swipe handling calls.
  if (!("hasPointerCapture" in Element.prototype))
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    });
});

const bench = testExercise({
  name: "Dumbbell Bench Press",
  equipment: ["dumbbell"],
  primaryMuscles: ["chest"],
});
const plank = testExercise({
  name: "Plank",
  sourceId: "Plank",
  equipment: ["bodyweight"],
});

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.rows("exercise").bulkPut([bench, plank]);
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

/** A finished lift session on `date` whose `bench` sets run through it. */
async function session(
  date: string,
  fields: Parameters<typeof rows.set>[1] = {},
) {
  const log = rows.log({ localDate: date });
  await localDb.rows("session_log").put(log);
  await localDb
    .rows("set_log")
    .put(rows.set(log, { exerciseId: bench.id, ...fields }));
  return log;
}

describe("ExerciseDetail history", () => {
  it("says when the exercise was never logged", async () => {
    renderAt(`/library/${bench.id}`);
    const section = await screen.findByRole("region", { name: "History" });
    expect(
      await within(section).findByText("You haven't logged this exercise yet."),
    ).toBeTruthy();
  });

  it("lists sessions with warm-ups, to-failure sets and a link", async () => {
    const log = rows.log({ localDate: "2026-11-09" });
    await localDb.rows("session_log").put(log);
    await localDb.rows("set_log").bulkPut([
      rows.set(log, {
        exerciseId: bench.id,
        index: 0,
        isWarmup: true,
        loadValue: 30,
        reps: 10,
      }),
      rows.set(log, {
        exerciseId: bench.id,
        index: 0,
        loadValue: 115,
        reps: 7,
        rir: 0,
      }),
    ]);
    renderAt(`/library/${bench.id}`);
    const section = await screen.findByRole("region", { name: "History" });
    const link = await within(section).findByRole("link", {
      name: /Lifting session/,
    });
    expect(section.textContent).toContain("1 session");
    expect(section.textContent).toContain("Loads are per dumbbell.");
    expect(link.getAttribute("href")).toBe(`/log/${log.id}`);
    const sets = within(section).getByRole("list", { name: /Sets on Nov 9/ });
    const lines = within(sets)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(lines).toEqual([
      "Warm-up30 lb × 10",
      "Set 1115 lb × 7 · to failure",
    ]);
  });

  it("shows seconds for timed holds", async () => {
    const log = rows.log();
    await localDb.rows("session_log").put(log);
    await localDb.rows("set_log").put(
      rows.set(log, {
        exerciseId: plank.id,
        loadValue: null,
        loadUnit: null,
        reps: 45,
      }),
    );
    renderAt(`/library/${plank.id}`);
    const section = await screen.findByRole("region", { name: "History" });
    expect(await within(section).findByText("Bodyweight × 45 s")).toBeTruthy();
    expect(section.textContent).not.toContain("per dumbbell");
  });

  it("badges a session still running as not finished", async () => {
    const log = rows.log({ endedAt: null });
    await localDb.rows("session_log").put(log);
    await localDb.rows("set_log").put(rows.set(log, { exerciseId: bench.id }));
    renderAt(`/library/${bench.id}`);
    const section = await screen.findByRole("region", { name: "History" });
    expect(await within(section).findByText("Not finished")).toBeTruthy();
  });

  it("pages long histories ten at a time", async () => {
    const user = userEvent.setup();
    for (let i = 0; i < 15; i++) {
      await session(`2026-10-${String(i + 1).padStart(2, "0")}`);
    }
    renderAt(`/library/${bench.id}`);
    const section = await screen.findByRole("region", { name: "History" });
    await within(section).findByText(/15 sessions/);
    expect(within(section).getAllByRole("link")).toHaveLength(10);
    const more = within(section).getByRole("button", {
      name: "Show older sessions",
    });
    await user.click(more);
    expect(within(section).getAllByRole("link")).toHaveLength(15);
    expect(
      within(section).queryByRole("button", { name: "Show older sessions" }),
    ).toBeNull();
  });
});
