import "fake-indexeddb/auto";
import {
  addDays,
  combineOverrideId,
  defaultSettings,
  moveOverrideId,
  newId,
  sessionLogId,
  weekId,
  type Block,
  type EntityRow,
  type PlanOverride,
  type PlannedItem,
  type PlannedSession,
  type RunLog,
  type SessionLog,
  type Week,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../sync";
import { readWeeklyReview, weeklyReviewDue } from "./weekly-review";

const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

// Current week; the review reads the one before it, and the one before that.
const BEFORE = "2026-01-05";
const LAST = "2026-01-12";
const NOW = "2026-01-19";

const block: Block = {
  id: newId(),
  ...sync,
  name: "Block",
  startDate: BEFORE,
  weekCount: 4,
  engineVersion: "test",
};

const weekRow = (startDate: string, index: number, type: Week["type"]) => ({
  id: weekId(startDate),
  ...sync,
  blockId: block.id,
  index,
  startDate,
  type,
  engineVersion: "test",
});

const session = (fields: Partial<PlannedSession>): PlannedSession => ({
  id: newId(),
  ...sync,
  weekId: weekId(LAST),
  date: LAST,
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
  localDate: LAST,
  timezone: "UTC",
  rpe: null,
  notes: null,
  checked: [],
  ...fields,
});

const finishedFor = (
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

const runRow = (sessionLogId: string, fields: Partial<RunLog>): RunLog => ({
  id: newId(),
  ...sync,
  sessionLogId,
  workoutType: "easy",
  distanceValue: 5,
  distanceUnit: "mi",
  durationSec: 2700,
  avgHr: null,
  elevationValue: null,
  elevationUnit: null,
  rpe: 4,
  splits: [],
  completed: true,
  ...fields,
});

const override = (fields: Partial<PlanOverride>): PlanOverride => ({
  id: newId(),
  ...sync,
  kind: "move",
  plannedSessionId: null,
  weekId: null,
  data: {},
  opId: newId(),
  supersededAt: null,
  ...fields,
});

const settings = (
  onboarding: EntityRow<"settings">["onboarding"] = null,
): EntityRow<"settings"> => ({
  ...defaultSettings("UTC", 0),
  ...sync,
  onboarding,
});

const seed = async (rows: {
  settings?: EntityRow<"settings">;
  weeks?: Week[];
  sessions?: PlannedSession[];
  items?: PlannedItem[];
  logs?: SessionLog[];
  runs?: RunLog[];
  overrides?: PlanOverride[];
}) => {
  await localDb.rows("settings").put(rows.settings ?? settings());
  await localDb.rows("block").put(block);
  await localDb.rows("week").bulkPut(rows.weeks ?? []);
  await localDb.rows("planned_session").bulkPut(rows.sessions ?? []);
  await localDb.rows("planned_item").bulkPut(rows.items ?? []);
  await localDb.rows("session_log").bulkPut(rows.logs ?? []);
  await localDb.rows("run_log").bulkPut(rows.runs ?? []);
  await localDb.rows("plan_override").bulkPut(rows.overrides ?? []);
};

beforeEach(async () => {
  await Promise.all(localDb.tables.map((t) => t.clear()));
});

describe("readWeeklyReview", () => {
  it("counts done, dropped and extra sessions per modality", async () => {
    const done = session({ modality: "lift" });
    const undone = session({ modality: "lift", date: addDays(LAST, 2) });
    const skipped = session({
      modality: "run",
      status: "skipped",
      date: addDays(LAST, 1),
    });
    const extra = log({
      modality: "climb",
      localDate: addDays(LAST, 4),
    });
    const gone = session({ modality: "run", deletedAt: 5 });
    // A finished log for a planned session since deleted is an extra too.
    const orphaned = log({ plannedSessionId: gone.id, modality: "run" });
    await seed({
      weeks: [weekRow(LAST, 2, "loading"), weekRow(NOW, 3, "loading")],
      sessions: [done, undone, skipped, gone],
      logs: [finishedFor(done), extra, orphaned],
    });
    const review = await readWeeklyReview(NOW);
    expect(review.lastWeekStart).toBe(LAST);
    expect(review.compliance.lift).toEqual({
      planned: 2,
      done: 1,
      dropped: 0,
      extra: 0,
    });
    expect(review.compliance.run).toEqual({
      planned: 0,
      done: 0,
      dropped: 1,
      extra: 1,
    });
    expect(review.compliance.climb).toEqual({
      planned: 0,
      done: 0,
      dropped: 0,
      extra: 1,
    });
    expect(review.from).toBeNull();
  });

  it("counts a combined lift done by its primary's log", async () => {
    const primary = session({ modality: "lift", workoutType: "push_a" });
    const other = session({
      modality: "lift",
      workoutType: "pull_a",
      date: addDays(LAST, 2),
    });
    await seed({
      sessions: [primary, other],
      logs: [finishedFor(primary)],
      overrides: [
        override({
          id: combineOverrideId(primary.id),
          kind: "combine",
          plannedSessionId: primary.id,
          data: { otherSessionIds: [other.id] },
        }),
      ],
    });
    const review = await readWeeklyReview(NOW);
    expect(review.compliance.lift).toEqual({
      planned: 2,
      done: 2,
      dropped: 0,
      extra: 0,
    });
  });

  it("dates a moved session where the owner put it", async () => {
    const moved = session({ modality: "run", date: LAST });
    const stayed = session({ modality: "run", date: LAST });
    await seed({
      sessions: [moved, stayed],
      overrides: [
        override({
          id: moveOverrideId(moved.id),
          kind: "move",
          plannedSessionId: moved.id,
          data: { date: addDays(NOW, 1), slot: "am" },
        }),
      ],
    });
    const review = await readWeeklyReview(NOW);
    // The moved session lands in this week, not the reviewed one.
    expect(review.compliance.run).toEqual({
      planned: 1,
      done: 0,
      dropped: 0,
      extra: 0,
    });
    expect(review.thisWeekRuns.map((s) => s.sessionId)).toContain(moved.id);
  });

  it("counts a partial first week from when tracking began", async () => {
    // Onboarding finished Wednesday of the reviewed week.
    const completedAt = Date.UTC(2026, 0, 14, 12);
    const before = session({ modality: "lift", date: LAST }); // Monday, ignored
    const alsoBefore = session({
      modality: "run",
      date: addDays(LAST, 1), // Tuesday, ignored
    });
    const after = session({ modality: "lift", date: addDays(LAST, 3) });
    const afterDone = session({
      modality: "run",
      date: addDays(LAST, 4),
    });
    await seed({
      settings: settings({
        completedAt,
        lifts: [],
        run: null,
        climb: null,
      }),
      sessions: [before, alsoBefore, after, afterDone],
      logs: [finishedFor(afterDone)],
    });
    const review = await readWeeklyReview(NOW);
    expect(review.from).toBe("2026-01-14");
    expect(review.compliance.lift).toEqual({
      planned: 1,
      done: 0,
      dropped: 0,
      extra: 0,
    });
    expect(review.compliance.run).toEqual({
      planned: 1,
      done: 1,
      dropped: 0,
      extra: 0,
    });
  });

  it("notes no partial week when tracking began this week", async () => {
    // Onboarding finished and the first log landed this week: last week's
    // undone sessions still don't count, but there's no partial-week note.
    const planned = session({ modality: "lift", date: LAST });
    await seed({
      settings: settings({
        completedAt: Date.parse(`${NOW}T12:00:00Z`),
        lifts: [],
        run: null,
        climb: null,
      }),
      sessions: [planned],
      logs: [log({ localDate: NOW })],
    });
    const review = await readWeeklyReview(NOW);
    expect(review.from).toBeNull();
    expect(review.compliance.lift).toEqual({
      planned: 0,
      done: 0,
      dropped: 0,
      extra: 0,
    });
  });

  it("compares running against the week before, and the VDOT it moves", async () => {
    const easyLast = log({
      modality: "run",
      localDate: addDays(LAST, 1),
    });
    const trialLast = log({
      modality: "run",
      localDate: addDays(LAST, 4),
    });
    const crossLast = log({ modality: "run", localDate: addDays(LAST, 5) });
    const easyBefore = log({ modality: "run", localDate: BEFORE });
    const runSession = session({ modality: "run", workoutType: "easy" });
    const thisRun = session({
      modality: "run",
      workoutType: "long",
      weekId: weekId(NOW),
      date: addDays(NOW, 5),
    });
    await seed({
      settings: settings({
        completedAt: Date.UTC(2025, 11, 1, 12),
        lifts: [],
        run: {
          distanceValue: 5,
          distanceUnit: "km",
          durationSec: 1500,
          rpe: 8,
          weeklyDistance: 20,
          date: addDays(BEFORE, -7),
        },
        climb: null,
      }),
      weeks: [weekRow(NOW, 0, "loading")],
      sessions: [runSession, thisRun],
      items: [
        item(runSession.id, {
          targets: {
            workoutType: "easy",
            distance: { value: 4, unit: "mi" },
            targetRpe: { min: 3, max: 5 },
          },
        }),
        item(thisRun.id, {
          targets: {
            workoutType: "long",
            distance: { value: 9, unit: "mi" },
            targetRpe: { min: 3, max: 5 },
          },
          reasons: ["Long run grows by a mile."],
        }),
      ],
      logs: [easyLast, trialLast, crossLast, easyBefore],
      runs: [
        runRow(easyLast.id, { distanceValue: 6, durationSec: 3000 }),
        runRow(trialLast.id, {
          workoutType: "time_trial",
          distanceValue: 5,
          distanceUnit: "km",
          durationSec: 1200,
        }),
        runRow(crossLast.id, {
          workoutType: "cross_train",
          distanceValue: 12,
          durationSec: 2400,
        }),
        runRow(easyBefore.id, { distanceValue: 5, durationSec: 2500 }),
      ],
    });
    const review = await readWeeklyReview(NOW);
    expect(review.run.last.runs).toBe(2);
    expect(review.run.last.distance).toBeCloseTo(9.10694, 3);
    expect(review.run.last.crossTrainSeconds).toBe(2400);
    expect(review.run.before.runs).toBe(1);
    expect(review.run.before.distance).toBeCloseTo(5, 5);
    expect(review.run.plannedLast).toBeCloseTo(4, 5);
    expect(review.run.plannedThis).toBeCloseTo(9, 5);
    // The setup run set the earlier VDOT; last week's time trial replaced it.
    expect(review.run.vdotBefore).not.toBeNull();
    expect(review.run.vdotAfter).not.toBeNull();
    expect(review.run.vdotAfter!.value).not.toBeCloseTo(
      review.run.vdotBefore!.value,
      3,
    );
    expect(review.run.vdotAfter!.source).toBe("time_trial");
    // This week's run session is listed with its summary and reasons.
    expect(review.thisWeekRuns).toHaveLength(1);
    expect(review.thisWeekRuns[0]!.reasons).toEqual([
      "Long run grows by a mile.",
    ]);
    expect(review.thisWeekRuns[0]!.summary).toContain("9");
  });

  it("reads the deload countdown from this week's block", async () => {
    await seed({ weeks: [weekRow(NOW, 1, "loading")] });
    const review = await readWeeklyReview(NOW);
    expect(review.weekType).toBe("loading");
    expect(review.deloadIn).toBe(2);
  });

  it("has no week or countdown when this week isn't planned", async () => {
    await seed({});
    const review = await readWeeklyReview(NOW);
    expect(review.weekType).toBeNull();
    expect(review.deloadIn).toBeNull();
    expect(review.load.week.weekStart).toBe(LAST);
  });
});

describe("weeklyReviewDue", () => {
  it("is false with nothing planned or logged last week", async () => {
    await seed({});
    expect(await weeklyReviewDue(NOW)).toBe(false);
  });

  it("is true with a planned session last week", async () => {
    await seed({ sessions: [session({ date: addDays(LAST, 2) })] });
    expect(await weeklyReviewDue(NOW)).toBe(true);
  });

  it("is true with only a finished log last week", async () => {
    await seed({ logs: [log({ localDate: LAST })] });
    expect(await weeklyReviewDue(NOW)).toBe(true);
  });

  it("ignores unfinished logs and other weeks", async () => {
    await seed({
      logs: [
        log({ localDate: LAST, endedAt: null }),
        log({ localDate: NOW }),
        log({ localDate: LAST, deletedAt: 7 }),
      ],
    });
    expect(await weeklyReviewDue(NOW)).toBe(false);
  });
});
