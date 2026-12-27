import {
  addDays,
  isTimedHold,
  type Exercise,
  type ProgressionModel,
  type StressTag,
  type TemplateSlot,
  type Weight,
} from "@workout-app/shared";
import type { EngineConfig } from "../config.js";
import {
  roundDownToLoadable,
  roundToLoadable,
  type WeightImplement,
} from "../loads.js";
import { formatStressTag } from "../readiness.js";
import {
  equipmentRank,
  implementOf,
  topSet,
  type LiftExposure,
  type LiftSet,
  type LiftTarget,
} from "../stubs/lift.js";
import {
  isDeloadWeek,
  type EngineContext,
  type PainFlag,
  type Reason,
} from "../types.js";
import { formatAmount, toWeightUnit } from "../units.js";
import {
  isCalibrating,
  loadFor,
  type ExerciseState,
  type Outcome,
  type PlateauAction,
} from "./state.js";

export type ProgressionExercise = Pick<
  Exercise,
  | "id"
  | "name"
  | "equipment"
  | "substitutionGroup"
  | "progressionModel"
  | "increment"
> & {
  stressTags?: readonly StressTag[];
  sourceId?: Exercise["sourceId"];
};

/** The slot's scheme for this week, after the block's RIR step and sets ({@link weekScheme}). */
export type SlotScheme = Pick<
  TemplateSlot,
  "sets" | "repMin" | "repMax" | "targetRir"
>;

export type ExercisePrescription = LiftTarget & {
  /** A plateau back-off set after the working sets, if any. */
  backOff: { load: Weight | null; band: string | null; reps: number } | null;
  /** A same-group variation the plateau or pain handler swaps in. */
  swapTo: string | null;
  /** True when 4+/10 pain matched and no safe substitute was available. */
  dropped?: boolean;
  reasons: Reason[];
};

type Lift = EngineConfig["lift"];
type Progression = Lift["progression"];

/** The exercise's model, or `double_progression` when it has none (§5.1). */
export const modelOf = (
  exercise: Pick<Exercise, "progressionModel">,
): ProgressionModel => exercise.progressionModel ?? "double_progression";

const EPSILON = 1e-6;

/** How the exercise's resistance moves in steps. */
type Loading =
  | { kind: "weight"; implement: WeightImplement }
  | { kind: "band" }
  | { kind: "fixed" };

function loadingOf(exercise: ProgressionExercise, ctx: EngineContext): Loading {
  const implement = implementOf(exercise);
  if (implement === "barbell" && ctx.equipment.barbells === null) {
    if (ctx.equipment.bar !== null) return { kind: "weight", implement: "bar" };
  }
  if (implement !== null) return { kind: "weight", implement };
  if (exercise.equipment.includes("band") && ctx.equipment.bands.length > 0) {
    return { kind: "band" };
  }
  return { kind: "fixed" };
}

const fmt = (w: Weight) => formatAmount(w.value, w.unit);

function heaviestLoggedLoad(
  sets: readonly LiftSet[],
  unit: EngineContext["weightUnit"],
): Weight | null {
  let heaviest: Weight | null = null;
  for (const set of sets) {
    if (
      set.load !== null &&
      (heaviest === null ||
        toWeightUnit(set.load, unit) > toWeightUnit(heaviest, unit))
    ) {
      heaviest = set.load;
    }
  }
  return heaviest;
}

function lastWorkingLoad(
  last: LiftExposure,
  target: LiftTarget | null,
  exercise: ProgressionExercise,
  loading: Loading,
  ctx: EngineContext,
): Weight | null {
  return (
    target?.load ??
    (loading.kind === "weight" || exercise.equipment.includes("kettlebell")
      ? heaviestLoggedLoad(last.sets, ctx.weightUnit)
      : null)
  );
}

function allSetsAtLoad(
  sets: readonly LiftSet[],
  load: Weight,
  unit: EngineContext["weightUnit"],
): boolean {
  const value = toWeightUnit(load, unit);
  return (
    sets.length > 0 &&
    sets.every(
      (set) =>
        set.load !== null &&
        Math.abs(toWeightUnit(set.load, unit) - value) <= EPSILON,
    )
  );
}

