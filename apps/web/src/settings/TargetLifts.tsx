import { e1rmOf, formatAmount, toWeightUnit } from "@workout-app/engine";
import type { Exercise, Goals, WeightUnit } from "@workout-app/shared";
import { useCallback, useState } from "react";
import { BottomSheet } from "../components/BottomSheet";
import { ExercisePicker } from "../components/ExercisePicker";
import { Stepper } from "../components/Stepper";
import {
  implementOf,
  isBodyweight,
  isTimedHold,
  loadBasis,
} from "../players/lift-log";
import { readLiftingProgress } from "../progress/lifting";
import { localDb } from "../sync";
import { button } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { updateSettings, type SettingsData } from "./settings";

type TargetLift = Goals["targetLifts"][number];

/** An exercise an e1RM estimate means something for (SPEC §6.9). */
const canTarget = (e: Exercise) =>
  e.deletedAt === null &&
  e.modality === "lift" &&
  implementOf(e) !== null &&
  !isBodyweight(e) &&
  !isTimedHold(e);

const loadStep = (unit: WeightUnit) => (unit === "kg" ? 2.5 : 5);
const round1 = (n: number) => Math.round(n * 10) / 10;

function TargetSheet({
  settings,
  exercises,
  /** Pre-picked exercise when an existing target is being edited. */
  editing,
  open,
  onOpenChange,
}: {
  settings: SettingsData;
  exercises: readonly Exercise[];
  editing: Exercise | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const unit = settings.weightUnit;
  const [picked, setPicked] = useState<Exercise | null>(editing);
  const [load, setLoad] = useState(() => {
    const existing =
      editing &&
      settings.goals.targetLifts.find((t) => t.exerciseId === editing.id);
    // Editing shows the stored load in today's unit, not rewriting it.
    return existing
      ? round1(toWeightUnit(existing.load, unit))
      : unit === "kg"
        ? 20
        : 45;
  });
  const [reps, setReps] = useState(
    () =>
      (editing &&
        settings.goals.targetLifts.find((t) => t.exerciseId === editing.id)
          ?.reps) ??
      5,
  );

  const pick = (exercise: Exercise) => {
    // One target per exercise: picking one that already has it edits it.
    const existing = settings.goals.targetLifts.find(
      (t) => t.exerciseId === exercise.id,
    );
    setPicked(exercise);
    if (existing) {
      setLoad(round1(toWeightUnit(existing.load, unit)));
      setReps(existing.reps);
    }
  };

  const save = () => {
    if (picked === null || load <= 0) return;
    const target: TargetLift = {
      exerciseId: picked.id,
      load: { value: load, unit },
      reps,
    };
    void updateSettings((s) => ({
      goals: {
        ...s.goals,
        targetLifts: [
          ...s.goals.targetLifts.filter(
            (t) => t.exerciseId !== target.exerciseId,
          ),
          target,
        ],
      },
    }));
    onOpenChange(false);
  };

  return (
    <BottomSheet
      title={picked ? `Target: ${picked.name}` : "Add a target lift"}
      open={open}
      onOpenChange={onOpenChange}
    >
      {picked === null ? (
        <ExercisePicker exercises={exercises.filter(canTarget)} onPick={pick} />
      ) : (
        <>
          <Stepper
            label="Target load"
            value={load}
            onValueChange={setLoad}
            step={loadStep(unit)}
            min={0}
            unit={unit}
          />
          <Stepper
            label="Reps"
            value={reps}
            onValueChange={setReps}
            min={1}
            max={12}
          />
          <button
            type="button"
            className={`${button} min-h-tap self-end`}
            disabled={load <= 0}
            onClick={save}
          >
            Save target
          </button>
        </>
      )}
    </BottomSheet>
  );
}

function TargetRow({
  target,
  exercise,
  current,
  unit,
  onEdit,
  onRemove,
}: {
  target: TargetLift;
  exercise: Exercise | null;
  /** The engine's latest e1RM estimate in `unit`, or null when there is none. */
  current: number | null;
  unit: WeightUnit;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const name = exercise?.name ?? "Unknown exercise";
  const basis = loadBasis(implementOf(exercise));
  const value = toWeightUnit(target.load, unit);
  const targetE1rm = e1rmOf(value, target.reps, 0);
  const reached = current !== null && current >= targetE1rm;
  const percent =
    current === null || targetE1rm <= 0
      ? 0
      : Math.min(100, Math.floor((current / targetE1rm) * 100));
  return (
    <li className="flex flex-col gap-2 border-t border-border pt-3 first:border-0 first:pt-0">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-medium">{name}</p>
        <div className="flex gap-2">
          <button
            type="button"
            className="min-h-tap rounded-lg px-2 text-sm text-fg-muted active:bg-surface-raised"
            onClick={onEdit}
          >
            Edit
          </button>
          <button
            type="button"
            className="min-h-tap rounded-lg px-2 text-sm text-fg-muted active:bg-surface-raised"
            onClick={onRemove}
          >
            Remove
          </button>
        </div>
      </div>
      <p className="text-sm text-fg-muted tabular-nums">
        Target {formatAmount(round1(value), unit)} × {target.reps}
        {basis ? ` ${basis}` : ""} — about{" "}
        {formatAmount(round1(targetE1rm), unit)} for one rep
      </p>
      <p className="text-sm text-fg-muted tabular-nums">
        {current === null
          ? "No estimate yet."
          : `Current estimate: ${formatAmount(round1(current), unit)} for one rep.`}
      </p>
      <div className="flex items-center gap-2">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-raised">
          <div
            role="progressbar"
            aria-label={`${name} target progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-full rounded-full bg-lift"
            style={{ width: `${reached ? 100 : percent}%` }}
          />
        </div>
        <span className="text-sm text-fg-muted tabular-nums">
          {reached ? "Reached" : `${percent}%`}
        </span>
      </div>
    </li>
  );
}

/**
 * The owner's target lifts (SPEC §6.9): display only — the engine never
 * reads them. Each compares its implied one-rep max (Epley) with the
 * engine's current estimate for the lift.
 */
export function TargetLifts({
  settings,
  today,
}: {
  settings: SettingsData;
  today: string;
}) {
  const unit = settings.weightUnit;
  const exercises = useLiveQuery(
    useCallback(
      async () =>
        (await localDb.rows("exercise").toArray()).filter(
          (e) => e.deletedAt === null,
        ),
      [],
    ),
    null,
  );
  const progress = useLiveQuery(
    useCallback(() => readLiftingProgress(localDb, today), [today]),
    undefined,
  );
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Exercise | null>(null);
  // A fresh key on every open remounts the sheet, so a closed sheet's
  // picks and steppers never leak into the next one.
  const [sheetKey, setSheetKey] = useState(0);

  const estimates = new Map(
    (progress?.lifts ?? []).flatMap((lift) => {
      const last = lift.e1rm.at(-1);
      return last ? [[lift.exerciseId, last.value] as const] : [];
    }),
  );
  const byId = new Map((exercises ?? []).map((e) => [e.id, e]));
  const openSheet = (exercise: Exercise | null) => {
    setEditing(exercise);
    setSheetKey((key) => key + 1);
    setSheetOpen(true);
  };
  const remove = (exerciseId: string) =>
    void updateSettings((s) => ({
      goals: {
        ...s.goals,
        targetLifts: s.goals.targetLifts.filter(
          (t) => t.exerciseId !== exerciseId,
        ),
      },
    }));

  return (
    <>
      {settings.goals.targetLifts.length === 0 ? (
        <p className="text-sm text-fg-muted">
          No target lifts yet — add one to see how the engine's estimate
          compares.
        </p>
      ) : (
        <ul aria-label="Target lifts" className="flex flex-col gap-3">
          {settings.goals.targetLifts.map((target) => {
            const exercise = byId.get(target.exerciseId) ?? null;
            return (
              <TargetRow
                key={target.exerciseId}
                target={target}
                exercise={exercise}
                current={estimates.get(target.exerciseId) ?? null}
                unit={unit}
                onEdit={() => openSheet(exercise)}
                onRemove={() => remove(target.exerciseId)}
              />
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className={`${button} min-h-tap self-start`}
        onClick={() => openSheet(null)}
      >
        Add target lift
      </button>
      <TargetSheet
        key={sheetKey}
        settings={settings}
        exercises={exercises ?? []}
        editing={editing}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
      />
    </>
  );
}
