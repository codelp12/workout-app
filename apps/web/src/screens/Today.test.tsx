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
  DEFAULT_EQUIPMENT,
  dropOverrideId,
  localDateAt,
  newId,
  sessionLogId,
  weekStartOf,
  type PlannedItem,
  type PlannedSession,
  type SessionLog,
  type Template,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testExercise } from "../library/test-exercise";
import { readHistory } from "../history/history";
import { Navigation } from "../Navigation";
import { combineLifts } from "../plan/combine";
import { moveSession } from "../plan/moves";
import { readSession, weekPlan } from "../plan/sessions";
import { readTrainingLoad } from "../plan/training-load";
import {
  finishSession,
  logSet,
  readLiftSession,
  startLift,
} from "../players/lift-log";
import { deviceTimezone } from "../settings/settings";
import {
  markWeeklyReviewSeen,
  weeklyReviewSeen,
} from "../settings/weekly-review-seen";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
});

const today = localDateAt(deviceTimezone(), Date.now());
const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const bench = testExercise({
  name: "Dumbbell Bench Press",
  equipment: ["dumbbell"],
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

const session = (fields: Partial<PlannedSession>): PlannedSession => ({
  id: newId(),
  ...sync,
  weekId: null,
  date: today,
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
  s: PlannedSession,
  kind: PlannedItem["kind"],
  targets: Record<string, unknown>,
  exerciseId: string | null = null,
  reasons: string[] = [],
): PlannedItem => ({
  id: newId(),
  ...sync,
  plannedSessionId: s.id,
  position: 0,
  kind,
  exerciseId,
  targets,
  reasons,
});

const push = session({ templateId: pushA.id });
const run = session({ slot: "pm", modality: "run", workoutType: "easy" });
const climb = session({
  date: addDays(today, 1),
  modality: "climb",
  workoutType: "limit",
});

/** A finished 60-minute lift log worth RPE × 60 load. */
const loadLog = (fields: Partial<SessionLog>): SessionLog => ({
  id: newId(),
  ...sync,
  plannedSessionId: null,
  modality: "lift",
  startedAt: 0,
  endedAt: 60 * 60 * 1000,
  localDate: today,
  timezone: "UTC",
  rpe: 5,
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
        "template",
        "exercise",
        "session_log",
        "set_log",
        "plan_override",
      ] as const
    ).map((t) => localDb.rows(t).clear()),
  );
  await localDb.rows("exercise").put(bench);
  await localDb.rows("template").put(pushA);
  await localDb.rows("planned_session").bulkPut([push, run, climb]);
  await localDb.rows("planned_item").bulkPut([
    item(
      push,
      "exercise",
      {
        sets: 3,
        load: { value: 50, unit: "lb" },
        band: null,
        repMin: 6,
        repMax: 10,
        targetRir: 2,
        restSec: 180,
      },
      bench.id,
      ["The planner chose this target from your recent sets."],
    ),
    item(run, "run_segment", {
      workoutType: "easy",
      distance: { value: 3, unit: "mi" },
      targetRpe: { min: 3, max: 4 },
    }),
  ]);
});
afterEach(cleanup);

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
    </MemoryRouter>,
  );
}

const slot = async (name: string) =>
  within(await screen.findByRole("region", { name }));