/**
 * The heaviest load more than half of the loaded working sets reached: the
 * middle of the loads sorted heaviest first. With `minReps`, only sets that
 * met it count — but they must still number more than half of ALL loaded
 * sets, so a short heavy attempt doesn't qualify.
 */
function liftedLoad(
  sets: readonly LiftSet[],
  unit: EngineContext["weightUnit"],
  minReps?: number,
): Weight | null {
  const loaded = sets
    .filter((s): s is LiftSet & { load: Weight } => s.load !== null)
    .sort((a, b) => toWeightUnit(b.load, unit) - toWeightUnit(a.load, unit));
  const pool =
    minReps === undefined ? loaded : loaded.filter((s) => s.reps >= minReps);
  return pool[Math.floor(loaded.length / 2)]?.load ?? null;
}

/**
 * The load the last session actually lifted past plan, when the prescription
 * may build from it (§5.1): not after a miss or stall, and not with mild pain.
 * `minReps` restricts the count to sets that hit the range (e1RM floor only).
 */
function liftedAbovePlan(
  last: LiftExposure,
  target: LiftTarget | null,
  lastOutcome: Outcome | null,
  mildPain: PainFlag | null,
  ctx: EngineContext,
  minReps?: number,
): Weight | null {
  if (
    mildPain !== null ||
    lastOutcome === "missed" ||
    lastOutcome === "stalled" ||
    target?.load == null
  ) {
    return null;
  }
  const lifted = liftedLoad(last.sets, ctx.weightUnit, minReps);
  return lifted !== null &&
    toWeightUnit(lifted, ctx.weightUnit) >
      toWeightUnit(target.load, ctx.weightUnit) + EPSILON
    ? lifted
    : null;
}

/** The reason logged whenever a prescription builds from a lifted-past-plan load (§5.1). */
const fromLoggedReason = (load: Weight): Reason => ({
  code: "from_logged",
  text: `You lifted ${fmt(load)} last time, more than planned, so this builds from there.`,
});

/** `load` in the context's unit, rounded to what the equipment can make. */
function loadable(
  load: Weight,
  loading: Loading,
  ctx: EngineContext,
): Weight | null {
  const value = toWeightUnit(load, ctx.weightUnit);
  if (loading.kind !== "weight") return { value, unit: ctx.weightUnit };
  const rounded = roundToLoadable(ctx.equipment, loading.implement, value);
  return rounded === null ? null : { value: rounded, unit: ctx.weightUnit };
}

/** The load `steps` increments above `load`, or null when there isn't one. */
function stepUp(
  load: Weight,
  steps: number,
  exercise: ProgressionExercise,
  loading: Loading,
  ctx: EngineContext,
): Weight | null {
  if (loading.kind !== "weight") return null;
  let value = toWeightUnit(load, ctx.weightUnit);
  for (let i = 0; i < steps; i++) {
    const target =
      exercise.increment === null
        ? value + 0.001
        : value + toWeightUnit(exercise.increment, ctx.weightUnit);
    const next = roundToLoadable(
      ctx.equipment,
      loading.implement,
      target,
      "up",
    );
    if (next === null || next <= value + EPSILON) return null;
    value = next;
  }
  return { value, unit: ctx.weightUnit };
}

/** A load about `cut` lighter, and always at least one step down. */
function cutLoad(
  load: Weight,
  cut: number,
  loading: Loading,
  ctx: EngineContext,
): Weight {
  const value = toWeightUnit(load, ctx.weightUnit);
  if (loading.kind !== "weight") return { value, unit: ctx.weightUnit };
  const { equipment } = ctx;
  const nearest = roundToLoadable(
    equipment,
    loading.implement,
    value * (1 - cut),
  );
  const lighter =
    nearest !== null && nearest < value - EPSILON
      ? nearest
      : roundToLoadable(equipment, loading.implement, value - 0.001, "down");
  return { value: lighter ?? value, unit: ctx.weightUnit };
}

function bandStep(band: string, steps: number, ctx: EngineContext) {
  const index = ctx.equipment.bands.indexOf(band);
  if (index < 0) return null;
  return ctx.equipment.bands[index + steps] ?? null;
}

