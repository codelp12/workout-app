import "fake-indexeddb/auto";
import { isLoadable, type WeightImplement } from "@workout-app/engine";
import {
  DEFAULT_EQUIPMENT,
  newId,
  type Equipment,
  type PlannedItem,
  type PlannedSession,
  type SetLog,
  type WeightUnit,
} from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { testExercise } from "../library/test-exercise";
import { swapExercise } from "../plan/item-overrides";
import type { LiftTargets, SessionView } from "../plan/sessions";
import { openLocalDb } from "../sync/local-db";
import {
  bandChoices,
  cardDone,
  deleteSet,
  describeSet,
  isBanded,
  isBodyweight,
  isWeighted,
  loadBasis,
  loadChoices,
  openRows,
  prefill,
  readLiftSession,
  settle,
  takesAddedLoad,
  warmupCards,
  warmupPlan,
  type LiftCard,
} from "./lift-log";

const targets = (fields: Partial<LiftTargets> = {}): LiftTargets => ({
  sets: 3,
  load: null,
  band: null,
  repMin: 8,
  repMax: 12,
  targetRir: 2,
  restSec: 90,
  ...fields,
});

const card = (
  equipment: string[],
  fields: Partial<LiftTargets> = {},
): LiftCard => ({
  itemId: "item",
  item: { id: "item", plannedSessionId: "session", exerciseId: null },
  exercise: testExercise({ equipment }),
  substitutes: [],
  skipped: false,
  targets: targets(fields),
  reasons: [],
  sets: [],
  warmups: [],
  lastTime: [],
});

const settingsFor = (equipment: Equipment, weightUnit: WeightUnit = "lb") => ({
  equipment,
  weightUnit,
  timezone: "UTC",
});

describe("load basis", () => {
  it("distinguishes per-dumbbell and total weights", () => {
    expect(loadBasis("dumbbell")).toBe("per dumbbell");
    expect(loadBasis("barbell")).toBe("total");
    expect(loadBasis("bar")).toBe("total");
    expect(loadBasis("stack")).toBeNull();
    expect(loadBasis(null)).toBeNull();
  });
});

describe("card completion", () => {
  it("does not count an untouched extra as an open set", () => {
    const settings = settingsFor(DEFAULT_EQUIPMENT);
    const c = card(["dumbbell"]);
    const set: SetLog = {
      id: "set",
      userId: 1,
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
      serverSeq: 1,
      sessionLogId: "log",
      exerciseId: "exercise",
      index: 0,
      loadValue: 50,
      loadUnit: "lb",
      band: null,
      reps: 8,
      rir: 2,
      isWarmup: false,
      completedAt: 1,
    };
    const extra = {
      ...prefill(c, settings),
      id: "extra",
      untouchedExtra: true as const,
    };
    expect(cardDone({ ...c, sets: [set] }, settings, [extra])).toBe(true);
    expect(
      cardDone({ ...c, sets: [set] }, settings, [
        { ...extra, untouchedExtra: undefined },
      ]),
    ).toBe(false);
  });
});

const inventories: Record<string, Equipment> = {
  default: DEFAULT_EQUIPMENT,
  "kg rack with plates": {
    ...DEFAULT_EQUIPMENT,
    dumbbells: { min: 2, max: 32, step: 2 },
    barbells: { min: 15, max: 25, step: 10 },
    bar: 20,
    plates: [1.25, 2.5, 5, 10],
    stackStep: 2.5,
  },
  "odd steps": {
    ...DEFAULT_EQUIPMENT,
    dumbbells: { min: 7.5, max: 52.5, step: 2.5 },
    barbells: { min: 33, max: 47, step: 14 },
    bar: 45,
    plates: [2.5, 2.5, 10, 25],
    stackStep: 7,
  },
};

const implements_: Record<string, WeightImplement> = {
  dumbbell: "dumbbell",
  barbell: "barbell",
  cable: "stack",
};

const loadable = (
  equipment: Equipment,
  implement: WeightImplement,
  load: number,
) =>
  implement === "barbell"
    ? isLoadable(equipment, "barbell", load) ||
      isLoadable(equipment, "bar", load)
    : isLoadable(equipment, implement, load);