describe("Today", () => {
  it("does not include a project entry form", async () => {
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(screen.queryByRole("button", { name: "Add project" })).toBeNull();
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByLabelText("Grade")).toBeNull();
  });

  it("shows the singular combine hint for one same-slot candidate", async () => {
    await localDb
      .rows("planned_session")
      .put(session({ workoutType: "pull_a" }));
    renderAt("/");
    expect(await screen.findByText("Can combine with Pull A")).toBeTruthy();
  });

  it("combines same-slot lifts, adds another before starting, and credits all plans", async () => {
    const pull = session({ workoutType: "pull_a", slot: "pm" });
    const legs = session({ workoutType: "legs_a", slot: "pm" });
    const fourth = session({ workoutType: "pull_b", slot: "pm" });
    const row = (await localDb.rows("planned_item").toArray()).find(
      (i) => i.plannedSessionId === push.id,
    )!;
    await localDb.rows("planned_session").bulkPut([pull, legs, fourth]);
    await localDb.rows("planned_item").bulkPut([
      { ...row, id: newId(), plannedSessionId: pull.id },
      { ...row, id: newId(), plannedSessionId: legs.id },
      { ...row, id: newId(), plannedSessionId: fourth.id },
    ]);
    expect(
      await combineLifts(localDb, push.id, [pull.id, legs.id, fourth.id]),
    ).toBe(false);
    await moveSession(localDb, pull, pull, push);
    await moveSession(localDb, legs, legs, push);
    await moveSession(localDb, fourth, fourth, push);
    expect(await combineLifts(localDb, push.id, [pull.id, newId()])).toBe(
      false,
    );
    const staleView = (await readSession(pull.id))!;
    const candidateViews = (await readSession(push.id))!.combineCandidates;
    const candidateIds = candidateViews.map((candidate) => candidate.id);
    const candidateTitles = candidateViews.map((candidate) => candidate.title);
    const candidateList = `${candidateTitles.slice(0, -1).join(", ")} and ${candidateTitles[candidateTitles.length - 1]}`;
    const selectedIds = candidateIds.filter(
      (id) => id === pull.id || id === legs.id,
    );
    const initialTitle = [
      "Push A",
      ...selectedIds.map(
        (id) => candidateViews.find((candidate) => candidate.id === id)!.title,
      ),
    ].join(" + ");
    const user = userEvent.setup();
    renderAt("/");
    expect(
      await screen.findByText(`Can combine with ${candidateList}`),
    ).toBeTruthy();
    await user.click(
      await screen.findByRole("button", { name: "Preview Push A" }),
    );
    const offer = await screen.findByRole("button", {
      name: "Combine workouts",
    });
    await user.click(offer);
    const confirmation = await screen.findByRole("dialog", {
      name: "Combine workouts?",
    });
    expect(confirmation.textContent).toContain(
      "Finishing it will count toward every planned lift.",
    );
    const pullCheckbox = within(confirmation).getByRole("checkbox", {
      name: "Pull A",
    });
    const legsCheckbox = within(confirmation).getByRole("checkbox", {
      name: "Legs A",
    });
    const fourthCheckbox = within(confirmation).getByRole("checkbox", {
      name: "Pull B",
    });
    expect((pullCheckbox as HTMLInputElement).checked).toBe(true);
    expect((legsCheckbox as HTMLInputElement).checked).toBe(true);
    expect((fourthCheckbox as HTMLInputElement).checked).toBe(true);
    await user.click(pullCheckbox);
    await user.click(legsCheckbox);
    await user.click(fourthCheckbox);
    const confirm = within(confirmation).getByRole("button", {
      name: "Combine 1 workouts",
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.click(pullCheckbox);
    await user.click(legsCheckbox);
    const confirmThree = within(confirmation).getByRole("button", {
      name: "Combine 3 workouts",
    });
    expect((confirmThree as HTMLButtonElement).disabled).toBe(false);
    expect(
      await localDb
        .rows("plan_override")
        .filter((o) => o.kind === "combine")
        .count(),
    ).toBe(0);
    await user.click(
      within(confirmation).getByRole("button", {
        name: "Combine 3 workouts",
      }),
    );
    await screen.findByRole("heading", { level: 1, name: initialTitle });

    const view = (await readSession(pull.id))!;
    expect(view.session.id).toBe(push.id);
    expect(view.title).toBe(initialTitle);
    expect(view.items.map((planned) => planned.plannedSessionId)).toEqual([
      push.id,
      ...selectedIds,
    ]);
    const { cards } = await readLiftSession(localDb, view);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.targets.sets).toBe(9);
    expect((await readSession(push.id))?.combineCandidates).toEqual([
      { id: fourth.id, title: "Pull B" },
    ]);
    expect(await combineLifts(localDb, push.id, [fourth.id])).toBe(true);
    const extended = (await readSession(fourth.id))!;
    const extendedTitle = `${initialTitle} + Pull B`;
    expect(extended.title).toBe(extendedTitle);
    expect(extended.items.map((planned) => planned.plannedSessionId)).toEqual([
      push.id,
      ...selectedIds,
      fourth.id,
    ]);
    expect(
      (await readLiftSession(localDb, extended)).cards[0]?.targets.sets,
    ).toBe(12);
    const preview = within(
      screen.getByRole("region", { name: "Workout overview" }),
    );
    expect(await preview.findByText(bench.name)).toBeTruthy();
    expect(await preview.findByText(/^12 ×/)).toBeTruthy();
    expect(await localDb.rows("session_log").count()).toBe(0);
    await user.click(preview.getByRole("button", { name: "Start workout" }));
    await screen.findByRole("region", { name: "Lift player" });
    expect(await localDb.rows("session_log").toArray()).toMatchObject([
      { plannedSessionId: push.id, endedAt: null },
    ]);
    expect((await readSession(pull.id))?.inProgress).toBe(true);
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(
      await screen.findByRole("button", {
        name: `Resume ${extendedTitle}`,
      }),
    );
    const player = within(
      await screen.findByRole("region", { name: "Lift player" }),
    );
    await user.click(
      await player.findByRole("radio", { name: "Not to failure" }),
    );
    await user.click(player.getByRole("button", { name: "Log set" }));
    await player.findByRole("list", { name: "Sets" });
    await startLift(localDb, staleView, { timezone: "UTC" });
    expect((await readSession(pull.id))?.session.id).toBe(push.id);
    expect((await readSession(push.id))?.combinedWith).toEqual([
      ...selectedIds,
      fourth.id,
    ]);
    await finishSession(localDb, extended, { rpe: 8, notes: null });
    expect((await weekPlan(weekStartOf(today))).tally.current.lift).toEqual({
      planned: 4,
      done: 4,
    });
    expect(await readHistory(localDb)).toMatchObject([
      {
        log: { plannedSessionId: push.id },
        title: extendedTitle,
      },
    ]);
    expect((await readSession(pull.id))?.session.status).toBe("done");
  });

  it("keeps a completed combination credited if another device logs the absorbed lift", async () => {
    const pull = session({ workoutType: "pull_a" });
    await localDb.rows("planned_session").put(pull);
    const now = Date.now();
    expect(await combineLifts(localDb, push.id, [pull.id], now)).toBe(true);
    const finished = {
      ...sync,
      id: sessionLogId(push.id),
      plannedSessionId: push.id,
      modality: "lift" as const,
      startedAt: now + 1,
      endedAt: now + 2,
      localDate: today,
      timezone: "UTC",
      rpe: null,
      notes: null,
      checked: [],
    };
    await localDb
      .rows("session_log")
      .bulkPut([
        finished,
        { ...finished, id: sessionLogId(pull.id), plannedSessionId: pull.id },
      ]);
    expect((await readSession(pull.id))?.session.id).toBe(push.id);
    expect(
      (await readHistory(localDb)).find(({ log }) => log.id === finished.id)
        ?.title,
    ).toBe("Push A + Pull A");
    expect((await weekPlan(weekStartOf(today))).tally.current.lift).toEqual({
      planned: 2,
      done: 2,
    });
  });

  it("keeps both original prescriptions when a combined lift swaps to an existing exercise", async () => {
    const pull = session({ workoutType: "pull_a" });
    const curl = testExercise({ name: "Curl", substitutionGroup: "upper" });
    await localDb
      .rows("exercise")
      .bulkPut([{ ...bench, substitutionGroup: "upper" }, curl]);
    await localDb.rows("planned_session").put(pull);
    const pushItem = (await localDb.rows("planned_item").toArray()).find(
      (i) => i.plannedSessionId === push.id,
    )!;
    const pullItem = item(
      pull,
      "exercise",
      { ...pushItem.targets, sets: 2 },
      curl.id,
    );
    await localDb.rows("planned_item").put(pullItem);
    expect(await combineLifts(localDb, push.id, [pull.id])).toBe(true);

    const user = userEvent.setup();
    renderAt(`/session/${push.id}`);
    const start = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Start workout",
    });
    await waitFor(() => expect(start.disabled).toBe(false));
    await user.click(start);
    async function swap(cardName: string, substitute: RegExp) {
      const card = within(
        await screen.findByRole("article", { name: cardName }),
      );
      await user.click(card.getByRole("button", { name: "Swap" }));
      const sheet = within(
        await screen.findByRole("dialog", { name: "Swap exercise" }),
      );
      await user.click(
        within(sheet.getByRole("list", { name: "Substitutes" })).getByRole(
          "button",
          { name: substitute },
        ),
      );
    }
    await swap(bench.name, /^Curl/);
    const first = within(await screen.findByRole("article", { name: "Curl" }));
    expect(first.getByText(/^3 ×/)).toBeTruthy();
    const view = (await readSession(push.id))!;
    const { cards } = await readLiftSession(localDb, view);
    expect(
      cards.map((c) => [c.itemId, c.exercise?.id, c.targets.sets]),
    ).toEqual([
      [pushItem.id, curl.id, 3],
      [pullItem.id, curl.id, 2],
    ]);

    const nav = within(screen.getByRole("navigation", { name: "Exercises" }));
    await user.click(nav.getByRole("button", { name: /^Next$/ }));
    await screen.findByText(/^2 ×/);
    await user.click(nav.getByRole("button", { name: "Previous" }));
    await screen.findByText(/^3 ×/);
    await swap("Curl", /^Dumbbell Bench Press/);
    await screen.findByRole("article", { name: bench.name });
    expect(
      (await readLiftSession(localDb, view)).cards.map((c) => c.exercise?.id),
    ).toEqual([bench.id, curl.id]);

    await swap(bench.name, /^Curl/);
    await screen.findByRole("article", { name: "Curl" });
    await user.click(nav.getByRole("button", { name: /^Next$/ }));
    await screen.findByText(/^2 ×/);
    const second = within(screen.getByRole("article", { name: "Curl" }));
    await user.click(second.getByRole("radio", { name: "Not to failure" }));
    await user.click(second.getByRole("button", { name: "Log set" }));
    await second.findByRole("list", { name: "Sets" });
    await user.click(nav.getByRole("button", { name: "Previous" }));
    await screen.findByText(/^3 ×/);
  });

  it("rejects pairs on different dates or once either lift has started", async () => {
    const pull = session({ workoutType: "pull_a", date: addDays(today, 1) });
    await localDb.rows("planned_session").put(pull);
    expect(await combineLifts(localDb, push.id, [])).toBe(false);
    expect(await combineLifts(localDb, push.id, [push.id])).toBe(false);
    expect(await combineLifts(localDb, push.id, [pull.id])).toBe(false);
    await moveSession(localDb, pull, pull, push);
    expect(await combineLifts(localDb, push.id, [pull.id, push.id])).toBe(
      false,
    );
    const view = (await readSession(push.id))!;
    const { cards } = await readLiftSession(localDb, view);
    await logSet(
      localDb,
      view,
      cards[0]!,
      { load: 50, band: null, reps: 8, rir: 2 },
      {
        weightUnit: "lb",
        timezone: deviceTimezone(),
        equipment: DEFAULT_EQUIPMENT,
      },
    );
    expect(await combineLifts(localDb, push.id, [pull.id])).toBe(false);
    expect(await combineLifts(localDb, pull.id, [push.id])).toBe(false);
  });
  it("lists today's sessions by slot with a coach note", async () => {
    renderAt("/");
    const am = await slot("AM");
    const card = within(await am.findByRole("listitem", { name: "Push A" }));
    expect(card.getByText("Lifting")).toBeTruthy();
    expect(card.getByText("1 exercise · 3 sets")).toBeTruthy();
    const pm = await slot("PM");
    expect(pm.getByRole("listitem", { name: "Easy run" })).toBeTruthy();
    expect(pm.getByText("3 mi · RPE 3–4")).toBeTruthy();
    expect(screen.queryByText("Limit climb")).toBeNull();
    expect(screen.getByRole("region", { name: "Coach note" })).toBeTruthy();
  });

  it("lists every lift target and reason in Today's sheet", async () => {
    const curl = testExercise({ name: "Dumbbell Curl" });
    await localDb.rows("exercise").put(curl);
    await localDb.rows("planned_item").put({
      ...item(
        push,
        "exercise",
        {
          sets: 2,
          load: { value: 20, unit: "lb" },
          band: null,
          repMin: 8,
          repMax: 12,
          targetRir: 2,
          restSec: 90,
        },
        curl.id,
        ["An accessory target reason."],
      ),
      position: 1,
    });
    renderAt("/");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Why this? Push A" }));
    const why = await screen.findByRole("dialog", { name: "Why this?" });
    // The targets load after the sheet opens.
    await waitFor(() =>
      expect(why.textContent).toContain("Dumbbell Bench Press"),
    );
    expect(why.textContent).toContain("The planner chose this target");
    expect(why.textContent).toContain("Dumbbell Curl");
    expect(why.textContent).toContain("50 lb per dumbbell");
    expect(why.textContent).toContain("An accessory target reason.");
  });

  it("shows planned climb reasons in Today's sheet", async () => {
    const todayClimb = session({
      date: today,
      modality: "climb",
      workoutType: "limit",
    });
    await localDb.rows("planned_session").put(todayClimb);
    await localDb.rows("planned_item").put(
      item(
        todayClimb,
        "climb_block",
        {
          workoutType: "limit",
          discipline: "boulder",
          grades: { min: "V4", max: "V5" },
          problems: { min: 3, max: 5 },
          maxHardAttempts: 12,
        },
        null,
        ["The planner chose this limit grade from your sends."],
      ),
    );

    const user = userEvent.setup();
    renderAt("/");
    const am = await slot("AM");
    const card = within(
      await am.findByRole("listitem", { name: "Limit climb" }),
    );
    await user.click(
      card.getByRole("button", { name: "Why this? Limit climb" }),
    );
    const why = await screen.findByRole("dialog", { name: "Why this?" });
    expect(why.textContent).toContain(
      "The planner chose this limit grade from your sends.",
    );
    expect(why.textContent).toContain(
      "V4–V5 · 3–5 problems · up to 12 hard attempts",
    );
  });

  it("opens each session in its modality's player", async () => {
    const user = userEvent.setup();
    renderAt("/");
    await user.click(
      await screen.findByRole("button", { name: "Preview Push A" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Push A" }),
    ).toBeTruthy();
    const preview = within(
      screen.getByRole("region", { name: "Workout overview" }),
    );
    expect(await preview.findByText("Dumbbell Bench Press")).toBeTruthy();
    expect(
      preview.getByText("3 × 6–10 · 50 lb per dumbbell · RIR 2 · rest 3:00"),
    ).toBeTruthy();
    expect(screen.queryByRole("timer")).toBeNull();
    await user.click(
      preview.getByRole("button", {
        name: "Why this target for Dumbbell Bench Press",
      }),
    );
    const why = await screen.findByRole("dialog", { name: "Why this?" });
    expect(why.textContent).toContain("The planner chose this target");
    expect(why.textContent).toContain("50 lb per dumbbell");
    await user.click(within(why).getByRole("button", { name: "Close" }));
    expect(
      await localDb.rows("session_log").get(sessionLogId(push.id)),
    ).toBeUndefined();
    await user.click(preview.getByRole("button", { name: "Start workout" }));
    const lift = within(
      await screen.findByRole("region", { name: "Lift player" }),
    );
    expect(await lift.findByRole("timer")).toBeTruthy();
    expect(await lift.findByText("Dumbbell Bench Press")).toBeTruthy();
    expect(
      lift.getByText("3 × 6–10 · 50 lb per dumbbell · RIR 2 · rest 3:00"),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Back" }));
    const resume = await screen.findByRole("button", { name: "Resume Push A" });
    const am = await slot("AM");
    expect(am.getByText("In progress")).toBeTruthy();
    await user.click(resume);
    expect(
      await screen.findByRole("region", { name: "Lift player" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("region", { name: "Workout overview" }),
    ).toBeNull();
    await user.click(
      await screen.findByRole("button", { name: "Discard workout" }),
    );
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Discard workout",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Workout overview" }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(
      await screen.findByRole("button", { name: "Preview Push A" }),
    ).toBeTruthy();
    await user.click(
      await screen.findByRole("button", { name: "Start Easy run" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Easy run" }),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Run player" })).toBeTruthy();
  });

  it("shows finished sessions without a Start button", async () => {
    await localDb
      .rows("planned_session")
      .put({ ...push, status: "done", updatedAt: 1 });
    renderAt("/");
    const am = await slot("AM");
    const card = within(await am.findByRole("listitem", { name: "Push A" }));
    expect(await card.findByText("Done")).toBeTruthy();
    expect(card.queryByRole("button")).toBeNull();
  });

  it("shows a session as done once its log is finished", async () => {
    await localDb.rows("session_log").clear();
    await localDb.rows("session_log").put({
      id: sessionLogId(push.id),
      ...sync,
      plannedSessionId: push.id,
      modality: "lift",
      startedAt: 1,
      endedAt: 2,
      localDate: today,
      timezone: "UTC",
      rpe: 7,
      notes: null,
      checked: [],
    });
    renderAt("/");
    const am = await slot("AM");
    const card = within(await am.findByRole("listitem", { name: "Push A" }));
    expect(await card.findByText("Done")).toBeTruthy();
    expect(card.queryByRole("button")).toBeNull();
    await localDb.rows("session_log").clear();
  });

  it("opens a climb in the climb player and handles a missing session", async () => {
    renderAt(`/session/${climb.id}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Limit climb" }),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Climb player" })).toBeTruthy();
    cleanup();
    renderAt(`/session/${newId()}`);
    expect(
      await screen.findByRole("heading", { name: "Session not found" }),
    ).toBeTruthy();
  });

  it("shows a soft training load warning when the week spikes", async () => {
    const monday = weekStartOf(today);
    await localDb.rows("session_log").bulkPut([
      // A 5-week baseline of 300 a week, then 600 this week: +100%.
      ...[5, 4, 3, 2, 1].map((w) =>
        loadLog({ localDate: addDays(monday, -7 * w) }),
      ),
      loadLog({ rpe: 10 }),
    ]);
    renderAt("/");
    const region = within(
      await screen.findByRole("region", { name: "Training load" }),
    );
    expect(
      region.getByText("This week's load is 100% above your 4-week average."),
    ).toBeTruthy();
    expect(
      region.getByText("A heads-up, not an injury prediction."),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Coach note" })).toBeTruthy();
  });

  it("shows no training load card when the week has no warnings", async () => {
    const monday = weekStartOf(today);
    await localDb.rows("session_log").bulkPut(
      // A steady 300 every week, this one included: nothing to flag.
      [6, 5, 4, 3, 2, 1, 0].map((w) =>
        loadLog({ localDate: addDays(monday, -7 * w) }),
      ),
    );
    expect((await readTrainingLoad(monday)).warnings).toEqual([]);
    renderAt("/");
    await screen.findByRole("region", { name: "Coach note" });
    expect(screen.queryByRole("region", { name: "Training load" })).toBeNull();
  });
});

describe("Today weekly review card", () => {
  const monday = weekStartOf(today);
  const lastMonday = addDays(monday, -7);

  beforeEach(() => {
    localStorage.clear();
  });

  it("offers last week's review and dismiss marks it seen", async () => {
    const user = userEvent.setup();
    await localDb.rows("planned_session").put(session({ date: lastMonday }));
    renderAt("/");
    const card = within(
      await screen.findByRole("region", { name: "Weekly review" }),
    );
    expect(card.getByText("Last week's review is ready.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Weekly review" })).toBeNull();

    await user.click(card.getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Weekly review" }),
      ).toBeNull(),
    );
    expect(weeklyReviewSeen()).toBe(monday);
    expect(screen.getByRole("link", { name: "Weekly review" })).toBeTruthy();
  });

  it("resurfaces after the week rolls over even when last week's was seen", async () => {
    // This device dismissed (or opened) last week's review: the flag holds
    // last week's Monday, so a new week brings the card back.
    markWeeklyReviewSeen(lastMonday);
    await localDb.rows("planned_session").put(session({ date: lastMonday }));
    renderAt("/");
    expect(
      await screen.findByRole("region", { name: "Weekly review" }),
    ).toBeTruthy();
  });

  it("stays a link once this week's review was already seen", async () => {
    markWeeklyReviewSeen(monday);
    await localDb.rows("planned_session").put(session({ date: lastMonday }));
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Weekly review" })).toBeTruthy(),
    );
    expect(screen.queryByRole("region", { name: "Weekly review" })).toBeNull();
  });

  it("is only a link when last week had nothing to review", async () => {
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Weekly review" })).toBeTruthy(),
    );
    expect(screen.queryByRole("region", { name: "Weekly review" })).toBeNull();
  });

  it("opens the review from the card, which marks it seen", async () => {
    const user = userEvent.setup();
    await localDb.rows("planned_session").put(session({ date: lastMonday }));
    renderAt("/");
    const card = within(
      await screen.findByRole("region", { name: "Weekly review" }),
    );
    await user.click(card.getByRole("button", { name: "Open review" }));
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Weekly review",
      }),
    ).toBeTruthy();
    await waitFor(() => expect(weeklyReviewSeen()).toBe(monday));
  });

  it("shows a skipped session's drop reason", async () => {
    const dropped = session({
      modality: "climb",
      workoutType: "limit",
      status: "skipped",
    });
    await localDb.rows("planned_session").put(dropped);
    await localDb.rows("plan_override").put({
      id: dropOverrideId(dropped.id),
      ...sync,
      kind: "drop",
      plannedSessionId: dropped.id,
      weekId: dropped.weekId,
      data: { reason: "Dropped to keep key workouts." },
      opId: newId(),
      supersededAt: null,
    });
    renderAt("/");
    const card = within(
      await screen.findByRole("listitem", { name: "Limit climb" }),
    );
    expect(card.getByText("Skipped")).toBeTruthy();
    expect(card.getByText("Dropped to keep key workouts.")).toBeTruthy();
  });
});
