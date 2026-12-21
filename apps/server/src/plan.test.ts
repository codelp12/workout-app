import {
  DEFAULT_BARBELL_RANGE,
  DEFAULT_EQUIPMENT,
  SETTINGS_ID,
  defaultSettings,
  weekId,
  type PullResponse,
} from "@workout-app/shared";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { setPassword } from "./auth.js";
import { openDb, runMigrations, type Db } from "./db.js";
import { ownerSettings, planCurrentWeek, replanUpcoming } from "./plan.js";
import {
  block,
  engineDecision,
  plannedItem,
  plannedSession,
  readinessCheckin,
  settings,
  week,
} from "./schema.js";
import { seedExercises, seedTemplates } from "./seed.js";
import { OWNER_USER_ID } from "./sync.js";
import { plannedSessionId, readinessCheckinId } from "@workout-app/shared";

let db: Db;

const ownerIn = (timezone: string) =>
  db
    .insert(settings)
    .values({
      ...defaultSettings(timezone, 0),
      userId: OWNER_USER_ID,
      serverSeq: 1,
    })
    .run();

const weeks = () =>
  db
    .select()
    .from(week)
    .all()
    .map((w) => [w.startDate, w.index, w.type]);

beforeEach(() => {
  db = openDb(":memory:");
  runMigrations(db);
});

