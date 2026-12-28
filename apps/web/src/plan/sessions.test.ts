import "fake-indexeddb/auto";
import {
  dropOverrideId,
  moveOverrideId,
  newId,
  type PlannedItem,
  type PlannedSession,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../sync";
import {
  changeReason,
  formatLongDate,
  formatRange,
  climbDetail,
  liftDetail,
  type LiftTargets,
  type ClimbTargets,
  sessionSummary,
  sessionTitle,
  readSession,
  type SessionView,
} from "./sessions";

const session = (fields: Partial<PlannedSession>): PlannedSession => ({
  id: newId(),
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
  weekId: null,
  date: "2026-11-09",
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
  kind: PlannedItem["kind"],
  targets: Record<string, unknown>,
): PlannedItem => ({
  id: newId(),
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
  plannedSessionId: newId(),
  position: 0,
  kind,
  exerciseId: null,
  targets,
  reasons: [],
});

const view = (s: PlannedSession, items: PlannedItem[]): SessionView => ({
  session: s,
  planned: { date: s.date, slot: s.slot },
  inProgress: false,
  title: "",
  items,
  exerciseNames: new Map(),
  combineCandidates: [],
});

const lift: LiftTargets = {
  sets: 3,
  load: { value: 60, unit: "lb" },
  band: null,
  repMin: 6,
  repMax: 10,
  targetRir: 2,
  restSec: 150,
};

const climbTargets = (overrides: Partial<ClimbTargets> = {}): ClimbTargets => ({
  workoutType: "limit",
  discipline: "boulder",
  warmup: null,
  grades: { min: "V4", max: "V6" },
  problems: { min: 3, max: 5 },
  restSec: { min: 180, max: 300 },
  format: null,
  layout: null,
  rounds: null,
  backoff: null,
  maxHardAttempts: 12,
  hardFrom: "V3",
  pain: null,
  ...overrides,
});

describe("session titles", () => {
  it("prefers the template name", () => {
    expect(sessionTitle(session({}), "My Push")).toBe("My Push");
  });

  it("names workout types without a template", () => {
    expect(sessionTitle(session({ workoutType: "legs_b" }), null)).toBe(
      "Legs B",
    );
    expect(sessionTitle(session({ workoutType: "long" }), null)).toBe(
      "Long run",
    );
    expect(sessionTitle(session({ workoutType: "limit" }), null)).toBe(
      "Limit climb",
    );
    expect(sessionTitle(session({ workoutType: "tempo" }), null)).toBe("Tempo");
  });
});

describe("session summaries", () => {
  it("counts a lift's exercises and sets", () => {
    const s = session({});
    expect(
      sessionSummary(view(s, [item("exercise", lift), item("exercise", lift)])),
    ).toBe("2 exercises · 6 sets");
    expect(sessionSummary(view(s, []))).toBe("No exercises yet");
  });

  it("gives a run's distance and effort", () => {
    const s = session({ modality: "run", workoutType: "easy" });
    expect(
      sessionSummary(
        view(s, [
          item("run_segment", {
            workoutType: "easy",
            distance: { value: 3.5, unit: "mi" },
            targetRpe: { min: 3, max: 4 },
          }),
        ]),
      ),
    ).toBe("3.5 mi · RPE 3–4");
    expect(
      sessionSummary(
        view(s, [
          item("run_segment", {
            workoutType: "easy",
            distance: null,
            targetRpe: { min: 7, max: 7 },
          }),
        ]),
      ),
    ).toBe("RPE 7");
  });

  it("gives a quality run's reps, pace and time", () => {
    const s = session({ modality: "run", workoutType: "threshold" });
    expect(
      sessionSummary(
        view(s, [
          item("run_segment", {
            workoutType: "threshold",
            distance: { value: 4.2, unit: "mi" },
            targetRpe: { min: 7, max: 7 },
            pace: { zone: "threshold", min: 406, max: 420 },
            minutes: 38,
            quality: {
              work: 3000,
              advances: 0,
              reps: { count: 3, minutes: 6, recoveryMinutes: 1.5 },
            },
            strides: null,
          }),
        ]),
      ),
    ).toBe(
      "4.2 mi · about 38 min · 3 × 6 min (1:30 jog) · threshold 6:46–7:00/mi · RPE 7",
    );
    expect(
      sessionSummary(
        view(s, [
          item("run_segment", {
            workoutType: "easy",
            distance: { value: 3, unit: "km" },
            targetRpe: { min: 3, max: 4 },
            pace: { zone: "easy", min: 330, max: 360 },
            minutes: 17,
            quality: null,
            strides: { count: 6, seconds: 20 },
          }),
        ]),
      ),
    ).toBe(
      "3 km · about 17 min · easy 5:30–6:00/km · RPE 3–4 · 6 × 20 s strides",
    );
  });

  it("gives a time trial's all-out distance and goal", () => {
    const s = session({ modality: "run", workoutType: "time_trial" });
    expect(
      sessionSummary(
        view(s, [
          item("run_segment", {
            workoutType: "time_trial",
            distance: { value: 5, unit: "mi" },
            targetRpe: { min: 9, max: 10 },
            pace: null,
            minutes: 40,
            quality: null,
            strides: null,
            trial: { distance: { value: 3.11, unit: "mi" }, goalSec: 1200 },
          }),
        ]),
      ),
    ).toBe("5 mi · about 40 min · 3.11 mi all-out, goal 20:00 · RPE 9–10");
  });

  it("gives a climb's grades and problem count", () => {
    const s = session({ modality: "climb", workoutType: "limit" });
    const targets = {
      workoutType: "limit",
      discipline: "boulder",
      grades: { min: "V4", max: "V6" },
      problems: { min: 3, max: 5 },
      maxHardAttempts: 12,
    };
    expect(sessionSummary(view(s, [item("climb_block", targets)]))).toBe(
      "V4–V6 · 3–5 problems · up to 12 hard attempts",
    );
    expect(
      sessionSummary(
        view(s, [item("climb_block", { ...targets, grades: null })]),
      ),
    ).toBe("3–5 problems · up to 12 hard attempts");
  });
});

describe("climb details", () => {
  it("formats pyramids, 4×4s, limit sessions and older targets", () => {
    expect(
      climbDetail(
        climbTargets({
          workoutType: "volume",
          format: "pyramid",
          grades: { min: "V2", max: "V3" },
          problems: { min: 12, max: 12 },
        }),
      ),
    ).toEqual(["Pyramid", "V2–V3", "12 problems"]);
    expect(
      climbDetail(
        climbTargets({
          workoutType: "volume",
          format: "4x4",
          grades: { min: "V2", max: "V3" },
          problems: { min: 4, max: 4 },
          rounds: 4,
        }),
      ),
    ).toEqual(["4×4", "V2–V3", "4 problems × 4 rounds"]);
    expect(climbDetail(climbTargets())).toEqual([
      "V4–V6",
      "3–5 problems",
      "up to 12 hard attempts",
    ]);
    expect(climbDetail(climbTargets({ maxHardAttempts: null }))).toEqual([
      "V4–V6",
      "3–5 problems",
    ]);
    expect(climbDetail(climbTargets({ grades: null }))).toEqual([
      "3–5 problems",
      "up to 12 hard attempts",
    ]);
    expect(
      climbDetail({
        ...climbTargets(),
        format: undefined,
        rounds: undefined,
        layout: undefined,
        backoff: undefined,
        hardFrom: undefined,
      } as unknown as ClimbTargets),
    ).toEqual(["V4–V6", "3–5 problems", "up to 12 hard attempts"]);
  });
});

describe("formatting", () => {
  it("formats ranges, dates and lift targets", () => {
    expect(formatRange({ min: 2, max: 2 })).toBe("2");
    expect(formatLongDate("2026-11-09")).toMatch(/Monday/);
    expect(liftDetail(lift)).toBe("3 × 6–10 · 60 lb · RIR 2 · rest 2:30");
    expect(liftDetail(lift, false, "per dumbbell")).toBe(
      "3 × 6–10 · 60 lb per dumbbell · RIR 2 · rest 2:30",
    );
    expect(liftDetail(lift, false, "total")).toBe(
      "3 × 6–10 · 60 lb total · RIR 2 · rest 2:30",
    );
    expect(
      liftDetail({
        ...lift,
        load: null,
        band: "Red",
        repMin: 12,
        repMax: 12,
        targetRir: null,
        restSec: 60,
      }),
    ).toBe("3 × 12 · Red · rest 1:00");
  });
});

describe("changeReason", () => {
  const emptyView = (fields: Partial<PlannedSession>): SessionView => {
    const row = session(fields);
    return {
      ...view(row, []),
      session: row,
      planned: { date: row.date, slot: row.slot },
    };
  };
  const movedView = (fields: Partial<PlannedSession>): SessionView => ({
    ...emptyView({ date: "2026-11-11", ...fields }),
    planned: { date: "2026-11-09", slot: "am" },
  });

  it("returns the stored drop reason for skipped sessions", () => {
    const dropped = {
      ...emptyView({ status: "skipped" }),
      dropReason: "Dropped to keep key workouts.",
    };
    expect(changeReason(dropped, "2026-11-09")).toBe(
      "Dropped to keep key workouts.",
    );
  });

  it("explains an old skip whose reason was never saved", () => {
    expect(changeReason(emptyView({ status: "skipped" }), "2026-11-09")).toBe(
      "Dropped from the plan by an earlier replan; the reason wasn't saved.",
    );
  });

  it("returns the stored move reason and a by-hand fallback", () => {
    const moved = movedView({});
    expect(
      changeReason(
        { ...moved, moveReason: "Moved after a schedule move." },
        "2026-11-09",
      ),
    ).toBe("Moved after a schedule move.");
    expect(changeReason(moved, "2026-11-09")).toBe("Moved by you.");
  });

  it("explains a missed planned session and stays quiet otherwise", () => {
    expect(changeReason(emptyView({ date: "2026-11-08" }), "2026-11-09")).toBe(
      "Missed — skipped instead of stacking make-up volume.",
    );
    expect(
      changeReason(emptyView({ date: "2026-11-09" }), "2026-11-09"),
    ).toBeNull();
  });

  it("calls a hand-moved session that wasn't done by its new day missed", () => {
    const view = emptyView({ date: "2026-11-08" });
    expect(
      changeReason(
        { ...view, planned: { date: "2026-11-07", slot: "am" } },
        "2026-11-09",
      ),
    ).toBe("Missed — skipped instead of stacking make-up volume.");
  });
});

describe("session override reasons", () => {
  beforeEach(async () => {
    await Promise.all([
      localDb.rows("planned_session").clear(),
      localDb.rows("planned_item").clear(),
      localDb.rows("plan_override").clear(),
      localDb.rows("session_log").clear(),
      localDb.rows("set_log").clear(),
    ]);
  });

  it("reads move and drop reasons from the latest live overrides", async () => {
    const moved = session({ id: newId() });
    const dropped = session({ id: newId(), status: "skipped" });
    await localDb.rows("planned_session").bulkPut([moved, dropped]);
    await localDb.rows("plan_override").bulkPut([
      {
        id: moveOverrideId(moved.id),
        userId: 1,
        createdAt: 0,
        updatedAt: 2,
        deletedAt: null,
        serverSeq: 1,
        kind: "move",
        plannedSessionId: moved.id,
        weekId: moved.weekId,
        data: {
          date: "2026-11-11",
          slot: "pm",
          reason: "Moved after a schedule move.",
        },
        opId: newId(),
        supersededAt: null,
      },
      {
        id: dropOverrideId(dropped.id),
        userId: 1,
        createdAt: 0,
        updatedAt: 3,
        deletedAt: null,
        serverSeq: 1,
        kind: "drop",
        plannedSessionId: dropped.id,
        weekId: dropped.weekId,
        data: { reason: "Dropped to keep key workouts." },
        opId: newId(),
        supersededAt: null,
      },
      {
        id: newId(),
        userId: 1,
        createdAt: 0,
        updatedAt: 4,
        deletedAt: null,
        serverSeq: 1,
        kind: "drop",
        plannedSessionId: dropped.id,
        weekId: dropped.weekId,
        data: { reason: "Stale reason." },
        opId: newId(),
        supersededAt: 5,
      },
    ]);

    expect((await readSession(moved.id))?.moveReason).toBe(
      "Moved after a schedule move.",
    );
    expect((await readSession(dropped.id))?.dropReason).toBe(
      "Dropped to keep key workouts.",
    );
  });
});