const isPlateauActive = (
  state: ExerciseState | undefined,
  date: string,
  config: Progression,
): state is ExerciseState & { plateau: { action: PlateauAction } } =>
  state?.plateau != null &&
  date < addDays(state.plateau.startedOn, config.plateauDays);

/** The slot's rep range shifted for a plateau: heavier ranges go up, light ones down. */
function shiftedScheme(slot: SlotScheme, shift: number): SlotScheme {
  const width = slot.repMax - slot.repMin;
  const repMin =
    slot.repMax <= 8 ? slot.repMin + shift : Math.max(3, slot.repMin - shift);
  return { ...slot, repMin, repMax: repMin + width };
}

/**
 * The next prescription for one exercise (SPEC §5.1 Rules, Increments):
 * `e1rm_rir` derives load from e1RM, `double_progression` steps the last load,
 * and both hold after a miss, act on stalls and run the plateau handler.
 * `candidates` are the exercises the plateau handler may swap in.
 */
export function progressExercise(
  state: ExerciseState | undefined,
  exercise: ProgressionExercise,
  slotRange: SlotScheme,
  ctx: EngineContext,
  candidates: readonly ProgressionExercise[] = [],
  layoffHold = false,
): ExercisePrescription {
  const config = ctx.config.lift;
  const rules = config.progression;
  const loading = loadingOf(exercise, ctx);
  // Rep targets never pass the cap; a timed hold's "reps" are seconds (§5.1).
  const slot = isTimedHold(exercise)
    ? slotRange
    : {
        ...slotRange,
        repMin: Math.min(slotRange.repMin, config.maxTargetReps),
        repMax: Math.min(slotRange.repMax, config.maxTargetReps),
      };
  const reasons: Reason[] = [];
  const plateau = isPlateauActive(state, ctx.date, rules)
    ? state.plateau.action
    : null;
  const scheme =
    plateau === "rep_scheme"
      ? shiftedScheme(slot, rules.plateauRepShift)
      : slot;
  if (plateau === "rep_scheme") {
    reasons.push({
      code: "plateau_rep_scheme",
      text: `Plateau: ${scheme.repMin}–${scheme.repMax} reps instead of ${slot.repMin}–${slot.repMax} for a block.`,
    });
  }
  const last =
    state?.exposures.findLast((exposure) => !exposure.deload) ??
    state?.exposures.at(-1);
  const target = last?.target ?? null;
  const lastOutcome =
    state?.blockStall?.status === "counted"
      ? state.blockStall.progressionOutcome
      : (state?.lastOutcome ?? null);
  const readinessCfg = ctx.config.readiness;
  const readinessRir = (rir: number | null): number | null => {
    if (isDeloadWeek(ctx.weekType) || rir === null) return rir;
    if (ctx.readiness === "yellow") return rir + readinessCfg.yellowLiftRirAdd;
    if (ctx.readiness === "red") {
      return Math.max(
        rir + readinessCfg.yellowLiftRirAdd,
        ctx.config.lift.block.deloadMinRir,
      );
    }
    return rir;
  };
  const readinessTargetRir = readinessRir(scheme.targetRir);
  const base: ExercisePrescription = {
    load: null,
    band: null,
    sets: scheme.sets,
    repMin: scheme.repMin,
    repMax: scheme.repMax,
    targetRir: readinessTargetRir,
    backOff: null,
    swapTo: null,
    reasons,
  };

  const painFlags = ctx.pain ?? [];
  const pain = matchingLiftPain(exercise, painFlags);
  if (pain && pain.severity >= readinessCfg.severePainFrom) {
    const severeRegions = new Set(
      painFlags
        .filter((f) => f.severity >= readinessCfg.severePainFrom)
        .map((f) => f.region),
    );
    const swap = painFreeSubstitute(exercise, candidates, severeRegions);
    const regionLabel = formatStressTag(pain.region);
    if (swap) {
      reasons.push({
        code: "pain_swap",
        text: `Pain ${pain.severity}/10 (${regionLabel}): swapping ${exercise.name} for ${swap.name} to avoid loading ${regionLabel}.`,
      });
      return { ...base, swapTo: swap.id };
    }
    reasons.push({
      code: "pain_drop",
      text: `Pain ${pain.severity}/10 (${regionLabel}): dropping ${exercise.name} to avoid loading ${regionLabel}.`,
    });
    return { ...base, sets: 0, dropped: true };
  }
  const mildPain =
    pain && pain.severity >= readinessCfg.mildPainFrom ? pain : null;

  let item: ExercisePrescription;
  if (!state || !last) {
    reasons.push({
      code: "no_history",
      text: `No history yet: pick a weight you could lift for ${scheme.repMin}–${scheme.repMax} reps${scheme.targetRir === null ? "" : ` with ${scheme.targetRir} in reserve`}.`,
    });
    item = base;
  } else if (lastOutcome === "missed" && target !== null) {
    const lastLoad = lastWorkingLoad(last, target, exercise, loading, ctx);
    reasons.push({
      code: "hold_after_miss",
      text: `Missed ${target.repMin} reps last time (${last.date}), so the same weight and effort again.`,
    });
    item = {
      ...base,
      load: lastLoad && loadable(lastLoad, loading, ctx),
      band: target.band,
      targetRir: readinessRir(target.targetRir),
    };
  } else if (
    modelOf(exercise) === "e1rm_rir" &&
    loading.kind === "weight" &&
    state.e1rm !== null
  ) {
    item = e1rmPrescription(
      { ...state, e1rm: state.e1rm },
      exercise,
      last,
      base,
      target,
      lastOutcome,
      loading,
      ctx,
      mildPain,
    );
  } else {
    item = doubleProgression(
      state,
      exercise,
      base,
      slot,
      loading,
      ctx,
      layoffHold,
      mildPain,
    );
  }

  if (state?.blockStall?.status === "counted") {
    item.reasons.unshift({
      code: "block_stall",
      text: "No weight or rep increase all block, so this counts as a stall.",
    });
  }
  if (state && isCalibrating(state, ctx.date, config)) {
    item.reasons.push({
      code: "calibrating",
      text: "Calibrating: the first two weeks of an exercise move weights in small steps.",
    });
  }
  if (plateau === "variation") {
    const swap = variationFor(exercise, candidates);
    if (swap) {
      item.swapTo = swap.id;
      item.reasons.push({
        code: "plateau_variation",
        text: `Plateau: ${swap.name} in place of ${exercise.name} for a block.`,
      });
    }
  }
  if (plateau === "back_off" || (plateau === "variation" && !item.swapTo)) {
    item.backOff = {
      load:
        item.load &&
        (loading.kind === "weight"
          ? {
              value:
                roundToLoadable(
                  ctx.equipment,
                  loading.implement,
                  item.load.value * rules.backOffLoad,
                ) ?? item.load.value,
              unit: item.load.unit,
            }
          : item.load),
      band: item.band && (bandStep(item.band, -1, ctx) ?? item.band),
      reps: item.repMax,
    };
    item.reasons.push({
      code: "plateau_back_off",
      text: `Plateau: one lighter back-off set of ${item.repMax} after the working sets for a block.`,
    });
  }

  if (!isDeloadWeek(ctx.weekType) && !item.dropped && item.swapTo === null) {
    if (ctx.readiness === "yellow") {
      const origSets = item.sets;
      const cutSets = Math.max(
        1,
        Math.round(origSets * (1 - readinessCfg.yellowLiftSetCut)),
      );
      item.sets = cutSets;
      if (item.targetRir !== null && readinessTargetRir !== null) {
        item.targetRir = Math.max(item.targetRir, readinessTargetRir);
      }
      item.reasons.push({
        code: "readiness_yellow",
        text: `Yellow readiness: +${readinessCfg.yellowLiftRirAdd} RIR and ${cutSets} of ${origSets} sets.`,
      });
    } else if (ctx.readiness === "red") {
      const origSets = item.sets;
      const cutSets = Math.max(1, Math.ceil(origSets * 0.5));
      item.sets = cutSets;
      if (item.targetRir !== null && readinessTargetRir !== null) {
        item.targetRir = Math.max(item.targetRir, readinessTargetRir);
      }
      item.reasons.push({
        code: "readiness_red",
        text: `Red readiness: ${cutSets} of ${origSets} light recovery sets${item.targetRir === null ? "" : ` at ${item.targetRir}+ RIR`}, or take easy aerobic work, mobility or rest.`,
      });
    }
  }
  return item;
}

