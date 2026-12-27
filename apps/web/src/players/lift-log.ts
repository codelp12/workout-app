import {
  availableLoads,
  formatAmount,
  equipmentRank,
  roundToLoadable,
  toWeightUnit,
  type WeightImplement,
  ENGINE_CONFIG,
} from "@workout-app/engine";
import {
  localDateAt,
  newId,
  sessionLogId,
  type Exercise,
  type PlannedItem,
  type SessionLog,
  type Settings,
  type SetLog,
  type WeightUnit,
  isTemplateModality,
} from "@workout-app/shared";
import { itemOverrides, type AddedItem } from "../plan/item-overrides";
import type { LiftTargets, SessionView } from "../plan/sessions";
import type { LocalDb } from "../sync/local-db";
import { deleteRow, saveRow } from "../sync/writes";
import { absorbedTicks, mergeChecked } from "./checklist";

/** The logger's top RIR chip, which means "or more" (§5.1). */
export const MAX_RIR = ENGINE_CONFIG.lift.maxRir;

export const rirLabel = (rir: number): string =>
  rir >= MAX_RIR ? `${MAX_RIR}+` : String(rir);

/** What the owner has dialled in for the next set. */
export type SetValues = {
  /** Null for band sets and bodyweight sets with nothing added. */
  load: number | null;
  /** The band from the inventory, for band sets. */
  band: string | null;
  reps: number;
  rir: number | null;
};

export type SetDraft = SetValues & { id: string; untouchedExtra?: true };

/** One exercise of the session, as the player shows it. */
export type LiftCard = {
  itemId: string;
  item: Pick<PlannedItem, "id" | "plannedSessionId" | "exerciseId">;
  duplicateItems?: LiftCard["item"][];
  /** The exercise being done: the planned one, or what it was swapped for. */
  exercise: Exercise | null;
  /** Same-group exercises to swap to, preferred first (SPEC §5.1). */
  substitutes: Exercise[];
  skipped: boolean;
  targets: LiftTargets;
  reasons: string[];
  /** This session's working sets of the exercise, in order. */
  sets: SetLog[];
  /** This session's warm-up sets of the exercise, in order. */
  warmups: SetLog[];
  /** The working sets of the latest earlier session with this exercise. */
  lastTime: SetLog[];
};

export type LiftSession = {
  log: SessionLog | null;
  /** Ticked checklist items, including ones made on the absorbed lift's own log. */
  checked: string[];
  /** Planned exercises, then the ones the owner added. */
  cards: LiftCard[];
  /** Every lift and mobility exercise, to swap to or add, by name. */
  library: Exercise[];
};

type PlayerSettings = Pick<Settings, "weightUnit" | "timezone" | "equipment">;

