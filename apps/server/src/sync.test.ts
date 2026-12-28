import {
  DEFAULT_BARBELL_RANGE,
  combineOverrideId,
  defaultSettings,
  defaultTemplateId,
  dropOverrideId,
  MAX_PUSH_OPS,
  newId,
  plannedSessionId,
  readinessCheckinId,
  sessionLogId,
  type EntityName,
  type PullResponse,
  type PushResponse,
  type SyncChange,
  type SyncOp,
  type UpsertData,
} from "@workout-app/shared";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { setPassword } from "./auth.js";
import { openDb, runMigrations, type Db } from "./db.js";
import { planCurrentWeek, replanUpcoming } from "./plan.js";
import {
  engineDecision,
  exercise,
  planOverride,
  plannedItem,
  settings,
  syncCounter,
  template,
} from "./schema.js";
import { seedExercises, seedTemplates } from "./seed.js";
import { OWNER_USER_ID } from "./sync.js";

const PASSWORD = "correct horse battery";
const T0 = Date.UTC(2026, 9, 31, 14);
const json = { "content-type": "application/json" };

let app: ReturnType<typeof createApp>;
let cookie: string;
let db: Db;
let now = T0;

beforeEach(async () => {
  db = openDb(":memory:");
  runMigrations(db);
  now = T0;
  app = createApp(db, { now: () => now, planWeeks: false });
  await setPassword(db, PASSWORD);
  const res = await app.request("/api/auth/login", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ password: PASSWORD }),
  });
  cookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

const project = (
  fields: Partial<UpsertData<"project">> = {},
): UpsertData<"project"> => ({
  id: newId(),
  createdAt: T0,
  updatedAt: T0,
  deletedAt: null,
  name: "Blue overhang",
  grade: "V5",
  status: "active",
  sentAt: null,
  notes: null,
  ...fields,
});

const ascent = (
  fields: Partial<UpsertData<"ascent">> = {},
): UpsertData<"ascent"> => ({
  id: newId(),
  createdAt: T0,
  updatedAt: T0,
  deletedAt: null,
  sessionLogId: newId(),
  projectId: null,
  grade: "V4",
  style: "flash",
  attempts: 1,
  tags: [],
  ...fields,
});

const upsert = <E extends EntityName>(
  entity: E,
  data: UpsertData<E>,
  opId = newId(),
) => ({ opId, entity, action: "upsert", data }) as SyncOp;

const del = (entity: EntityName, id: string, deletedAt: number) =>
  ({
    opId: newId(),
    entity,
    action: "delete",
    data: { id, deletedAt },
  }) as SyncOp;

const pushRaw = (body: unknown, auth = cookie) =>
  app.request("/api/sync/push", {
    method: "POST",
    headers: { ...json, cookie: auth },
    body: JSON.stringify(body),
  });

async function push(ops: unknown[]): Promise<PushResponse> {
  const res = await pushRaw({ ops });
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
}