function e1rmPrescription(
  state: ExerciseState & { e1rm: Weight },
  exercise: ProgressionExercise,
  last: LiftExposure,
  base: ExercisePrescription,
  target: LiftTarget | null,
  lastOutcome: Outcome | null,
  loading: Loading & { kind: "weight" },
  ctx: EngineContext,
  mildPain: PainFlag | null,
): ExercisePrescription {
  const { reasons } = base;
  const rir = base.targetRir ?? 0;
  const e1rm = toWeightUnit(state.e1rm, ctx.weightUnit);
  const raw = loadFor(e1rm, base.repMin, rir);
  const overMax =
    roundToLoadable(ctx.equipment, loading.implement, raw, "up") === null;
  let value = roundDownToLoadable(ctx.equipment, loading.implement, raw);
  if (value === null) {
    reasons.push({
      code: "not_loadable",
      text: "Your equipment can't make a weight for this; pick one you can load.",
    });
    return base;
  }
  const item: ExercisePrescription = {
    ...base,
    load: { value, unit: ctx.weightUnit },
  };
  reasons.push({
    code: "from_e1rm",
    text: `${fmt(item.load!)} for ${base.repMin} reps at ${rir} RIR from your e1RM of ${formatAmount(Math.round(e1rm), ctx.weightUnit)}.`,
  });
  if (state.lastOutcome === "stalled" && target?.load) {
    const held = toWeightUnit(target.load, ctx.weightUnit);
    if (ctx.dietPhase === "cut") {
      value = held;
      item.load = { value, unit: ctx.weightUnit };
      reasons.push({
        code: "hold_on_cut",
        text: "Second miss in a row: same weight as last time while you're on a cut.",
      });
    } else {
      if (value > held + EPSILON) value = held;
      item.load = { value, unit: ctx.weightUnit };
      reasons.push({
        code: "stall",
        text: `Second miss in a row: the weight comes from your lowered e1RM, no heavier than last time.`,
      });
    }
  }
  if (overMax) {
    const max = ctx.config.lift.maxRepsPlusRir - rir;
    const reps = Math.max(
      base.repMin,
      Math.min(max, Math.floor(30 * (e1rm / value - 1) - rir)),
    );
    item.repMin = reps;
    item.repMax = Math.max(base.repMax, reps);
    reasons.push({
      code: "max_load",
      text: `${fmt(item.load!)} is your heaviest, so progress by reps: ${reps} at ${rir} RIR.`,
    });
  }
  if (mildPain) {
    const lastLoad = lastWorkingLoad(last, target, exercise, loading, ctx);
    if (lastLoad) {
      const heldLoad = loadable(lastLoad, loading, ctx);
      if (heldLoad && item.load && item.load.value > heldLoad.value + EPSILON) {
        item.load = heldLoad;
      }
    }
    if (target && item.repMin > target.repMin) {
      item.repMin = target.repMin;
      item.repMax = Math.max(base.repMax, target.repMax);
    }
    const regionLabel = formatStressTag(mildPain.region);
    reasons.push({
      code: "pain_hold",
      text: `Pain ${mildPain.severity}/10 (${regionLabel}): freezing increases on ${exercise.name}.`,
    });
  }
  // A lifted-past-plan load floors the e1RM one, but not on a deload or a
  // yellow/red day, and only sets that reached repMin count, so a short
  // heavy attempt can't raise a main lift (§5.1).
  const lifted =
    isDeloadWeek(ctx.weekType) ||
    ctx.readiness === "yellow" ||
    ctx.readiness === "red"
      ? null
      : liftedAbovePlan(
          last,
          target,
          lastOutcome,
          mildPain,
          ctx,
          target?.repMin,
        );
  const raised = lifted === null ? null : loadable(lifted, loading, ctx);
  if (
    lifted !== null &&
    raised !== null &&
    item.load !== null &&
    raised.value > item.load.value + EPSILON
  ) {
    item.load = raised;
    reasons.push(fromLoggedReason(lifted));
  }
  return item;
}