describe("load picker choices", () => {
  for (const [name, equipment] of Object.entries(inventories)) {
    for (const [kind, implement] of Object.entries(implements_)) {
      it(`never offers or prefills an unloadable ${kind} weight (${name})`, () => {
        const settings = settingsFor(equipment);
        for (let target = 0; target <= 300; target += 0.75) {
          for (const unit of ["lb", "kg"] as const) {
            const c = card([kind], { load: { value: target, unit } });
            const { load } = prefill(c, settings);
            const choices = loadChoices(c, settings, load)!;
            const draft = settle(c, settings, {
              load: target,
              band: null,
              reps: 8,
              rir: null,
            });
            if (choices.length === 0) {
              // e.g. no stack step configured: nothing to offer.
              expect([load, draft.load]).toEqual([null, null]);
              continue;
            }
            expect(loadable(equipment, implement, load!)).toBe(true);
            expect(choices).toContain(load);
            for (const choice of choices) {
              expect(loadable(equipment, implement, choice)).toBe(true);
            }
            expect(loadable(equipment, implement, draft.load!)).toBe(true);
          }
        }
      });
    }
  }

  it("lists the rack, barbells plus the bar's loads, and stack steps", () => {
    const settings = settingsFor(inventories["kg rack with plates"]!, "kg");
    expect(loadChoices(card(["dumbbell"]), settings, 10)).toEqual([
      2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32,
    ]);
    const barbell = loadChoices(card(["barbell"]), settings, 20)!;
    expect(barbell.slice(0, 4)).toEqual([15, 20, 22.5, 25]);
    expect(barbell.at(-1)).toBe(20 + 2 * (1.25 + 2.5 + 5 + 10));
    const stack = loadChoices(card(["cable"]), settings, 10)!;
    expect(stack.slice(0, 3)).toEqual([2.5, 5, 7.5]);
    expect(stack).toHaveLength(50);
    expect(loadChoices(card(["cable"]), settings, 200)!.at(-1)).toBe(225);
  });

  it("windows barbell choices around the current or target load and clamps both ends", () => {
    const settings = settingsFor(DEFAULT_EQUIPMENT);
    const c = card(["barbell"], { load: { value: 200, unit: "lb" } });
    const centered = loadChoices(c, settings, 200)!;
    expect(centered).toHaveLength(61);
    expect(centered[0]).toBe(125);
    expect(centered[30]).toBe(200);
    expect(centered.at(-1)).toBe(275);
    expect(loadChoices(c, settings, null)).toEqual(centered);

    const lower = loadChoices(
      card(["barbell"], { load: { value: 20, unit: "lb" } }),
      settings,
      20,
    )!;
    expect(lower[0]).toBe(20);
    expect(lower.at(-1)).toBe(170);

    const upper = loadChoices(
      card(["barbell"], { load: { value: 1200, unit: "lb" } }),
      settings,
      1200,
    )!;
    expect(upper[0]).toBe(1050);
    expect(upper.at(-1)).toBe(1200);
  });

  it("snaps to the nearest load, the lighter on a tie", () => {
    const settings = settingsFor(DEFAULT_EQUIPMENT);
    const at = (value: number) =>
      prefill(card(["dumbbell"], { load: { value, unit: "lb" } }), settings)
        .load;
    expect(at(52)).toBe(50);
    expect(at(52.5)).toBe(50);
    expect(at(53)).toBe(55);
    expect(at(0)).toBe(5);
    expect(at(500)).toBe(120);
  });

  it("offers nothing when the inventory lacks the implement", () => {
    const settings = settingsFor({
      ...DEFAULT_EQUIPMENT,
      dumbbells: null,
      barbells: null,
    });
    for (const kind of ["dumbbell", "barbell", "cable"]) {
      const c = card([kind], { load: { value: 50, unit: "lb" } });
      expect(loadChoices(c, settings, 50)).toEqual([]);
      expect(prefill(c, settings).load).toBeNull();
    }
  });

  it("leaves weights the inventory doesn't model to the plain stepper", () => {
    const settings = settingsFor(DEFAULT_EQUIPMENT);
    const c = card(["kettlebell"], { load: { value: 53, unit: "lb" } });
    expect(loadChoices(c, settings, 53)).toBeNull();
    expect(prefill(c, settings).load).toBe(53);
  });

  it("offers only the inventory's bands", () => {
    const settings = settingsFor(DEFAULT_EQUIPMENT);
    const band = card(["band"]);
    expect(bandChoices(band, settings)).toEqual(DEFAULT_EQUIPMENT.bands);
    expect(prefill(band, settings)).toMatchObject({
      load: null,
      band: "Light",
    });
    expect(prefill(card(["band"], { band: "Heavy" }), settings).band).toBe(
      "Heavy",
    );
    expect(prefill(card(["band"], { band: "Purple" }), settings).band).toBe(
      "Light",
    );
    expect(bandChoices(card(["dumbbell"]), settings)).toBeNull();
  });
});