describe("planCurrentWeek", () => {
  it("normalizes legacy equipment when reading owner settings", () => {
    const defaults = defaultSettings("UTC", 0);
    db.insert(settings)
      .values({
        ...defaults,
        userId: OWNER_USER_ID,
        serverSeq: 1,
        equipment: {
          ...DEFAULT_EQUIPMENT,
          barbells: [20, 30, 40],
        },
      } as never)
      .run();

    const owner = db.transaction((tx) => ownerSettings(tx, 1));
    expect(owner.equipment.barbells).toEqual(DEFAULT_BARBELL_RANGE);
  });

  it("does not replan until the current week exists", () => {
    const now = Date.UTC(2026, 10, 4, 15);
    expect(db.transaction((tx) => replanUpcoming(tx, now))).toBe(0);
  });

  it("replans upcoming runs when the setup run changes", () => {
    seedExercises(db, 0);
    seedTemplates(db, 0);
    ownerIn("America/New_York");
    const now = Date.UTC(2026, 10, 2, 15); // Mon
    planCurrentWeek(db, now);
    const runItems = () =>
      db
        .select()
        .from(plannedSession)
        .all()
        .filter((s) => s.modality === "run" && s.date >= "2026-11-02")
        .map(
          (s) =>
            db
              .select()
              .from(plannedItem)
              .where(eq(plannedItem.plannedSessionId, s.id))
              .get()!.targets,
        );
    expect(runItems().every((t) => t.pace === null)).toBe(true);
    // As if an older plan had made the quality run intervals.
    const qualityId = plannedSessionId("2026-11-02", "quality");
    const quality = db
      .select()
      .from(plannedSession)
      .where(eq(plannedSession.id, qualityId))
      .get()!;
    db.update(plannedSession)
      .set({ workoutType: "intervals" })
      .where(eq(plannedSession.id, quality.id))
      .run();

    db.update(settings)
      .set({
        onboarding: {
          completedAt: now,
          lifts: [],
          run: {
            distanceValue: 5,
            distanceUnit: "km",
            durationSec: 20 * 60,
            rpe: 9,
            weeklyDistance: 20,
            date: "2026-11-01",
          },
          climb: null,
        },
      })
      .where(eq(settings.id, SETTINGS_ID))
      .run();
    expect(db.transaction((tx) => replanUpcoming(tx, now))).toBeGreaterThan(0);
    const items = runItems();
    expect(items).toHaveLength(3);
    for (const t of items) expect(t.pace).not.toBeNull();
    expect(
      db
        .select()
        .from(plannedSession)
        .where(eq(plannedSession.id, quality.id))
        .get()!.workoutType,
    ).toBe("threshold");
  });

  it("plans a week once, with the seeded templates", () => {
    seedExercises(db, 0);
    seedTemplates(db, 0);
    ownerIn("America/New_York");
    const now = Date.UTC(2026, 10, 4, 15); // Wed
    expect(planCurrentWeek(db, now)).toBe(true);
    expect(planCurrentWeek(db, now)).toBe(false);
    expect(planCurrentWeek(db, now + 86_400_000)).toBe(false);
    expect(weeks()).toEqual([["2026-11-02", 0, "loading"]]);
    expect(db.select().from(block).all()).toHaveLength(1);
    const sessions = db.select().from(plannedSession).all();
    expect(sessions).toHaveLength(11);
    expect(sessions.every((s) => s.weekId === weekId("2026-11-02"))).toBe(true);
    const items = db.select().from(plannedItem).all();
    expect(items).toHaveLength(33);
    const liftIds = new Set(
      sessions
        .filter((session) => session.modality === "lift")
        .map((s) => s.id),
    );
    const liftItems = items.filter((item) =>
      liftIds.has(item.plannedSessionId),
    );
    const decisions = db.select().from(engineDecision).all();
    expect(decisions).toHaveLength(liftItems.length);
    expect(new Set(decisions.map((decision) => decision.id))).toEqual(
      new Set(liftItems.map((item) => item.id)),
    );
  });

  it.each([
    // Fall back: New York's Monday midnight is 05:00 UTC on 2026-11-02.
    [
      "America/New_York",
      Date.UTC(2026, 10, 2, 4, 59),
      Date.UTC(2026, 10, 2, 5),
    ],
    // Spring forward: 04:00 UTC on 2027-03-15.
    [
      "America/New_York",
      Date.UTC(2027, 2, 15, 3, 59),
      Date.UTC(2027, 2, 15, 4),
    ],
    // Auckland's Monday starts on Sunday, UTC.
    [
      "Pacific/Auckland",
      Date.UTC(2026, 10, 1, 10, 59),
      Date.UTC(2026, 10, 1, 11),
    ],
    ["Europe/London", Date.UTC(2026, 10, 1, 23, 59), Date.UTC(2026, 10, 2)],
  ])("rolls over at Sunday midnight in %s", (zone, before, after) => {
    ownerIn(zone);
    planCurrentWeek(db, before);
    expect(weeks()).toHaveLength(1);
    planCurrentWeek(db, after);
    const [first, second] = weeks();
    expect(second![1]).toBe(1);
    expect(second![0]).not.toBe(first![0]);
    planCurrentWeek(db, after + 60_000);
    expect(weeks()).toHaveLength(2);
  });

  it("uses the owner's zone once settings sync", () => {
    // 23:00 Sunday in New York is already Monday in UTC.
    const now = Date.UTC(2026, 10, 9, 4);
    ownerIn("America/New_York");
    planCurrentWeek(db, now);
    db.update(settings)
      .set({ timezone: "UTC" })
      .where(eq(settings.id, SETTINGS_ID))
      .run();
    planCurrentWeek(db, now);
    expect(weeks().map((w) => w[0])).toEqual(["2026-11-02", "2026-11-09"]);
  });
});

