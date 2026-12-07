import {
  ENGINE_CONFIG,
  formatDuration,
  raceWarnings,
  vdotFromSetup,
  type RaceGoal as Race,
} from "@workout-app/engine";
import { addDays, weekStartOf, type DistanceUnit } from "@workout-app/shared";
import { useState } from "react";
import { ChipGroup } from "../components/ChipGroup";
import { Stepper } from "../components/Stepper";
import { useToast } from "../components/toast-context";
import { useLocalDate } from "../plan/use-local-date";
import { buttonBase, button, input, toggle } from "../ui";
import { updateSettings, type SettingsData } from "./settings";

const STANDARD = {
  "5k": { label: "5K", km: 5 },
  "10k": { label: "10K", km: 10 },
  half: { label: "Half", km: 21.0975 },
  marathon: { label: "Marathon", km: 42.195 },
} as const;
type Standard = keyof typeof STANDARD;
type Choice = Standard | "custom";

type Draft = {
  name: string;
  choice: Choice;
  custom: number;
  unit: DistanceUnit;
  date: string;
  target: { hours: number; minutes: number; seconds: number } | null;
};

const choiceOf = (race: Race): Choice =>
  (Object.keys(STANDARD) as Standard[]).find(
    (key) =>
      race.distanceUnit === "km" &&
      Math.abs(race.distanceValue - STANDARD[key].km) < 1e-6,
  ) ?? "custom";

function draftOf(race: Race | null, unit: DistanceUnit, date: string): Draft {
  if (!race) {
    return {
      name: "",
      choice: "half",
      custom: unit === "mi" ? 10 : 15,
      unit,
      date,
      target: null,
    };
  }
  const t = race.targetSec;
  return {
    name: race.name,
    choice: choiceOf(race),
    custom: race.distanceValue,
    unit: race.distanceUnit,
    date: race.date,
    target:
      t === undefined
        ? null
        : {
            hours: Math.floor(t / 3600),
            minutes: Math.floor((t % 3600) / 60),
            seconds: t % 60,
          },
  };
}

/**
 * The goal race (SPEC §5.2 Race mode). Race mode plans from the Monday after
 * it's saved, and keeps that start while the date and distance stay the same.
 */
function raceOf(draft: Draft, saved: Race | null, start: string): Race {
  const standard = draft.choice === "custom" ? null : STANDARD[draft.choice];
  const distanceValue = standard?.km ?? draft.custom;
  const distanceUnit = standard ? "km" : draft.unit;
  const sameRace =
    saved?.date === draft.date &&
    saved.distanceValue === distanceValue &&
    saved.distanceUnit === distanceUnit;
  const t = draft.target;
  const targetSec = t ? t.hours * 3600 + t.minutes * 60 + t.seconds : 0;
  return {
    name: draft.name.trim(),
    date: draft.date,
    distanceValue,
    distanceUnit,
    ...(targetSec > 0 ? { targetSec } : {}),
    startDate: (sameRace ? saved.startDate : undefined) ?? start,
  };
}

const describe = (race: Race) => {
  const choice = choiceOf(race);
  const distance =
    choice === "custom"
      ? `${race.distanceValue} ${race.distanceUnit}`
      : STANDARD[choice].label;
  const target =
    race.targetSec === undefined
      ? ""
      : `, target ${formatDuration(race.targetSec)}`;
  return `${race.name || "Race"}: ${distance} on ${race.date}${target}.`;
};

export function RaceGoal({ settings }: { settings: SettingsData }) {
  const toast = useToast();
  const today = useLocalDate(settings.timezone);
  const start = today ? addDays(weekStartOf(today), 7) : null;
  const saved = settings.goals.race;
  const [draft, setDraft] = useState<Draft | null>(null);
  const editing = draft;
  if (!start) return null;
  const set = (change: Partial<Draft>) =>
    setDraft((current) => (current ? { ...current, ...change } : current));

  const preview = editing ? raceOf(editing, saved, start) : saved;
  const vdot = vdotFromSetup(settings.onboarding?.run ?? null)?.value ?? null;
  const warnings = preview
    ? raceWarnings(preview, vdot, preview.startDate ?? start, ENGINE_CONFIG.run)
    : [];

  async function save() {
    if (!editing) return;
    const race = raceOf(editing, saved, start!);
    await updateSettings((s) => ({ goals: { ...s.goals, race } }));
    setDraft(null);
    toast({ title: "Race goal saved" });
  }

  async function remove() {
    await updateSettings((s) => ({ goals: { ...s.goals, race: null } }));
    setDraft(null);
    toast({ title: "Race goal removed" });
  }

  return (
    <>
      <p className="text-sm text-fg-muted">
        {saved && !editing
          ? describe(saved)
          : "Plan back from race day: base, build and race-specific weeks, then a taper. Lifting and climbing deload with it. One race at a time."}
      </p>
      {warnings.length > 0 && (
        <ul aria-label="Race warnings" className="flex flex-col gap-1 text-sm">
          {warnings.map((w) => (
            <li key={w.code}>{w.text}</li>
          ))}
        </ul>
      )}
      {editing ? (
        <>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Race name
            <input
              className={`${input} min-h-tap`}
              value={editing.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          <ChipGroup
            type="single"
            label="Race distance"
            modality="run"
            options={[
              ...(Object.keys(STANDARD) as Standard[]).map((key) => ({
                value: key,
                label: STANDARD[key].label,
              })),
              { value: "custom", label: "Custom" },
            ]}
            value={editing.choice}
            onValueChange={(choice) => set({ choice: choice })}
          />
          {editing.choice === "custom" && (
            <Stepper
              label="Race distance"
              value={editing.custom}
              step={0.1}
              min={0.1}
              unit={editing.unit}
              onValueChange={(custom) => set({ custom })}
            />
          )}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Race date
            <input
              type="date"
              className={`${input} min-h-tap`}
              value={editing.date}
              min={start}
              onChange={(e) => set({ date: e.target.value })}
            />
          </label>
          <button
            type="button"
            className={`${toggle} self-start`}
            aria-pressed={!!editing.target}
            onClick={() =>
              set({
                target: editing.target
                  ? null
                  : { hours: 0, minutes: 0, seconds: 0 },
              })
            }
          >
            Add a target time
          </button>
          {editing.target && (
            <div className="grid grid-cols-3 gap-2">
              {(["hours", "minutes", "seconds"] as const).map((part) => (
                <Stepper
                  key={part}
                  label={`Target ${part}`}
                  value={editing.target![part]}
                  min={0}
                  max={part === "hours" ? undefined : 59}
                  onValueChange={(value) =>
                    set({ target: { ...editing.target!, [part]: value } })
                  }
                />
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${buttonBase} min-h-tap bg-accent text-bg`}
              disabled={
                !editing.date ||
                (editing.date < start &&
                  (editing.date !== saved?.date ||
                    raceOf(editing, saved, start).startDate !==
                      saved.startDate))
              }
              onClick={() => void save()}
            >
              Save race
            </button>
            <button
              type="button"
              className={`${button} min-h-tap`}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`${button} min-h-tap`}
            onClick={() =>
              setDraft(
                draftOf(
                  saved,
                  settings.distanceUnit,
                  addDays(start, 7 * 15 + 6),
                ),
              )
            }
          >
            {saved ? "Edit race" : "Add a race"}
          </button>
          {saved && (
            <button
              type="button"
              className={`${button} min-h-tap`}
              onClick={() => void remove()}
            >
              Remove race
            </button>
          )}
        </div>
      )}
    </>
  );
}