function doubleProgression(
  state: ExerciseState,
  exercise: ProgressionExercise,
  base: ExercisePrescription,
  slot: SlotScheme,
  loading: Loading,
  ctx: EngineContext,
  layoffHold: boolean,
  mildPain: PainFlag | null,
): ExercisePrescription {
  const rules = ctx.config.lift.progression;
  const { reasons } = base;
  const last =
    state.exposures.findLast((exposure) => !exposure.deload) ??
    state.exposures.at(-1)!;
  const target = last.target ?? null;
  const top = topSet(last.sets);
  const lastOutcome =
    state.blockStall?.status === "counted"
      ? state.blockStall.progressionOutcome
      : state.lastOutcome;
  // Timed holds extend seconds freely; counted reps never pass the cap (§5.1).
  const ceiling = isTimedHold(exercise)
    ? slot.repMax + rules.maxExtraReps
    : Math.min(slot.repMax + rules.maxExtraReps, ctx.config.lift.maxTargetReps);
  const lifted = liftedAbovePlan(last, target, lastOutcome, mildPain, ctx);
  const raised = lifted !== null ? loadable(lifted, loading, ctx) : null;
  if (raised !== null) reasons.push(fromLoggedReason(raised));
  const lastLoad =
    raised ?? lastWorkingLoad(last, target, exercise, loading, ctx);
  const loadFromFallback = target === null || target.load === null;
  const lastBand = target ? target.band : (top?.band ?? null);
  // Extra reps or sets from a step that was too big carry over until it's
  // taken — and lifting a heavier load takes it, so they reset to the base
  // scheme.
  const extended =
    raised === null && target !== null && target.repMin === base.repMin
      ? {
          sets: Math.min(
            Math.max(base.sets, target.sets),
            slot.sets + rules.maxExtraSets,
          ),
          repMax: Math.min(Math.max(base.repMax, target.repMax), ceiling),
        }
      : { sets: base.sets, repMax: base.repMax };
  const held: ExercisePrescription = {
    ...base,
    ...extended,
    load: lastLoad && loadable(lastLoad, loading, ctx),
    band: lastBand,
  };
  const what = (load: Weight | null, band: string | null) =>
    load ? fmt(load) : (band ?? "bodyweight");
  if (layoffHold) return { ...held, sets: base.sets, repMax: base.repMax };
  if (lastOutcome === "stalled") {
    const onCut = ctx.dietPhase === "cut";
    reasons.push(
      onCut
        ? {
            code: "hold_on_cut",
            text: "Second miss in a row: same weight while you're on a cut.",
          }
        : {
            code: "cut_after_stall",
            text: `Second miss in a row: lighter for a fresh run at ${base.repMin}–${base.repMax} reps.`,
          },
    );
    if (onCut) return { ...held, sets: base.sets, repMax: base.repMax };
    return {
      ...held,
      ...{ sets: base.sets, repMax: base.repMax },
      load: lastLoad && cutLoad(lastLoad, rules.cut, loading, ctx),
      band: lastBand && (bandStep(lastBand, -1, ctx) ?? lastBand),
    };
  }
  if (lastOutcome !== "top" && lastOutcome !== "beat") {
    reasons.push({
      code: target ? "build_reps" : "repeat_last",
      text: target
        ? `Same weight until every set reaches ${held.repMax} reps${held.targetRir === null || held.targetRir === 0 ? "" : " without going to failure"}.`
        : `Same as last time (${last.date}): ${what(held.load, held.band)}.`,
    });
    return held;
  }

  if (mildPain) {
    const regionLabel = formatStressTag(mildPain.region);
    reasons.push({
      code: "pain_hold",
      text: `Pain ${mildPain.severity}/10 (${regionLabel}): freezing increases on ${exercise.name}.`,
    });
    return held;
  }

  const beat = lastOutcome === "beat";
  let next: { load: Weight | null; band: string | null } | null = null;
  let tooBigStep: Weight | null = null;
  if (loading.kind === "band" && lastBand) {
    const band =
      bandStep(lastBand, beat ? 2 : 1, ctx) ?? bandStep(lastBand, 1, ctx);
    next = band === null ? null : { load: null, band };
  } else if (
    lastLoad &&
    (!loadFromFallback || allSetsAtLoad(last.sets, lastLoad, ctx.weightUnit))
  ) {
    const from = toWeightUnit(lastLoad, ctx.weightUnit);
    let load = stepUp(lastLoad, beat ? 2 : 1, exercise, loading, ctx);
    if (
      beat &&
      load &&
      load.value > from * (1 + rules.maxDoubleRise) + EPSILON
    ) {
      load = stepUp(lastLoad, 1, exercise, loading, ctx);
    }
    const tooBig =
      load !== null && load.value - from > from * rules.maxJump + EPSILON;
    if (load && !tooBig) next = { load, band: null };
    else if (load && tooBig) tooBigStep = load;
  }

  if (next) {
    reasons.push({
      code: beat ? "double_increase" : "increase",
      text: `Hit ${held.repMax} reps on every set, so up to ${what(next.load, next.band)} and back toward ${base.repMin} reps.`,
    });
    return { ...base, ...next };
  }
  if (
    loadFromFallback &&
    lastLoad &&
    !allSetsAtLoad(last.sets, lastLoad, ctx.weightUnit)
  ) {
    reasons.push({
      code: "repeat_last",
      text: `Mixed working-set loads last time, so hold the same load and repeat ${base.sets} sets of ${base.repMin}–${base.repMax} reps.`,
    });
    return { ...base, load: held.load, band: held.band };
  }
  if (canExtend(held, slot, rules, ceiling)) {
    if (held.repMax < ceiling) {
      const repMax = Math.min(held.repMax + rules.extraRepsStep, ceiling);
      reasons.push({
        code: "progress_reps",
        text: `The next weight is too big a jump, so aim for ${repMax} reps first.`,
      });
      return { ...held, repMax };
    }
    reasons.push({
      code: "progress_sets",
      text: `The next weight is too big a jump, so add a set first.`,
    });
    return { ...held, sets: held.sets + 1 };
  }
  if (tooBigStep !== null) {
    reasons.push({
      code: "jump_too_big",
      text: `The next weight, ${fmt(tooBigStep)}, is more than ${Math.round(rules.maxJump * 100)}% heavier, so stay at ${what(held.load, held.band)}. Use it when you're ready and the plan builds from there.`,
    });
    return held;
  }
  reasons.push({
    code: "harder_variation",
    text: `${what(held.load, held.band)} is as heavy as your equipment goes; try a harder variation, such as a single-arm or single-leg one.`,
  });
  return held;
}