describe("set rows and added weight", () => {
  const settings = settingsFor(DEFAULT_EQUIPMENT);

  it("opens one row until a set is logged, then only the rows added", () => {
    const c = card(["dumbbell"], { load: { value: 50, unit: "lb" } });
    expect(openRows(c, settings, undefined)).toEqual([
      { ...prefill(c, settings), id: "draft-0" },
    ]);
    const logged = { ...c, sets: [{} as LiftCard["sets"][number]] };
    expect(openRows(logged, settings, undefined)).toEqual([]);
    expect(openRows(logged, settings, [])).toEqual([]);
  });

  it("takes added weight on bodyweight and unweighed gear, not bands", () => {
    expect(takesAddedLoad(card(["bodyweight"]))).toBe(true);
    expect(isBodyweight(card(["bodyweight"]).exercise)).toBe(true);
    expect(takesAddedLoad(card(["kettlebell"]))).toBe(true);
    expect(isBodyweight(card(["kettlebell"]).exercise)).toBe(false);
    expect(takesAddedLoad(card(["band"]))).toBe(false);
    expect(takesAddedLoad(card(["dumbbell"]))).toBe(false);
  });

  it("describes weight added to bodyweight", () => {
    const set = { loadValue: 20, loadUnit: "lb" as const, band: null, rir: 1 };
    expect(describeSet({ ...set, reps: 8 }, true)).toBe(
      "Bodyweight + 20 lb × 8",
    );
    expect(describeSet({ ...set, reps: 8 })).toBe("20 lb × 8");
    expect(
      describeSet({ ...set, loadValue: null, loadUnit: null, reps: 8 }, true),
    ).toBe("Bodyweight × 8");
    expect(describeSet({ ...set, reps: 8, rir: 0 })).toBe(
      "20 lb × 8 · to failure",
    );
  });
});

describe("warm-ups", () => {
  const settings = settingsFor(DEFAULT_EQUIPMENT);
  const loads = (c: LiftCard, working: number | null) =>
    warmupPlan(c, settings, working).map((v) => [v.load, v.reps]);

  it("ramps through about 40/60/80% of the working load, on the rack", () => {
    expect(loads(card(["dumbbell"]), 50)).toEqual([
      [20, 8],
      [30, 5],
      [40, 3],
    ]);
  });

  it("drops steps that round to the same weight or to the working load", () => {
    expect(loads(card(["dumbbell"]), 10)).toEqual([[5, 8]]);
  });

  it("rounds weights the inventory doesn't model to the stepper's step", () => {
    const kettlebell = card(["kettlebell"], {
      load: { value: 35, unit: "lb" },
    });
    expect(loads(kettlebell, 35)).toEqual([
      [15, 8],
      [20, 5],
      [30, 3],
    ]);
  });

  it("has none for unweighted cards or without a working load", () => {
    expect(loads(card(["bodyweight"]), null)).toEqual([]);
    expect(loads(card(["dumbbell"]), 0)).toEqual([]);
  });

  it("goes on the first card of each movement pattern that ramps", () => {
    const withPattern = (
      itemId: string,
      movementPattern: string | null,
      fields: Partial<LiftCard> = {},
      ramp?: boolean,
    ): LiftCard => ({
      ...card(["dumbbell"], ramp === undefined ? {} : { ramp }),
      itemId,
      exercise: testExercise({ equipment: ["dumbbell"], movementPattern }),
      ...fields,
    });
    const cards = [
      withPattern("skipped squat", "squat", { skipped: true }),
      withPattern("squat", "squat"),
      withPattern("lunge", "squat"),
      withPattern("no ramp", "hinge", {}, false),
      withPattern("hinge", "hinge"),
      withPattern("unpatterned", null),
      withPattern("no exercise", null, { exercise: null }),
    ];
    expect([...warmupCards(cards)]).toEqual(["squat", "hinge", "unpatterned"]);
  });
});