const live = <T extends { deletedAt: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

/** The session's exercises with what's been logged so far and last time. */
export async function readLiftSession(
  db: LocalDb,
  view: SessionView,
): Promise<LiftSession> {
  const overrides = itemOverrides(await db.rows("plan_override").toArray());
  const items: AddedItem[] = [
    ...view.items.filter((i) => i.kind === "exercise"),
    ...overrides.added.filter(
      (i) =>
        i.plannedSessionId === view.session.id ||
        view.combinedWith?.includes(i.plannedSessionId),
    ),
  ];
  const exerciseOf = (item: AddedItem) =>
    overrides.swaps.get(item.id) ?? item.exerciseId;
  const ids = new Set(
    items.flatMap((i) => {
      const id = exerciseOf(i);
      return id ? [id] : [];
    }),
  );
  const logId = sessionLogId(view.session.id);
  const log = (await db.rows("session_log").get(logId)) ?? null;
  const sets = live(await db.rows("set_log").toArray()).filter((s) =>
    ids.has(s.exerciseId),
  );
  const logs = new Map(
    live(await db.rows("session_log").toArray()).map((l) => [l.id, l]),
  );
  const exercises = live(await db.rows("exercise").toArray()).filter((e) =>
    isTemplateModality(e.modality),
  );
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const plannedById = new Map(view.items.map((item) => [item.id, item]));
  const addedIds = new Set(overrides.added.map((item) => item.id));
  const substitutes = (planned: Exercise | null, current: Exercise | null) => {
    const group = (planned ?? current)?.substitutionGroup ?? null;
    const options = exercises.filter(
      (e) =>
        e.id === planned?.id ||
        e.id === current?.id ||
        (group !== null && e.substitutionGroup === group),
    );
    return options.sort(
      (a, b) =>
        equipmentRank(a) - equipmentRank(b) || a.name.localeCompare(b.name),
    );
  };

  const lastTime = (exerciseId: string) => {
    const earlier = sets.filter(
      (s) =>
        s.sessionLogId !== logId && logs.has(s.sessionLogId) && !s.isWarmup,
    );
    const latest = earlier
      .filter((s) => s.exerciseId === exerciseId)
      .map((s) => logs.get(s.sessionLogId)!)
      .sort(
        (a, b) =>
          b.localDate.localeCompare(a.localDate) || b.startedAt - a.startedAt,
      )[0];
    return latest
      ? earlier
          .filter(
            (s) => s.sessionLogId === latest.id && s.exerciseId === exerciseId,
          )
          .sort((a, b) => a.index - b.index)
      : [];
  };

  const cards = items.map((item): LiftCard => {
    const plannedItem = plannedById.get(item.id);
    const planned = (item.exerciseId && byId.get(item.exerciseId)) || null;
    const exerciseId = exerciseOf(item);
    const exercise = (exerciseId && byId.get(exerciseId)) || null;
    const mine = sets
      .filter((s) => s.sessionLogId === logId && s.exerciseId === exerciseId)
      .sort((a, b) => a.index - b.index);
    const reasons = overrides.swaps.has(item.id)
      ? [
          `You swapped in ${exercise?.name ?? "another exercise"} for ${planned?.name ?? "the planned exercise"}.`,
          ...(addedIds.has(item.id)
            ? ["You added this exercise, so the planner didn't set its target."]
            : plannedItem &&
                JSON.stringify(item.targets) ===
                  JSON.stringify(plannedItem.targets) &&
                isTimedHold(exercise) === isTimedHold(planned)
              ? plannedItem.reasons
              : []),
        ]
      : addedIds.has(item.id)
        ? ["You added this exercise, so the planner didn't set its target."]
        : (plannedItem?.reasons ?? []);
    return {
      itemId: item.id,
      item: {
        id: item.id,
        plannedSessionId: item.plannedSessionId,
        exerciseId: item.exerciseId,
      },
      exercise,
      substitutes: substitutes(planned, exercise),
      skipped:
        overrides.skips.has(item.id) ||
        Boolean((item.targets as { dropped?: boolean }).dropped),
      targets:
        exercise?.id !== planned?.id
          ? swappedTargets(item.targets as LiftTargets, planned, exercise)
          : (item.targets as LiftTargets),
      reasons,
      sets: mine.filter((s) => !s.isWarmup),
      warmups: mine.filter((s) => s.isWarmup),
      lastTime: exerciseId ? lastTime(exerciseId) : [],
    };
  });
  const ownLog = log && log.deletedAt === null ? log : null;
  return {
    log: ownLog,
    checked: mergeChecked(ownLog?.checked ?? [], await absorbedTicks(db, view)),
    cards: view.combinedWith?.length ? mergeDuplicateCards(cards) : cards,
    library: exercises.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function mergeDuplicateCards(cards: LiftCard[]): LiftCard[] {
  const keyOf = (card: LiftCard) =>
    card.item.exerciseId && card.exercise
      ? `${card.item.exerciseId}:${card.exercise.id}`
      : null;
  const byExercise = new Map<string, LiftCard[]>();
  for (const card of cards) {
    const key = keyOf(card);
    if (!key) continue;
    const group = byExercise.get(key);
    if (group) group.push(card);
    else byExercise.set(key, [card]);
  }
  return cards.flatMap((card) => {
    const key = keyOf(card);
    const group = key && byExercise.get(key);
    if (!group || group.length === 1) return [card];
    if (group[0] !== card) return [];
    const active = group.filter((c) => !c.skipped);
    const contributing = active.length > 0 ? active : group;
    const first = active[0] ?? card;
    return [
      {
        ...first,
        duplicateItems: group.filter((c) => c !== first).map((c) => c.item),
        reasons: [...new Set(contributing.flatMap((c) => c.reasons))],
        targets: {
          ...first.targets,
          sets: contributing.reduce((sum, c) => sum + c.targets.sets, 0),
        },
      },
    ];
  });
}

/**
 * "60 lb × 8 · RIR 2", "Red band × 12", "Bodyweight × 10" or, for a
 * bodyweight exercise with weight added, "Bodyweight + 20 lb × 8".
 */
export function describeSet(
  set: Pick<SetLog, "loadValue" | "loadUnit" | "band" | "reps" | "rir">,
  bodyweight = false,
  timed = false,
): string {
  const load =
    set.loadValue !== null && set.loadUnit
      ? formatAmount(set.loadValue, set.loadUnit)
      : null;
  const what =
    load === null
      ? (set.band ?? "Bodyweight")
      : bodyweight
        ? `Bodyweight + ${load}`
        : load;
  return `${what} × ${set.reps}${timed ? " s" : ""}${set.rir === null ? "" : ` · RIR ${rirLabel(set.rir)}`}`;
}

/** What a target's load rides on: the weighted implement, a kettlebell, or nothing loadable. */
const loadKind = (
  exercise: Exercise | null,
): WeightImplement | "kettlebell" | null =>
  implementOf(exercise) ??
  ((exercise?.equipment ?? []).includes("kettlebell") ? "kettlebell" : null);

/**
 * The item's targets fitted to the exercise on the card after a swap: a load
 * only carries over to the same kind of resistance (a dumbbell target means
 * nothing to a barbell), and a band only to a band exercise with no other
 * load.
 */
function swappedTargets(
  targets: LiftTargets,
  planned: Exercise | null,
  exercise: Exercise | null,
): LiftTargets {
  const kind = loadKind(exercise);
  const load =
    loadKind(planned) !== null && kind === loadKind(planned)
      ? targets.load
      : null;
  const band =
    (exercise?.equipment ?? []).includes("band") && kind === null
      ? targets.band
      : null;
  return { ...targets, load, band };
}

const TIMED_HOLDS = new Set(["Plank", "Side_Bridge", "Kneeling_Hip_Flexor"]);

export const isTimedHold = (exercise: Exercise | null) =>
  exercise?.sourceId != null && TIMED_HOLDS.has(exercise.sourceId);

/** The implement an exercise is loaded on, if it's loaded by weight. */
export function implementOf(exercise: Exercise | null): WeightImplement | null {
  const equipment = exercise?.equipment ?? [];
  if (equipment.includes("dumbbell")) return "dumbbell";
  if (equipment.includes("barbell")) return "barbell";
  if (equipment.includes("cable") || equipment.includes("machine"))
    return "stack";
  return null;
}

export function loadBasis(
  implement: WeightImplement | null,
): "per dumbbell" | "total" | null {
  if (implement === "dumbbell") return "per dumbbell";
  if (implement === "barbell" || implement === "bar") return "total";
  return null;
}

/** Whether the exercise moves the body itself, so any weight logged is added to it. */
export function isBodyweight(exercise: Exercise | null): boolean {
  return (
    implementOf(exercise) === null &&
    (exercise?.equipment ?? []).includes("bodyweight")
  );
}

/** Whether the card takes a weight: a prefilled load or a weighted implement. */
export const isWeighted = (card: LiftCard) =>
  card.targets.load !== null ||
  (card.targets.band === null && implementOf(card.exercise) !== null);

/** Whether the card's sets use a band. */
export const isBanded = (card: LiftCard) =>
  card.targets.band !== null ||
  (!isWeighted(card) && (card.exercise?.equipment ?? []).includes("band"));

/**
 * Whether the card takes an optional weight on top of the exercise:
 * bodyweight moves and gear the inventory doesn't weigh (kettlebells and
 * the like). Nothing added logs as no load.
 */
export const takesAddedLoad = (card: LiftCard) =>
  !isWeighted(card) && !isBanded(card);

/**
 * The weight unit of the card's sets: the inventory's for implements it
 * covers, else the target's.
 */
export const unitOf = (card: LiftCard, settings: PlayerSettings): WeightUnit =>
  implementOf(card.exercise) === null
    ? (card.targets.load?.unit ?? settings.weightUnit)
    : settings.weightUnit;

/** Stepper step for weights the inventory doesn't cover (kettlebells and the like). */
export const weightStep = (settings: PlayerSettings): number =>
  settings.weightUnit === "kg" ? 2.5 : 5;

// A stack has no top, so the picker lists this many steps, or 10 past the
// current load if that's further.
const STACK_CHOICES = 50;

/**
 * Snaps `load` to the nearest weight the inventory can make for the card
 * (the lighter on a tie). Null when the inventory has none; unchanged when
 * the card's implement isn't in the inventory model.
 */
export function snapLoad(
  card: LiftCard,
  settings: PlayerSettings,
  load: number,
): number | null {
  const implement = implementOf(card.exercise);
  if (implement === null) return load;
  if (implement !== "barbell" && implement !== "bar") {
    return roundToLoadable(settings.equipment, implement, load);
  }
  return nearest(barbellLoads(settings), load);
}

const BARBELL_WINDOW = 61;

/**
 * Every weight the picker offers for the card: the dumbbell rack, a window
 * around the barbell's current or target load, or stack steps. Null when the
 * card's implement isn't in the inventory model (the plain stepper is used
 * instead); empty when the inventory has none of it.
 */
export function loadChoices(
  card: LiftCard,
  settings: PlayerSettings,
  current: number | null,
): number[] | null {
  const { equipment } = settings;
  switch (implementOf(card.exercise)) {
    case null:
      return null;
    case "dumbbell":
      return availableLoads(equipment, "dumbbell");
    case "barbell": {
      const loads = barbellLoads(settings);
      const target =
        card.targets.load === null
          ? null
          : toWeightUnit(card.targets.load, settings.weightUnit);
      return windowLoads(loads, current ?? target ?? loads[0] ?? 0);
    }
    case "bar":
      return barbellLoads(settings);
    case "stack": {
      const step = equipment.stackStep;
      if (step === null) return [];
      const count = Math.max(
        STACK_CHOICES,
        Math.ceil((current ?? 0) / step) + 10,
      );
      return Array.from({ length: count }, (_, i) =>
        roundToLoadable(equipment, "stack", (i + 1) * step)!,
      );
    }
  }
}

function windowLoads(loads: readonly number[], focus: number): number[] {
  if (loads.length <= BARBELL_WINDOW) return [...loads];
  let center = 0;
  for (let i = 1; i < loads.length; i++) {
    if (Math.abs(loads[i]! - focus) < Math.abs(loads[center]! - focus)) {
      center = i;
    }
  }
  const start = Math.max(
    0,
    Math.min(loads.length - BARBELL_WINDOW, center - 30),
  );
  return loads.slice(start, start + BARBELL_WINDOW);
}

/** The bands the picker offers, lightest first; null for non-band cards. */
export const bandChoices = (
  card: LiftCard,
  settings: PlayerSettings,
): string[] | null => (isBanded(card) ? settings.equipment.bands : null);

function barbellLoads({ equipment }: PlayerSettings): number[] {
  const loads = [
    ...availableLoads(equipment, "barbell"),
    ...availableLoads(equipment, "bar"),
  ];
  return [...new Set(loads)].sort((a, b) => a - b);
}

function nearest(loads: readonly number[], target: number): number | null {
  let best: number | null = null;
  for (const load of loads) {
    if (best === null || Math.abs(load - target) < Math.abs(best - target)) {
      best = load;
    }
  }
  return best;
}

/**
 * Brings saved or prefilled values in line with the inventory, which may
 * have changed since: the load snaps to the nearest one on offer and a band
 * that's gone falls back to the lightest.
 */
export function settle(
  card: LiftCard,
  settings: PlayerSettings,
  values: SetValues,
): SetValues {
  const load =
    values.load === null ? null : snapLoad(card, settings, values.load);
  const bands = bandChoices(card, settings);
  const band =
    bands === null
      ? null
      : bands.length === 0
        ? (values.band ?? null)
        : values.band !== null && bands.includes(values.band)
          ? values.band
          : (bands[0] ?? null);
  return { ...values, load, band };
}

function defaultSetLoad(
  card: LiftCard,
  settings: PlayerSettings,
): number | null {
  const unit = unitOf(card, settings);
  const last = card.sets.at(-1);
  if (last?.loadValue != null)
    return toWeightUnit(
      { value: last.loadValue, unit: last.loadUnit ?? unit },
      unit,
    );
  if (!isWeighted(card)) return null;
  return card.targets.load ? toWeightUnit(card.targets.load, unit) : 0;
}

/**
 * The next set prefilled: the last set logged this session if there is one,
 * RIR included, else the target (top of the rep range), snapped to the
 * inventory. The first set's RIR is left for the owner to pick.
 */
export function prefill(card: LiftCard, settings: PlayerSettings): SetValues {
  const last = card.sets.at(-1);
  return settle(card, settings, {
    load: defaultSetLoad(card, settings),
    band: last ? last.band : card.targets.band,
    reps: last ? last.reps : card.targets.repMax,
    rir: last?.rir == null ? null : Math.min(last.rir, MAX_RIR),
  });
}

// Warm-up ramp (SPEC §5.1): share of the first working load, and reps.
const RAMP = [
  { share: 0.4, reps: 8 },
  { share: 0.6, reps: 5 },
  { share: 0.8, reps: 3 },
];

/**
 * The warm-up sets for a card: about 40/60/80% of the first working load,
 * rounded to weights the inventory has. Steps that round to nothing, to the
 * working load or to the step before are dropped. Empty for unweighted cards.
 */
export function warmupPlan(
  card: LiftCard,
  settings: PlayerSettings,
  workingLoad: number | null,
): SetValues[] {
  if (!isWeighted(card) || workingLoad === null || workingLoad <= 0) return [];
  const inModel = implementOf(card.exercise) !== null;
  const step = weightStep(settings);
  const plan: SetValues[] = [];
  for (const { share, reps } of RAMP) {
    const raw = workingLoad * share;
    const load = inModel
      ? snapLoad(card, settings, raw)
      : Math.round(raw / step) * step;
    if (load === null || load <= 0 || load >= workingLoad) continue;
    if (plan.some((p) => p.load === load)) continue;
    plan.push({ load, band: null, reps, rir: null });
  }
  return plan;
}

/**
 * The cards that get warm-ups: those marked `ramp`, minus later ones whose
 * movement pattern an earlier card already warmed up (SPEC §5.1). Skipped
 * cards don't count.
 */
export function warmupCards(cards: readonly LiftCard[]): Set<string> {
  const warmed = new Set<string>();
  const result = new Set<string>();
  for (const card of cards) {
    if (card.skipped || !card.exercise || card.targets.ramp === false) continue;
    const pattern = card.exercise.movementPattern;
    if (pattern !== null && warmed.has(pattern)) continue;
    if (pattern !== null) warmed.add(pattern);
    result.add(card.itemId);
  }
  return result;
}

/** Starts an offline workout without changing any existing log. */
export async function startLift(
  db: LocalDb,
  view: SessionView,
  settings: Pick<Settings, "timezone">,
  now = Date.now(),
): Promise<string> {
  const id = sessionLogId(view.session.id);
  const logs = db.rows("session_log");
  await db.transaction("rw", logs, db.outbox, async () => {
    const existing = await logs.get(id);
    if (existing?.deletedAt === null) return;
    await saveRow(
      db,
      "session_log",
      {
        id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        plannedSessionId: view.session.id,
        modality: "lift",
        startedAt: now,
        endedAt: null,
        localDate: localDateAt(settings.timezone, now),
        timezone: settings.timezone,
        rpe: null,
        notes: null,
        checked: [],
      },
      now,
    );
  });
  return id;
}

/**
 * Saves a set, starting the session's log if needed. Each set goes through
 * the outbox on its own, so a killed app loses nothing (SPEC §3.1).
 * Warm-ups are numbered apart from working sets and kept out of their stats.
 */
export async function logSet(
  db: LocalDb,
  view: SessionView,
  card: LiftCard,
  values: SetValues,
  settings: PlayerSettings,
  now = Date.now(),
  warmup = false,
): Promise<void> {
  const exerciseId = card.exercise?.id;
  if (!exerciseId) throw new Error("A set needs an exercise");
  const id = await startLift(db, view, settings, now);
  await saveRow(
    db,
    "set_log",
    {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      sessionLogId: id,
      exerciseId,
      index: warmup ? card.warmups.length : card.sets.length,
      loadValue: values.load,
      loadUnit: values.load === null ? null : unitOf(card, settings),
      band: values.band,
      reps: values.reps,
      rir: values.rir,
      isWarmup: warmup,
      completedAt: now,
    },
    now,
  );
}

/**
 * Deletes a logged set — working or warm-up — and renumbers the rest of its
 * kind on the card so indexes stay 0..n-1 for the next set logged. The delete
 * and the reindexing go through the outbox in one transaction.
 */
export async function deleteSet(
  db: LocalDb,
  card: LiftCard,
  set: SetLog,
  now = Date.now(),
): Promise<void> {
  const siblings = (set.isWarmup ? card.warmups : card.sets).filter(
    (s) => s.id !== set.id,
  );
  await db.transaction("rw", db.rows("set_log"), db.outbox, async () => {
    await deleteRow(db, "set_log", set.id, now);
    for (const [index, sibling] of siblings.entries()) {
      if (sibling.index === index) continue;
      await saveRow(
        db,
        "set_log",
        {
          id: sibling.id,
          createdAt: sibling.createdAt,
          updatedAt: now,
          deletedAt: sibling.deletedAt,
          sessionLogId: sibling.sessionLogId,
          exerciseId: sibling.exerciseId,
          index,
          loadValue: sibling.loadValue,
          loadUnit: sibling.loadUnit,
          band: sibling.band,
          reps: sibling.reps,
          rir: sibling.rir,
          isWarmup: sibling.isWarmup,
          completedAt: sibling.completedAt,
        },
        now,
      );
    }
  });
}

/** What the owner says about the session when finishing it. */
export type Finish = { rpe: number; notes: string | null };

/**
 * Finishes the session's log with its RPE and notes; the planned session then
 * reads as done. The player's saved position and this device's active-workout
 * pointer are cleared, so Today no longer reopens it.
 */
export async function finishSession(
  db: LocalDb,
  view: SessionView,
  { rpe, notes }: Finish,
  now = Date.now(),
): Promise<void> {
  const log = await db.rows("session_log").get(sessionLogId(view.session.id));
  if (!log || log.deletedAt !== null) throw new Error("Nothing logged yet");
  const absorbed = await absorbedTicks(db, view);
  await saveRow(
    db,
    "session_log",
    {
      id: log.id,
      createdAt: log.createdAt,
      updatedAt: now,
      deletedAt: null,
      plannedSessionId: log.plannedSessionId,
      modality: log.modality,
      startedAt: log.startedAt,
      endedAt: now,
      localDate: log.localDate,
      timezone: log.timezone,
      rpe,
      notes: notes?.trim() || null,
      checked: mergeChecked(log.checked, absorbed),
    },
    now,
  );
  forgetPlayer(view.session.id);
}

/**
 * Throws away a started session: its sets and log are deleted (and synced as
 * deletes), so the planned session reads as not started again. Swaps and
 * skips are plan changes and stay.
 */
export async function discardLift(
  db: LocalDb,
  sessionId: string,
  now = Date.now(),
): Promise<void> {
  const logId = sessionLogId(sessionId);
  const sets = live(await db.rows("set_log").toArray()).filter(
    (s) => s.sessionLogId === logId,
  );
  for (const set of sets) await deleteRow(db, "set_log", set.id, now);
  await deleteRow(db, "session_log", logId, now);
  forgetPlayer(sessionId);
}

/** Clears the player's saved position and this device's active-workout pointer. */
function forgetPlayer(sessionId: string): void {
  try {
    localStorage.removeItem(positionKey(sessionId));
    if (localStorage.getItem(ACTIVE_KEY) === sessionId) {
      localStorage.removeItem(ACTIVE_KEY);
    }
  } catch {
    // Without storage there's nothing to clear.
  }
}

const ACTIVE_KEY = "workout-app:active-lift";

/** Remembers the session this device is logging, for {@link openWorkout}. */
export function markActive(sessionId: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, sessionId);
  } catch {
    // Without storage the app just reopens on Today.
  }
}

/**
 * The session this device was logging, if its log is still open from
 * `today`. Device-local, so a workout on the phone never takes over the laptop.
 */
export async function openWorkout(
  db: LocalDb,
  today: string,
): Promise<string | null> {
  let sessionId: string | null;
  try {
    sessionId = localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
  if (!sessionId) return null;
  const log = await db.rows("session_log").get(sessionLogId(sessionId));
  const open =
    log &&
    log.deletedAt === null &&
    log.endedAt === null &&
    log.localDate === today;
  return open ? sessionId : null;
}

/** Where the player was: the card on screen and values not yet logged. */
export type PlayerPosition = {
  card: number;
  /** The set rows not yet logged, by planned item. */
  drafts: Record<string, SetDraft[]>;
};

/**
 * The card's set rows not yet logged: the saved ones, or one prefilled row
 * until the first set is logged. "Add set" adds more, so the owner picks how
 * many sets to do as he goes.
 */
export function openRows(
  card: LiftCard,
  settings: PlayerSettings,
  drafts: SetDraft[] | undefined,
): SetDraft[] {
  const rows = drafts?.length
    ? drafts
    : card.sets.length === 0
      ? [{ ...prefill(card, settings), id: "draft-0" }]
      : [];
  return rows.map((draft) => {
    const load =
      draft.load ?? (isWeighted(card) ? defaultSetLoad(card, settings) : null);
    const settled = settle(card, settings, { ...draft, load });
    return { ...draft, ...settled, load: settled.load ?? load };
  });
}

/** Whether every set row on the card is logged, and there's at least one. */
export const cardDone = (
  card: LiftCard,
  settings: PlayerSettings,
  drafts: SetDraft[] | undefined,
) =>
  card.sets.length > 0 &&
  openRows(card, settings, drafts).every((row) => row.untouchedExtra === true);

// Device-local, like the onboarding flag: it only has to survive a kill.
const positionKey = (sessionId: string) =>
  `workout-app:lift-player:${sessionId}`;

export function loadPosition(sessionId: string): PlayerPosition {
  try {
    const saved = JSON.parse(
      localStorage.getItem(positionKey(sessionId)) ?? "null",
    ) as { card: number; drafts: Record<string, unknown> } | null;
    if (saved && Number.isInteger(saved.card) && saved.drafts) {
      // Positions saved before set rows held one draft per card.
      const drafts = Object.fromEntries(
        Object.entries(saved.drafts).map(([id, d]) => [
          id,
          (
            (Array.isArray(d) ? d : [d]) as (Omit<SetDraft, "id"> & {
              id?: string;
            })[]
          ).map((row, index) => ({ ...row, id: row.id ?? `draft-${index}` })),
        ]),
      );
      return { card: saved.card, drafts };
    }
  } catch {
    // A corrupt entry just starts the player at the first card.
  }
  return { card: 0, drafts: {} };
}

export function savePosition(sessionId: string, position: PlayerPosition) {
  try {
    localStorage.setItem(positionKey(sessionId), JSON.stringify(position));
  } catch {
    // Storage full or blocked: the logged sets are safe in IndexedDB anyway.
  }
}
