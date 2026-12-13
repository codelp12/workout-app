import "fake-indexeddb/auto";
import {
  combineOverrideId,
  liftCombinations,
  newId,
  sessionLogId,
  type PlannedSession,
  type SessionLog,
  type SetLog,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { openLocalDb } from "../sync/local-db";
import { combineLifts } from "./combine";

const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const plan = (): PlannedSession => ({
  id: newId(),
  ...sync,
  weekId: null,
  date: "2026-11-09",
  slot: "am",
  modality: "lift",
  workoutType: "push_a",
  templateId: null,
  intent: "support",
  status: "planned",
  generatedBy: "test",
});

const planned = [plan(), plan(), plan()];
const [primary, absorbed, added] = planned;
const db = openLocalDb(`combine-test-${newId()}`);

describe("combineLifts", () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
    await db.rows("planned_session").bulkPut(planned);
  });

  it("preserves temporarily invalid partners when adding another lift", async () => {
    expect(primary && absorbed && added).toBeTruthy();
    const a = primary!;
    const b = absorbed!;
    const c = added!;

    expect(await combineLifts(db, a.id, [b.id], 100)).toBe(true);

    const log: SessionLog = {
      id: sessionLogId(b.id),
      ...sync,
      plannedSessionId: b.id,
      modality: "lift",
      startedAt: 200,
      endedAt: null,
      localDate: b.date,
      timezone: "UTC",
      rpe: null,
      notes: null,
      checked: [],
    };
    const set: SetLog = {
      id: newId(),
      ...sync,
      sessionLogId: log.id,
      exerciseId: newId(),
      index: 0,
      loadValue: 20,
      loadUnit: "lb",
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      completedAt: 250,
    };
    await db.rows("session_log").put(log);
    await db.rows("set_log").put(set);
    const firstOverride = await db
      .rows("plan_override")
      .get(combineOverrideId(a.id));
    expect(liftCombinations([firstOverride!], planned, [log], [set])).toEqual(
      new Map(),
    );

    expect(await combineLifts(db, a.id, [c.id], 300)).toBe(true);
    const override = await db
      .rows("plan_override")
      .get(combineOverrideId(a.id));
    expect(override?.data).toEqual({ otherSessionIds: [b.id, c.id] });

    await db.rows("session_log").delete(log.id);
    await db.rows("set_log").delete(set.id);
    expect(
      liftCombinations(
        [override!],
        planned,
        await db.rows("session_log").toArray(),
        await db.rows("set_log").toArray(),
      ),
    ).toEqual(new Map([[a.id, [b.id, c.id]]]));
  });

  it("drops a partner another combination has claimed since", async () => {
    const a = primary!;
    const b = absorbed!;
    const c = added!;
    const d = plan();
    await db.rows("planned_session").put(d);

    expect(await combineLifts(db, a.id, [b.id], 100)).toBe(true);
    await db.rows("plan_override").put({
      id: combineOverrideId(d.id),
      ...sync,
      createdAt: 200,
      updatedAt: 200,
      kind: "combine",
      plannedSessionId: d.id,
      weekId: null,
      data: { otherSessionIds: [b.id] },
      opId: newId(),
      supersededAt: null,
    });

    expect(await combineLifts(db, a.id, [c.id], 300)).toBe(true);
    expect(
      (await db.rows("plan_override").get(combineOverrideId(a.id)))?.data,
    ).toEqual({ otherSessionIds: [c.id] });
  });
});
