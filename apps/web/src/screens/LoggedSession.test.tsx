// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import { sessionLogId } from "@workout-app/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rows } from "../history/test-rows";
import { testExercise } from "../library/test-exercise";
import { localDb } from "../sync";
import { LoggedSession } from "./LoggedSession";

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/log/:id" element={<LoggedSession />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
});
afterEach(cleanup);

describe("LoggedSession", () => {
  it("shows the debrief in the summary card", async () => {
    const planned = rows.planned({ modality: "climb", workoutType: "volume" });
    const covered = rows.log({
      id: sessionLogId(planned.id),
      plannedSessionId: planned.id,
      modality: "climb",
    });
    const climb = rows.log({ modality: "climb" });
    await localDb.rows("planned_session").put(planned);
    await localDb.rows("session_log").bulkPut([covered, climb]);
    await localDb
      .rows("ascent")
      .bulkPut([
        rows.ascent(climb, { grade: "V4" }),
        rows.ascent(climb, { grade: "V4" }),
        rows.ascent(climb, { grade: "V3" }),
      ]);

    renderAt(`/log/${climb.id}`);
    const summary = await screen.findByRole("region", { name: "Summary" });
    const debrief = await within(summary).findByRole("list", {
      name: "Debrief",
    });
    expect(within(debrief).getByText("Pyramid: 2×V4 · 1×V3.")).toBeTruthy();
    expect(within(debrief).getByText("Hardest send: V4.")).toBeTruthy();
    expect(
      within(debrief).getByText("Week: on track · 1 of 1 sessions done."),
    ).toBeTruthy();
  });

  it("shows no debrief for a session still open", async () => {
    const open = rows.log({ modality: "climb", endedAt: null });
    await localDb.rows("session_log").put(open);
    renderAt(`/log/${open.id}`);
    await screen.findByRole("region", { name: "Summary" });
    expect(screen.queryByRole("list", { name: "Debrief" })).toBeNull();
  });

  it("reads a timed hold's count as seconds, not reps", async () => {
    const plank = testExercise({
      name: "Plank",
      sourceId: "Plank",
      equipment: ["bodyweight"],
    });
    const log = rows.log({ modality: "lift" });
    await localDb.rows("exercise").put(plank);
    await localDb.rows("session_log").put(log);
    await localDb.rows("set_log").put(
      rows.set(log, {
        exerciseId: plank.id,
        loadValue: null,
        loadUnit: null,
        reps: 45,
      }),
    );
    renderAt(`/log/${log.id}`);
    const sets = await screen.findByRole("list", { name: "Sets" });
    expect(within(sets).getByText("Bodyweight × 45 s")).toBeTruthy();
  });
});