const canExtend = (
  held: Pick<LiftTarget, "sets" | "repMax">,
  slot: SlotScheme,
  rules: Progression,
  ceiling: number,
) => held.repMax < ceiling || held.sets < slot.sets + rules.maxExtraSets;

function variationFor(
  exercise: ProgressionExercise,
  candidates: readonly ProgressionExercise[],
): ProgressionExercise | null {
  if (exercise.substitutionGroup === null) return null;
  const options = candidates
    .filter(
      (c) =>
        c.id !== exercise.id &&
        c.substitutionGroup === exercise.substitutionGroup,
    )
    .sort(
      (a, b) =>
        equipmentRank(a) - equipmentRank(b) || a.name.localeCompare(b.name),
    );
  return options[0] ?? null;
}

function matchingLiftPain(
  exercise: ProgressionExercise,
  flags: readonly PainFlag[],
): PainFlag | null {
  const tags = exercise.stressTags ?? [];
  if (tags.length === 0) return null;
  return flags
    .filter((f) => f.severity > 0 && tags.includes(f.region))
    .reduce<PainFlag | null>(
      (worst, f) => (worst && worst.severity >= f.severity ? worst : f),
      null,
    );
}

function painFreeSubstitute(
  exercise: ProgressionExercise,
  candidates: readonly ProgressionExercise[],
  severeRegions: ReadonlySet<StressTag>,
): ProgressionExercise | null {
  if (exercise.substitutionGroup === null) return null;
  const safe = candidates.filter(
    (c) =>
      c.id !== exercise.id &&
      c.substitutionGroup === exercise.substitutionGroup &&
      !(c.stressTags ?? []).some((tag) => severeRegions.has(tag)),
  );
  return variationFor(exercise, safe);
}