async function pull(since: number, limit?: number): Promise<PullResponse> {
  const query = limit === undefined ? "" : `&limit=${limit}`;
  const res = await app.request(`/api/sync/pull?since=${since}${query}`, {
    headers: { cookie },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as PullResponse;
}

/** A device with an outbox, a pull cursor and a local copy of every row. */
class Client {
  outbox: SyncOp[] = [];
  cursor = 0;
  rows = new Map<string, SyncChange["row"]>();

  queue(...ops: SyncOp[]) {
    this.outbox.push(...ops);
  }

  /** `dropResponse` simulates the connection dying after the server applied the batch. */
  async push({ dropResponse = false } = {}) {
    const response = await push(this.outbox);
    if (dropResponse) return response;
    const acked = new Set(response.results.map((r) => r.opId));
    this.outbox = this.outbox.filter((op) => !acked.has(op.opId));
    return response;
  }

  async pull(limit?: number) {
    let page: PullResponse;
    do {
      page = await pull(this.cursor, limit);
      for (const { row } of page.changes) this.rows.set(row.id, row);
      this.cursor = page.cursor;
    } while (page.hasMore);
  }
}

describe("POST /api/sync/push", () => {
  it("normalizes legacy barbell lists from old clients", async () => {
    const defaults = defaultSettings("UTC", T0);
    const legacy = {
      ...defaults,
      equipment: { ...defaults.equipment, barbells: [20, 30, 40] },
    } as unknown as UpsertData<"settings">;
    const op = upsert("settings", legacy);

    expect((await push([op])).results[0]?.status).toBe("applied");
    expect(db.select().from(settings).get()?.equipment.barbells).toEqual(
      DEFAULT_BARBELL_RANGE,
    );
  });

  it("round-trips the diet phase through sync", async () => {
    const first = new Client();
    const second = new Client();
    const row: UpsertData<"settings"> = {
      ...defaultSettings("UTC", T0),
      dietPhase: "cut",
    };
    first.queue(upsert("settings", row));

    await first.push();
    expect(db.select().from(settings).get()?.dietPhase).toBe("cut");
    await second.pull();

    expect(second.rows.get(row.id)).toMatchObject({ dietPhase: "cut" });
  });

  it("preserves a finished lift when a stale device pushes a start before pulling", async () => {
    const plannedSessionId = newId();
    const stale = {
      id: sessionLogId(plannedSessionId),
      createdAt: T0 + 2,
      updatedAt: T0 + 2,
      deletedAt: null,
      plannedSessionId,
      modality: "lift",
      startedAt: T0 + 2,
      endedAt: null,
      localDate: "2026-10-31",
      timezone: "UTC",
      rpe: null,
      notes: null,
      checked: [],
    } satisfies UpsertData<"session_log">;
    const finished = {
      ...stale,
      createdAt: T0,
      updatedAt: T0 + 1,
      startedAt: T0,
      endedAt: T0 + 1,
      rpe: 8,
      notes: "Finished",
      checked: ["warm-up"],
    };
    const first = new Client();
    const second = new Client();
    first.queue(upsert("session_log", finished));
    await first.push();
    second.queue(upsert("session_log", stale));
    await second.push();
    await second.pull();
    expect(second.rows.get(stale.id)).toMatchObject(finished);

    second.queue(upsert("session_log", { ...stale, checked: ["wall-slides"] }));
    await second.push();
    await first.pull();
    expect(first.rows.get(stale.id)).toMatchObject({
      ...finished,
      checked: ["warm-up", "wall-slides"],
    });
  });
  it("round-trips a combine override to another device", async () => {
    const first = new Client();
    const second = new Client();
    const primaryId = newId();
    const opId = newId();
    const combination = {
      id: combineOverrideId(primaryId),
      createdAt: T0,
      updatedAt: T0,
      deletedAt: null,
      kind: "combine",
      plannedSessionId: primaryId,
      weekId: null,
      data: { otherSessionIds: [newId()] },
      opId,
      supersededAt: null,
    } satisfies UpsertData<"plan_override">;
    first.queue(upsert("plan_override", combination, opId));
    await first.push();
    await second.pull();
    expect(second.rows.get(combination.id)).toMatchObject(combination);
  });
  it("round-trips a drop override to another device", async () => {
    const first = new Client();
    const second = new Client();
    const sessionId = newId();
    const opId = newId();
    const drop = {
      id: dropOverrideId(sessionId),
      createdAt: T0,
      updatedAt: T0,
      deletedAt: null,
      kind: "drop",
      plannedSessionId: sessionId,
      weekId: null,
      data: {
        reason:
          "Dropped support session to keep key workouts without stacking volume.",
      },
      opId,
      supersededAt: null,
    } satisfies UpsertData<"plan_override">;
    first.queue(upsert("plan_override", drop, opId));
    await first.push();
    await second.pull();
    expect(second.rows.get(drop.id)).toMatchObject(drop);
  });

  it("applies upserts and stamps them with the owner and a server seq", async () => {
    const row = project();
    const op = upsert("project", {
      ...row,
      userId: 99,
      serverSeq: 999,
    } as never);
    const { results, cursor } = await push([op]);
    expect(results).toEqual([
      { opId: op.opId, status: "applied", serverSeq: 1 },
    ]);
    expect(cursor).toBe(1);
    const { changes } = await pull(0);
    expect(changes).toEqual([
      { entity: "project", row: { ...row, userId: 1, serverSeq: 1 } },
    ]);
  });

  it("skips duplicate ops in a batch and replayed ops in later batches", async () => {
    const op = upsert("project", project());
    const first = await push([op, op]);
    expect(first.results.map((r) => r.status)).toEqual([
      "applied",
      "duplicate",
    ]);
    const replay = await push([op]);
    expect(replay.results).toEqual([{ opId: op.opId, status: "duplicate" }]);
    expect(replay.cursor).toBe(1);
    expect((await pull(0)).changes).toHaveLength(1);
  });

  it("doesn't re-apply a replayed op over a newer write", async () => {
    const row = project();
    const create = upsert("project", row);
    await push([create, upsert("project", { ...row, grade: "V6" })]);
    await push([create]);
    expect((await pull(0)).changes[0]!.row).toMatchObject({ grade: "V6" });
  });

  it("rejects invalid ops one by one and applies the rest", async () => {
    const good = upsert("project", project());
    const badData = upsert("project", {
      ...project(),
      status: "nope",
    } as never);
    const badEntity = { ...good, opId: newId(), entity: "nope" };
    const { results } = await push([badData, good, badEntity]);
    expect(results.map((r) => r.status)).toEqual([
      "rejected",
      "applied",
      "rejected",
    ]);
    const [first] = results;
    expect(first?.status === "rejected" && first.error).toContain("status");
    expect((await pull(0)).changes).toHaveLength(1);

    // A rejected op leaves no receipt, so a fixed op with the same id applies.
    const fixed = upsert("project", project(), badData.opId);
    expect((await push([fixed])).results[0]!.status).toBe("applied");
  });

  it("keeps the first write's createdAt", async () => {
    const row = project();
    await push([upsert("project", row)]);
    await push([upsert("project", { ...row, createdAt: T0 + 5, notes: "x" })]);
    expect((await pull(0)).changes[0]!.row).toMatchObject({
      createdAt: T0,
      notes: "x",
      serverSeq: 2,
    });
  });

  it("rejects malformed batches", async () => {
    const op = upsert("project", project());
    expect((await pushRaw({ ops: [] })).status).toBe(400);
    expect((await pushRaw({ ops: [{ ...op, opId: "x" }] })).status).toBe(400);
    expect(
      (await pushRaw({ ops: Array(MAX_PUSH_OPS + 1).fill(op) })).status,
    ).toBe(400);
    expect((await pushRaw("nope")).status).toBe(400);
  });

  it("needs a session", async () => {
    expect((await pushRaw({ ops: [] }, "")).status).toBe(401);
    expect((await app.request("/api/sync/pull")).status).toBe(401);
  });
});

describe("two clients", () => {
  it("converge, with the later push winning regardless of client clocks", async () => {
    const phone = new Client();
    const laptop = new Client();
    const row = project();
    phone.queue(upsert("project", row));
    await phone.push();
    await laptop.pull();
    expect(laptop.rows.get(row.id)).toMatchObject({ grade: "V5" });

    // The phone's clock is ahead, but the laptop's edit reaches the server last.
    phone.queue(
      upsert("project", { ...row, grade: "V6", updatedAt: T0 + 60_000 }),
    );
    laptop.queue(upsert("project", { ...row, grade: "V7", updatedAt: T0 + 1 }));
    await phone.push();
    await laptop.push();
    await phone.pull();
    await laptop.pull();
    expect(phone.rows.get(row.id)).toMatchObject({ grade: "V7" });
    expect(laptop.rows.get(row.id)).toEqual(phone.rows.get(row.id));
  });

  it("propagate deletes as tombstones", async () => {
    const phone = new Client();
    const laptop = new Client();
    const row = project();
    laptop.queue(upsert("project", row));
    await laptop.push();
    await phone.pull();

    phone.queue(del("project", row.id, T0 + 10));
    const { results } = await phone.push();
    expect(results[0]).toMatchObject({ status: "applied", serverSeq: 2 });
    await laptop.pull();
    expect(laptop.rows.get(row.id)).toMatchObject({
      deletedAt: T0 + 10,
      updatedAt: T0 + 10,
      serverSeq: 2,
    });

    // Pulling from scratch still returns the tombstone, not nothing.
    const fresh = new Client();
    await fresh.pull();
    expect(fresh.rows.get(row.id)).toMatchObject({ deletedAt: T0 + 10 });
  });

  it("treat a delete of a row the server never had as a no-op", async () => {
    const op = del("project", newId(), T0);
    const { results, cursor } = await push([op]);
    expect(results).toEqual([
      { opId: op.opId, status: "applied", serverSeq: null },
    ]);
    expect(cursor).toBe(0);
    expect((await pull(0)).changes).toEqual([]);
  });
});

describe("flaky network", () => {
  it("loses nothing and duplicates nothing when push responses are lost", async () => {
    const phone = new Client();
    const rows = [project(), project(), project()];
    phone.queue(...rows.slice(0, 2).map((r) => upsert("project", r)));
    await phone.push({ dropResponse: true });
    expect(phone.outbox).toHaveLength(2);

    // Retry with more ops queued behind the ones the server already has.
    phone.queue(upsert("project", rows[2]!));
    const { results } = await phone.push();
    expect(results.map((r) => r.status)).toEqual([
      "duplicate",
      "duplicate",
      "applied",
    ]);
    expect(phone.outbox).toEqual([]);

    const laptop = new Client();
    await laptop.pull();
    expect([...laptop.rows.keys()].sort()).toEqual(
      rows.map((r) => r.id).sort(),
    );
  });

  it("resumes a pull from the last cursor after a lost page", async () => {
    await push([1, 2, 3].map(() => upsert("project", project())));
    const lost = await pull(0, 2);
    const retry = await pull(0, 2);
    expect(retry).toEqual(lost);
  });
});

describe("GET /api/sync/pull", () => {
  it("pages through every change across entities in seq order", async () => {
    const ops = Array.from({ length: 25 }, (_, i) =>
      i % 3 ? upsert("project", project()) : upsert("ascent", ascent()),
    );
    await push(ops);

    const pages: PullResponse[] = [];
    let cursor = 0;
    do {
      pages.push(await pull(cursor, 10));
      cursor = pages.at(-1)!.cursor;
    } while (pages.at(-1)!.hasMore);

    expect(pages.map((p) => p.changes.length)).toEqual([10, 10, 5]);
    expect(pages.map((p) => p.cursor)).toEqual([10, 20, 25]);
    const changes = pages.flatMap((p) => p.changes);
    expect(changes.map((c) => c.row.serverSeq)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect(changes.map((c) => c.entity)).toEqual(ops.map((op) => op.entity));
    expect(await pull(25)).toEqual({ changes: [], cursor: 25, hasMore: false });
  });

  it("returns a row once, at its latest seq, after repeated edits", async () => {
    const row = project();
    await push([upsert("project", row), upsert("ascent", ascent())]);
    await push([upsert("project", { ...row, notes: "edited" })]);
    const { changes } = await pull(0);
    expect(changes.map((c) => [c.entity, c.row.serverSeq])).toEqual([
      ["ascent", 2],
      ["project", 3],
    ]);
    expect((await pull(2)).changes.map((c) => c.row.id)).toEqual([row.id]);
  });

  it("rejects a bad cursor or limit", async () => {
    for (const query of ["since=-1", "since=abc", "limit=0", "limit=5000"]) {
      const res = await app.request(`/api/sync/pull?${query}`, {
        headers: { cookie },
      });
      expect(res.status).toBe(400);
    }
  });
});

describe("server lift replanning", () => {
  it("updates only future unstarted lift items on a log push", async () => {
    now = Date.UTC(2026, 10, 4, 15);
    seedExercises(db, 0);
    seedTemplates(db, 0);
    db.insert(settings)
      .values({
        ...defaultSettings("UTC", 0),
        userId: OWNER_USER_ID,
        serverSeq: 0,
      })
      .run();
    const weekStart = "2026-11-02";
    planCurrentWeek(db, now);

    const mondayId = plannedSessionId(weekStart, "push_a");
    const mondayItem = db
      .select()
      .from(plannedItem)
      .where(eq(plannedItem.plannedSessionId, mondayId))
      .orderBy(plannedItem.position)
      .get()!;
    expect(mondayItem.exerciseId).not.toBeNull();
    const exerciseId = mondayItem.exerciseId!;
    db.update(exercise)
      .set({
        equipment: ["dumbbell"],
        substitutionGroup: null,
        progressionModel: "e1rm_rir",
        increment: null,
      })
      .where(eq(exercise.id, exerciseId))
      .run();
    const pushBId = defaultTemplateId("push_b");
    const pushB = db
      .select()
      .from(template)
      .where(eq(template.id, pushBId))
      .get()!;
    db.update(template)
      .set({
        slots: pushB.slots.map((slot, index) =>
          index === 0 ? { ...slot, exerciseId, substitutionGroup: null } : slot,
        ),
      })
      .where(eq(template.id, pushBId))
      .run();
    expect(db.transaction((tx) => replanUpcoming(tx, now))).toBeGreaterThan(0);

    const tuesdayId = plannedSessionId(weekStart, "pull_a");
    const loggedTodayId = plannedSessionId(weekStart, "legs_a");
    const fridayId = plannedSessionId(weekStart, "push_b");
    const rowsFor = (sessionId: string) =>
      db
        .select()
        .from(plannedItem)
        .where(eq(plannedItem.plannedSessionId, sessionId))
        .orderBy(plannedItem.position)
        .all();
    const mondayBefore = rowsFor(mondayId);
    const tuesdayBefore = rowsFor(tuesdayId);
    const loggedTodayBefore = rowsFor(loggedTodayId);
    const futureBefore = rowsFor(fridayId).find((item) => item.position === 0)!;
    expect(futureBefore.targets.load).toBeNull();
    const futureDecisionBefore = db
      .select()
      .from(engineDecision)
      .where(eq(engineDecision.id, futureBefore.id))
      .get()!;
    const override: UpsertData<"plan_override"> = {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      kind: "move",
      plannedSessionId: fridayId,
      weekId: null,
      data: { date: "2026-11-06", slot: "am" },
      opId: newId(),
      supersededAt: null,
    };
    const cursor =
      db.select({ seq: syncCounter.lastSeq }).from(syncCounter).get()?.seq ?? 0;
    const mondayLog = {
      id: sessionLogId(mondayId),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      plannedSessionId: mondayId,
      modality: "lift",
      startedAt: Date.UTC(2026, 10, 2, 14),
      endedAt: Date.UTC(2026, 10, 2, 15),
      localDate: weekStart,
      timezone: "UTC",
      rpe: null,
      notes: null,
      checked: [],
    } satisfies UpsertData<"session_log">;
    const loggedToday = {
      id: sessionLogId(loggedTodayId),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      plannedSessionId: loggedTodayId,
      modality: "lift",
      startedAt: Date.UTC(2026, 10, 4, 15),
      endedAt: null,
      localDate: "2026-11-04",
      timezone: "UTC",
      rpe: null,
      notes: null,
      checked: [],
    } satisfies UpsertData<"session_log">;
    const sets = Array.from({ length: 3 }, (_, index) => ({
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      sessionLogId: mondayLog.id,
      exerciseId,
      index,
      loadValue: 40,
      loadUnit: "lb" as const,
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      completedAt: Date.UTC(2026, 10, 2, 15),
    })) satisfies UpsertData<"set_log">[];
    now += 60_000;
    const response = await push([
      upsert("session_log", mondayLog),
      upsert("session_log", loggedToday),
      ...sets.map((set) => upsert("set_log", set)),
      upsert("plan_override", override, override.opId),
    ]);
    expect(
      response.results.every((result) => result.status === "applied"),
    ).toBe(true);
    const changes = await pull(cursor, 1000);

    expect(rowsFor(mondayId)).toEqual(mondayBefore);
    expect(rowsFor(tuesdayId)).toEqual(tuesdayBefore);
    expect(rowsFor(loggedTodayId)).toEqual(loggedTodayBefore);
    const futureAfter = rowsFor(fridayId).find((item) => item.position === 0)!;
    const futureDecisionAfter = db
      .select()
      .from(engineDecision)
      .where(eq(engineDecision.id, futureAfter.id))
      .get()!;
    expect(futureDecisionAfter.createdAt).toBeGreaterThan(
      futureDecisionBefore.createdAt,
    );
    expect(futureAfter.targets.load).not.toBeNull();
    expect(futureAfter.reasons.some((reason) => reason.includes("e1RM"))).toBe(
      true,
    );
    expect(futureAfter.serverSeq).toBeGreaterThan(futureBefore.serverSeq);
    expect(
      changes.changes.some(
        (change) =>
          change.entity === "planned_item" && change.row.id === futureAfter.id,
      ),
    ).toBe(true);
    expect(
      db
        .select()
        .from(planOverride)
        .where(eq(planOverride.id, override.id))
        .get(),
    ).toMatchObject(override);

    const plannedSeqs = new Map(
      db
        .select()
        .from(plannedItem)
        .all()
        .map((item) => [item.id, item.serverSeq] as const),
    );
    const nextCursor =
      db.select({ seq: syncCounter.lastSeq }).from(syncCounter).get()?.seq ?? 0;
    now += 60_000;
    await push([upsert("session_log", mondayLog)]);
    const repeated = await pull(nextCursor, 1000);
    expect(
      repeated.changes.filter((change) => change.entity === "planned_item"),
    ).toEqual([]);
    expect(
      db
        .select()
        .from(plannedItem)
        .all()
        .every((item) => item.serverSeq === plannedSeqs.get(item.id)),
    ).toBe(true);
  });

  it("syncs readiness_checkin upserts and updates across clients", async () => {
    const id = readinessCheckinId("2026-11-02");
    const first: UpsertData<"readiness_checkin"> = {
      id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      date: "2026-11-02",
      sleep: 3,
      energy: 2,
      soreness: { legs: 2, upperPush: 1, upperPull: 1, forearmsFingers: 0 },
      motivation: 3,
      painFlags: [{ region: "knee", severity: 4 }],
      restingHr: 56,
      hrv: 58,
      bodyweight: { value: 175, unit: "lb" },
      suggestionAction: null,
    };
    const res1 = await push([upsert("readiness_checkin", first)]);
    expect(res1.results[0]?.status).toBe("applied");

    const updated: UpsertData<"readiness_checkin"> = {
      ...first,
      updatedAt: now + 5_000,
      suggestionAction: "accepted",
    };
    const res2 = await push([upsert("readiness_checkin", updated)]);
    expect(res2.results[0]?.status).toBe("applied");

    const pulled = await pull(0, 100);
    const checkins = pulled.changes.filter(
      (c) => c.entity === "readiness_checkin",
    );
    expect(checkins).toHaveLength(1);
    expect(checkins[0]?.row).toMatchObject({
      id,
      date: "2026-11-02",
      sleep: 3,
      energy: 2,
      painFlags: [{ region: "knee", severity: 4 }],
      suggestionAction: "accepted",
    });
  });
});