describe("targets after a swap", () => {
  const db = openLocalDb(`lift-log-swap-${newId()}`);
  const session: PlannedSession = {
    id: newId(),
    userId: 1,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    serverSeq: 1,
    weekId: null,
    date: "2026-12-20",
    slot: "pm",
    modality: "lift",
    workoutType: "legs_a",
    templateId: null,
    intent: "key",
    status: "planned",
    generatedBy: "engine@stub-1",
  };

  async function swappedCard(
    fromEquipment: string[],
    toEquipment: string[],
    itemTargets: Record<string, unknown>,
  ): Promise<LiftCard> {
    const planned = testExercise({ name: "Planned", equipment: fromEquipment });
    const replacement = testExercise({
      name: "Replacement",
      equipment: toEquipment,
    });
    const item: PlannedItem = {
      id: newId(),
      userId: 1,
      createdAt: 0,
      updatedAt: 0,
      deletedAt: null,
      serverSeq: 1,
      plannedSessionId: session.id,
      position: 0,
      kind: "exercise",
      exerciseId: planned.id,
      targets: itemTargets,
      reasons: [],
    };
    await Promise.all(db.tables.map((t) => t.clear()));
    await db.rows("exercise").bulkPut([planned, replacement]);
    await db.rows("planned_item").put(item);
    await swapExercise(db, item, session, replacement.id);
    const view: SessionView = {
      session,
      planned: { date: session.date, slot: session.slot },
      inProgress: false,
      title: "Legs A",
      items: [item],
      exerciseNames: new Map(),
      combineCandidates: [],
    };
    const { cards } = await readLiftSession(db, view);
    return cards[0]!;
  }

  it("drops the band and shows a weight picker for a band to dumbbell swap", async () => {
    const c = await swappedCard(
      ["band"],
      ["dumbbell"],
      targets({ band: "Red" }),
    );
    expect(c.targets.band).toBeNull();
    expect(c.targets.load).toBeNull();
    expect(isWeighted(c)).toBe(true);
    expect(isBanded(c)).toBe(false);
  });

  it("drops the band for a band to barbell swap", async () => {
    const c = await swappedCard(
      ["band"],
      ["barbell"],
      targets({ band: "Red" }),
    );
    expect(c.targets.band).toBeNull();
    expect(isWeighted(c)).toBe(true);
    expect(isBanded(c)).toBe(false);
  });

  it("drops the load and shows bands for a weighted to band swap", async () => {
    const c = await swappedCard(["dumbbell"], ["band"], {
      ...targets({ load: { value: 50, unit: "lb" } }),
    });
    expect(c.targets.load).toBeNull();
    expect(isWeighted(c)).toBe(false);
    expect(isBanded(c)).toBe(true);
  });

  it("keeps the load for a dumbbell to dumbbell swap", async () => {
    const c = await swappedCard(["dumbbell"], ["dumbbell"], {
      ...targets({ load: { value: 50, unit: "lb" } }),
    });
    expect(c.targets.load).toEqual({ value: 50, unit: "lb" });
    expect(isWeighted(c)).toBe(true);
  });

  it("drops the load for a dumbbell to barbell swap", async () => {
    const c = await swappedCard(["dumbbell"], ["barbell"], {
      ...targets({ load: { value: 50, unit: "lb" } }),
    });
    expect(c.targets.load).toBeNull();
    expect(isWeighted(c)).toBe(true);
    expect(isBanded(c)).toBe(false);
  });
});

describe("deleteSet", () => {
  const db = openLocalDb(`lift-log-delete-${newId()}`);

  const loggedSet = (index: number, fields: Partial<SetLog> = {}): SetLog => ({
    id: newId(),
    userId: 1,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    serverSeq: 1,
    sessionLogId: "log",
    exerciseId: "exercise",
    index,
    loadValue: 50,
    loadUnit: "lb",
    band: null,
    reps: 8,
    rir: 2,
    isWarmup: false,
    completedAt: 1,
    ...fields,
  });

  const live = async () =>
    (await db.rows("set_log").toArray())
      .filter((s) => s.deletedAt === null)
      .sort((a, b) => a.index - b.index);

  it("deletes a middle set, renumbers the rest and queues delete and upsert", async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    const sets = [loggedSet(0), loggedSet(1), loggedSet(2)];
    await db.rows("set_log").bulkPut(sets);
    await deleteSet(db, { ...card(["dumbbell"]), sets }, sets[1]!, 100);

    const remaining = await live();
    expect(remaining.map((s) => s.id)).toEqual([sets[0]!.id, sets[2]!.id]);
    expect(remaining.map((s) => s.index)).toEqual([0, 1]);
    expect((await db.rows("set_log").get(sets[1]!.id))?.deletedAt).toBe(100);
    const ops = await db.outbox.toArray();
    expect(ops.map((o) => [o.action, o.rowId])).toEqual([
      ["delete", sets[1]!.id],
      ["upsert", sets[2]!.id],
    ]);
    expect(ops[1]!.data).toMatchObject({ index: 1 });
  });

  it("renumbers warm-ups separately from working sets", async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    const warmups = [
      loggedSet(0, { isWarmup: true }),
      loggedSet(1, { isWarmup: true }),
    ];
    const sets = [loggedSet(0)];
    await db.rows("set_log").bulkPut([...warmups, ...sets]);
    await deleteSet(
      db,
      { ...card(["dumbbell"]), sets, warmups },
      warmups[0]!,
      100,
    );

    const remaining = await live();
    expect(remaining.map((s) => s.id).sort()).toEqual(
      [warmups[1]!.id, sets[0]!.id].sort(),
    );
    expect(remaining.find((s) => s.isWarmup)?.index).toBe(0);
    expect(remaining.find((s) => !s.isWarmup)?.index).toBe(0);
    const ops = await db.outbox.toArray();
    expect(ops.map((o) => [o.action, o.rowId])).toEqual([
      ["delete", warmups[0]!.id],
      ["upsert", warmups[1]!.id],
    ]);
  });
});