describe("rollover through sync", () => {
  it("plans on the first pull, and repeated pulls never duplicate it", async () => {
    const PASSWORD = "correct horse battery";
    let now = Date.UTC(2026, 10, 4, 15);
    const app = createApp(db, { now: () => now });
    await setPassword(db, PASSWORD);
    ownerIn("America/New_York");
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: PASSWORD }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const pull = async (since: number) =>
      (await (
        await app.request(`/api/sync/pull?since=${since}&limit=1000`, {
          headers: { cookie },
        })
      ).json()) as PullResponse;

    const first = await pull(0);
    const entities = first.changes.map((c) => c.entity);
    expect(entities.filter((e) => e === "week")).toHaveLength(1);
    expect(entities.filter((e) => e === "planned_session")).toHaveLength(11);
    expect((await pull(first.cursor)).changes).toEqual([]);

    now = Date.UTC(2026, 10, 9, 5, 1); // Mon 00:01 in New York
    const next = await pull(first.cursor);
    expect(next.changes.filter((c) => c.entity === "week")).toHaveLength(1);
    expect((await pull(next.cursor)).changes).toEqual([]);
    expect(weeks()).toHaveLength(2);
  });

  it("replans today's climb and lift sessions when an accepted readiness check-in arrives", () => {
    seedExercises(db, 0);
    seedTemplates(db, 0);
    ownerIn("America/New_York");
    const mondayNow = Date.UTC(2026, 10, 2, 15); // Mon 2026-11-02
    expect(planCurrentWeek(db, mondayNow)).toBe(true);

    const climbId = plannedSessionId("2026-11-02", "limit");
    const climbSession = db
      .select()
      .from(plannedSession)
      .where(eq(plannedSession.id, climbId))
      .get()!;
    expect(climbSession.workoutType).toBe("limit");
    const climbDate = climbSession.date;
    const climbNow = Date.parse(`${climbDate}T15:00:00Z`);

    db.insert(readinessCheckin)
      .values({
        id: readinessCheckinId(climbDate),
        userId: OWNER_USER_ID,
        createdAt: climbNow,
        updatedAt: climbNow,
        deletedAt: null,
        serverSeq: 99,
        date: climbDate,
        sleep: 2,
        energy: 2,
        soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
        motivation: null,
        painFlags: [{ region: "shoulder", severity: 5 }],
        restingHr: null,
        hrv: null,
        bodyweight: null,
        suggestionAction: "accepted",
      })
      .run();

    expect(
      db.transaction((tx) => replanUpcoming(tx, climbNow)),
    ).toBeGreaterThan(0);

    const updatedClimb = db
      .select()
      .from(plannedSession)
      .where(eq(plannedSession.id, climbId))
      .get()!;
    expect(updatedClimb.workoutType).toBe("volume");
    expect(updatedClimb.intent).toBe("recovery");
  });

  it("applies accepted readiness adjustments to a session's saved date even after schedule preferences change", () => {
    seedExercises(db, 0);
    seedTemplates(db, 0);
    ownerIn("America/New_York");
    const monday = Date.UTC(2026, 10, 2, 15);
    expect(planCurrentWeek(db, monday)).toBe(true);

    const climbId = plannedSessionId("2026-11-02", "limit");
    const movedDate = "2026-11-08";
    db.update(plannedSession)
      .set({ date: movedDate, updatedAt: monday + 1 })
      .where(eq(plannedSession.id, climbId))
      .run();

    const movedNow = Date.parse(`${movedDate}T15:00:00Z`);
    db.insert(readinessCheckin)
      .values({
        id: readinessCheckinId(movedDate),
        userId: OWNER_USER_ID,
        createdAt: movedNow,
        updatedAt: movedNow,
        deletedAt: null,
        serverSeq: 100,
        date: movedDate,
        sleep: 2,
        energy: 2,
        soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
        motivation: null,
        painFlags: [{ region: "shoulder", severity: 5 }],
        restingHr: null,
        hrv: null,
        bodyweight: null,
        suggestionAction: "accepted",
      })
      .run();

    expect(
      db.transaction((tx) => replanUpcoming(tx, movedNow)),
    ).toBeGreaterThan(0);

    const updatedClimb = db
      .select()
      .from(plannedSession)
      .where(eq(plannedSession.id, climbId))
      .get()!;
    expect(updatedClimb.date).toBe(movedDate);
    expect(updatedClimb.workoutType).toBe("volume");
    expect(updatedClimb.intent).toBe("recovery");
  });
});
