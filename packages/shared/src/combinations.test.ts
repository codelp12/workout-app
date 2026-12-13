import { describe, expect, it } from "vitest";
import {
  combineOverrideDataSchema,
  combineOverrideOtherSessionIds,
  type PlanOverride,
  type PlannedSession,
  type SessionLog,
  type SetLog,
} from "./entities.js";
import { liftCombinations } from "./combinations.js";
import { newId } from "./ids.js";

const plan = (fields: Partial<PlannedSession> = {}): PlannedSession => ({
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
  generatedBy: "test",
  ...fields,
});

const override = (
  primary: string,
  data: Record<string, unknown>,
  updatedAt = 0,
): PlanOverride => ({
  id: newId(),
  userId: 1,
  createdAt: 0,
  updatedAt,
  deletedAt: null,
  serverSeq: 1,
  kind: "combine",
  plannedSessionId: primary,
  weekId: null,
  data,
  opId: newId(),
  supersededAt: null,
});

const openLog = (plannedSessionId: string): SessionLog => ({
  id: newId(),
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
  plannedSessionId,
  modality: "lift",
  startedAt: 0,
  endedAt: null,
  localDate: "2026-11-09",
  timezone: "UTC",
  rpe: null,
  notes: null,
  checked: [],
});

describe("combine override data", () => {
  it("normalizes new and legacy data", () => {
    const other = newId();
    expect(
      combineOverrideOtherSessionIds(
        combineOverrideDataSchema.parse({ otherSessionIds: [other] }),
      ),
    ).toEqual([other]);
    expect(
      combineOverrideOtherSessionIds(
        combineOverrideDataSchema.parse({ otherSessionId: other }),
      ),
    ).toEqual([other]);
  });

  it("requires at least one id in new data", () => {
    expect(
      combineOverrideDataSchema.safeParse({ otherSessionIds: [] }).success,
    ).toBe(false);
  });
});

describe("liftCombinations", () => {
  it("keeps valid others when one other is invalid", () => {
    const primary = plan();
    const valid = [plan(), plan()];
    const run = plan({ modality: "run" });
    const done = plan({ status: "done" });
    const logged = plan();
    const selfLog = openLog(logged.id);
    const set: Pick<SetLog, "sessionLogId" | "deletedAt"> = {
      sessionLogId: selfLog.id,
      deletedAt: null,
    };
    const ids = [
      primary.id,
      newId(),
      run.id,
      done.id,
      logged.id,
      ...valid.map((p) => p.id),
      valid[0]!.id,
    ];

    expect(
      liftCombinations(
        [override(primary.id, { otherSessionIds: ids })],
        [primary, ...valid, run, done, logged],
        [selfLog],
        [set],
      ),
    ).toEqual(new Map([[primary.id, valid.map((p) => p.id)]]));
  });

  it("reads legacy data and gives newer overrides first use of an other", () => {
    const first = plan();
    const second = plan();
    const shared = plan();
    const remaining = plan();

    expect(
      liftCombinations(
        [
          override(first.id, { otherSessionId: shared.id }, 2),
          override(
            second.id,
            { otherSessionIds: [shared.id, remaining.id] },
            1,
          ),
        ],
        [first, second, shared, remaining],
        [],
        [],
      ),
    ).toEqual(
      new Map([
        [first.id, [shared.id]],
        [second.id, [remaining.id]],
      ]),
    );
  });
});
