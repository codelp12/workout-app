import "fake-indexeddb/auto";
import {
  newId,
  sessionLogId,
  weekId,
  type Ascent,
  type PlannedItem,
  type PlannedSession,
  type PlanOverride,
  type RunLog,
  type SessionLog,
  type SetLog,
  type Template,
  type Week,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { testExercise } from "../library/test-exercise";
import { localDb } from "../sync";
import { readDebrief } from "./debrief";

const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const WEEK_START = "2026-11-02"; // Monday
const week: Week = {
  id: weekId(WEEK_START),
  ...sync,
  blockId: newId(),
  index: 0,
  startDate: WEEK_START,
  type: "loading",
  engineVersion: "test",
};

const session = (fields: Partial<PlannedSession>): PlannedSession => ({
  id: newId(),
  ...sync,
  weekId: week.id,
  date: WEEK_START,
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
  startedAt: 10,
  endedAt: 3600_010,
  localDate: WEEK_START,
  timezone: "UTC",
  rpe: null,
  notes: null,
  checked: [],
  ...fields,
});

const finishedLog = (
  session: PlannedSession,
  fields: Partial<SessionLog> = {},
) =>
  log({
    id: sessionLogId(session.id),
    plannedSessionId: session.id,
    modality: session.modality,
    localDate: session.date,
    ...fields,
  });

const setRow = (
  sessionLogId: string,
  exerciseId: string,
  index: number,
  values: { load?: number; reps: number; rir?: number | null },
): SetLog => ({
  id: newId(),
  ...sync,
  sessionLogId,
  exerciseId,
  index,
  loadValue: values.load ?? null,
  loadUnit: values.load === undefined ? null : "lb",
  band: null,
  reps: values.reps,
  rir: values.rir ?? null,
  isWarmup: false,
  completedAt: 20 + index,
});

const runRow = (sessionLogId: string, fields: Partial<RunLog>): RunLog => ({
  id: newId(),
  ...sync,
  sessionLogId,
  workoutType: "easy",
  distanceValue: 3,
  distanceUnit: "mi",
  durationSec: 1800,
  avgHr: null,
  elevationValue: null,
  elevationUnit: null,
  rpe: 4,
  splits: [],
  completed: true,
  ...fields,
});

const ascentRow = (sessionLogId: string, fields: Partial<Ascent>): Ascent => ({
  id: newId(),
  ...sync,
  sessionLogId,
  projectId: null,
  grade: "V4",
  style: "send",
  attempts: 1,
  tags: [],
  ...fields,
});

const template = (fields: Partial<Template>): Template => ({
  id: newId(),
  ...sync,
  name: "Push A",
  modality: "lift",
  intensityClass: "moderate",
  intent: "support",
  slots: [],
  ...fields,
});

const texts = (lines: { code: string; text: string }[]) =>
  lines.map((l) => l.text);

const squat = testExercise({ name: "Dumbbell Squat", equipment: ["dumbbell"] });

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
  await localDb.rows("week").put(week);
});

describe("readDebrief", () => {
  it("compares records against an earlier session left unfinished", async () => {
    const open = log({ localDate: "2026-10-26", endedAt: null });
    const today = log({});
    await localDb.rows("exercise").put(squat);
    await localDb.rows("session_log").bulkPut([open, today]);
    await localDb
      .rows("set_log")
      .bulkPut([
        setRow(open.id, squat.id, 0, { load: 80, reps: 8 }),
        setRow(today.id, squat.id, 0, { load: 60, reps: 8 }),
      ]);
    expect(texts(await readDebrief(today.id))).toEqual(["No new PRs."]);
  });

  it("returns nothing for a missing, deleted or unfinished log", async () => {
    expect(await readDebrief(newId())).toEqual([]);
    const gone = log({ deletedAt: 100 });
    await localDb.rows("session_log").put(gone);
    expect(await readDebrief(gone.id)).toEqual([]);
    const open = log({ endedAt: null });
    await localDb.rows("session_log").put(open);
    expect(await readDebrief(open.id)).toEqual([]);
  });

  it("reports a lift's PRs, targets and the week standing", async () => {
    const push = session({ templateId: null });
    const wednesday = session({
      date: "2026-11-04",
      modality: "run",
      workoutType: "easy",
    });
    const friday = session({ date: "2026-11-06", workoutType: "pull_a" });
    const pushLog = finishedLog(push);
    const older = log({
      localDate: "2026-10-26",
      startedAt: 1,
      endedAt: 2,
    });
    await localDb.rows("exercise").put(squat);
    await localDb.rows("planned_session").bulkPut([push, wednesday, friday]);
    await localDb.rows("planned_item").put(
      item(push.id, {
        exerciseId: squat.id,
        targets: {
          sets: 3,
          load: { value: 60, unit: "lb" },
          band: null,
          repMin: 6,
          repMax: 10,
          targetRir: 2,
          restSec: 150,
        },
      }),
    );
    await localDb.rows("session_log").bulkPut([pushLog, older]);
    await localDb
      .rows("set_log")
      .bulkPut([
        setRow(older.id, squat.id, 0, { load: 60, reps: 8, rir: 2 }),
        setRow(pushLog.id, squat.id, 0, { load: 60, reps: 10, rir: 2 }),
        setRow(pushLog.id, squat.id, 1, { load: 60, reps: 10, rir: 2 }),
        setRow(pushLog.id, squat.id, 2, { load: 60, reps: 10, rir: 2 }),
      ]);

    const lines = await readDebrief(pushLog.id);
    expect(lines.map((l) => l.code)).toEqual([
      "prs",
      "targets",
      "week_standing",
    ]);
    expect(lines[0]!.text).toBe("PRs: Dumbbell Squat e1RM 80 lb.");
    expect(lines[1]!.text).toBe("Targets: all 1 met.");
    expect(lines[2]!.text).toBe("Week: on track · 1 of 3 sessions done.");
  });

  it("adds a next-time target when the session's template has a slot", async () => {
    const pushTemplate = template({
      slots: [
        {
          exerciseId: squat.id,
          substitutionGroup: null,
          sets: 3,
          repMin: 6,
          repMax: 8,
          targetRir: 2,
          restSec: 150,
          ramp: false,
        },
      ],
    });
    const push = session({ templateId: pushTemplate.id });
    const pushLog = finishedLog(push);
    const older = log({ localDate: "2026-10-19", startedAt: 1, endedAt: 2 });
    await localDb.rows("template").put(pushTemplate);
    await localDb.rows("exercise").put(squat);
    await localDb.rows("planned_session").put(push);
    await localDb.rows("planned_item").put(
      item(push.id, {
        exerciseId: squat.id,
        targets: {
          sets: 3,
          load: { value: 60, unit: "lb" },
          band: null,
          repMin: 6,
          repMax: 8,
          targetRir: 2,
          restSec: 150,
        },
      }),
    );
    await localDb.rows("session_log").bulkPut([pushLog, older]);
    await localDb
      .rows("set_log")
      .bulkPut([
        setRow(older.id, squat.id, 0, { load: 60, reps: 8, rir: 2 }),
        ...[0, 1, 2].map((i) =>
          setRow(pushLog.id, squat.id, i, { load: 60, reps: 8, rir: 2 }),
        ),
      ]);

    expect(texts(await readDebrief(pushLog.id))).toContain(
      "Next time: Dumbbell Squat 65 lb × 6–8.",
    );
  });

  it("doesn't count a later session as history on an earlier log", async () => {
    const monday = session({});
    const friday = session({ date: "2026-11-06", slot: "pm" });
    const mondayLog = finishedLog(monday);
    const fridayLog = finishedLog(friday, { startedAt: 20 });
    await localDb.rows("exercise").put(squat);
    await localDb.rows("planned_session").bulkPut([monday, friday]);
    await localDb.rows("session_log").bulkPut([mondayLog, fridayLog]);
    await localDb
      .rows("set_log")
      .bulkPut([
        setRow(mondayLog.id, squat.id, 0, { load: 60, reps: 8, rir: 2 }),
        setRow(fridayLog.id, squat.id, 0, { load: 65, reps: 8, rir: 2 }),
      ]);

    const mondayLines = await readDebrief(mondayLog.id);
    expect(texts(mondayLines)).toContain(
      "First time logged: PRs count from next session.",
    );
    const fridayLines = await readDebrief(fridayLog.id);
    expect(texts(fridayLines)).toContain("PRs: Dumbbell Squat e1RM 82 lb.");
  });

  it("counts a combined lift as done under its primary's log", async () => {
    const push = session({});
    const pull = session({ date: "2026-11-04", slot: "pm" });
    const run = session({
      date: "2026-11-06",
      modality: "run",
      workoutType: "easy",
    });
    const pushLog = finishedLog(push);
    const combine: PlanOverride = {
      id: newId(),
      ...sync,
      kind: "combine",
      plannedSessionId: push.id,
      weekId: null,
      data: { otherSessionIds: [pull.id] },
      opId: newId(),
      supersededAt: null,
    };
    await localDb.rows("planned_session").bulkPut([push, pull, run]);
    await localDb.rows("plan_override").put(combine);
    await localDb.rows("session_log").put(pushLog);

    const standing = (await readDebrief(pushLog.id)).at(-1);
    expect(standing?.text).toBe("Week: on track · 2 of 3 sessions done.");
  });

  it("leaves skipped and moved sessions out of the standing", async () => {
    const push = session({});
    const skipped = session({ date: "2026-11-04", status: "skipped" });
    const moved = session({ date: "2026-11-05", status: "moved" });
    const pushLog = finishedLog(push);
    await localDb.rows("planned_session").bulkPut([push, skipped, moved]);
    await localDb.rows("session_log").put(pushLog);

    const standing = (await readDebrief(pushLog.id)).at(-1);
    expect(standing?.text).toBe("Week: on track · 1 of 1 sessions done.");
  });

  it("counts the run week only up to the debriefed run", async () => {
    const wednesday = session({
      date: "2026-11-04",
      modality: "run",
      workoutType: "easy",
    });
    const friday = session({
      date: "2026-11-06",
      modality: "run",
      workoutType: "easy",
      slot: "pm",
    });
    const wednesdayLog = finishedLog(wednesday);
    const fridayLog = finishedLog(friday, { startedAt: 30 });
    await localDb.rows("planned_session").bulkPut([wednesday, friday]);
    await localDb.rows("planned_item").bulkPut([
      item(wednesday.id, {
        kind: "run_segment",
        targets: {
          workoutType: "easy",
          distance: { value: 3, unit: "mi" },
          targetRpe: { min: 3, max: 4 },
        },
      }),
      item(friday.id, {
        kind: "run_segment",
        targets: {
          workoutType: "easy",
          distance: { value: 3, unit: "mi" },
          targetRpe: { min: 3, max: 4 },
        },
      }),
    ]);
    await localDb.rows("session_log").bulkPut([wednesdayLog, fridayLog]);
    await localDb
      .rows("run_log")
      .bulkPut([runRow(wednesdayLog.id, {}), runRow(fridayLog.id, {})]);

    const lines = await readDebrief(wednesdayLog.id);
    expect(lines.map((l) => l.code)).toEqual([
      "planned_vs_actual",
      "effort",
      "week_vs_plan",
      "week_standing",
    ]);
    expect(lines[0]!.text).toBe("Distance: 3 mi of 3 mi planned.");
    expect(lines[1]!.text).toBe("Effort: RPE 4, on target (3–4).");
    // Friday's run is logged but after this one: the week shows 3, not 6.
    expect(lines[2]!.text).toBe(
      "This week: 3 mi of 6 mi planned. Missed runs aren't made up.",
    );
    expect(lines[3]!.text).toBe("Week: on track · 1 of 2 sessions done.");
  });

  it("reports a climb pyramid and the standing for a finished climb", async () => {
    const climb = session({
      modality: "climb",
      workoutType: "volume",
    });
    const climbLog = finishedLog(climb);
    await localDb.rows("planned_session").put(climb);
    await localDb.rows("session_log").put(climbLog);
    await localDb
      .rows("ascent")
      .bulkPut([
        ascentRow(climbLog.id, { grade: "V4" }),
        ascentRow(climbLog.id, { grade: "V4" }),
        ascentRow(climbLog.id, { grade: "V3" }),
      ]);

    expect(texts(await readDebrief(climbLog.id))).toEqual([
      "Pyramid: 2×V4 · 1×V3.",
      "Hardest send: V4.",
      "Week: on track · 1 of 1 sessions done.",
    ]);
  });
});
