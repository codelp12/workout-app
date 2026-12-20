import {
  ENGINE_CONFIG,
  formatStressTag,
  toWeightUnit,
  type Readiness,
} from "@workout-app/engine";
import {
  SORENESS_REGIONS,
  STRESS_TAGS,
  type PainFlagEntry,
  type ReadinessCheckin,
  type ReadinessSoreness,
  type SorenessRegion,
  type StressTag,
  type WeightUnit,
} from "@workout-app/shared";
import { useId, useState } from "react";
import { BottomSheet } from "../components/BottomSheet";
import { button, buttonBase, card, input, toggle } from "../ui";
import {
  recordSuggestionAction,
  saveReadinessCheckin,
  type TodayReadiness,
} from "./readiness";

const RATINGS_1_TO_5 = [1, 2, 3, 4, 5] as const;
const SORENESS_LEVELS = [
  { value: 0, label: "None" },
  { value: 1, label: "Mild" },
  { value: 2, label: "Mod" },
  { value: 3, label: "High" },
] as const;

const SORENESS_LABELS: Record<SorenessRegion, string> = {
  legs: "Legs",
  upperPush: "Upper push",
  upperPull: "Upper pull",
  forearmsFingers: "Forearms / fingers",
};

const READINESS_STYLES: Record<Readiness, { label: string; pill: string }> = {
  green: { label: "Green", pill: "bg-climb/20 text-climb" },
  yellow: { label: "Yellow", pill: "bg-warning/20 text-warning" },
  red: { label: "Red", pill: "bg-danger/20 text-danger" },
};

const DEFAULT_SORENESS: ReadinessSoreness = {
  legs: 0,
  upperPush: 0,
  upperPull: 0,
  forearmsFingers: 0,
};

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0]!.toUpperCase() + text.slice(1);
}

type FormState = {
  date: string;
  sleep: number;
  energy: number;
  soreness: ReadinessSoreness;
  motivation: number | null;
  painFlags: PainFlagEntry[];
  restingHr: string;
  hrv: string;
  bodyweight: string;
  bodyweightUnit: WeightUnit;
};

function formatBodyweightInput(
  checkin: ReadinessCheckin,
  targetUnit: WeightUnit,
): string {
  if (checkin.bodyweight === null) return "";
  if (checkin.bodyweight.unit === targetUnit) {
    return String(checkin.bodyweight.value);
  }
  const converted = toWeightUnit(checkin.bodyweight, targetUnit);
  return String(Math.round(converted * 10) / 10);
}

function initialForm(
  date: string,
  checkin: ReadinessCheckin | null,
  weightUnit: WeightUnit,
): FormState {
  if (!checkin) {
    return {
      date,
      sleep: 3,
      energy: 3,
      soreness: { ...DEFAULT_SORENESS },
      motivation: null,
      painFlags: [],
      restingHr: "",
      hrv: "",
      bodyweight: "",
      bodyweightUnit: weightUnit,
    };
  }
  return {
    date,
    sleep: checkin.sleep,
    energy: checkin.energy,
    soreness: { ...checkin.soreness },
    motivation: checkin.motivation,
    painFlags: checkin.painFlags.map((f) => ({ ...f })),
    restingHr: checkin.restingHr !== null ? String(checkin.restingHr) : "",
    hrv: checkin.hrv !== null ? String(checkin.hrv) : "",
    bodyweight: formatBodyweightInput(checkin, weightUnit),
    bodyweightUnit: weightUnit,
  };
}

function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parsePositiveNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function RatingRow({
  label,
  value,
  optional = false,
  onChange,
}: {
  label: string;
  value: number | null;
  optional?: boolean;
  onChange: (next: number | null) => void;
}) {
  const groupId = useId();
  return (
    <div
      className="flex flex-col gap-1.5"
      role="group"
      aria-labelledby={groupId}
    >
      <div className="flex items-baseline justify-between">
        <span id={groupId} className="text-sm font-medium">
          {label}
        </span>
        {optional && (
          <span className="text-xs text-fg-muted">Optional (tap to clear)</span>
        )}
      </div>
      <div className="grid grid-cols-5 gap-2">
        {RATINGS_1_TO_5.map((n) => {
          const selected = value === n;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={selected}
              aria-label={`${label} ${n} of 5`}
              className={`${toggle} px-0 tabular-nums`}
              onClick={() => onChange(optional && selected ? null : n)}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReadinessCard({
  date,
  data,
  weightUnit,
}: {
  date: string;
  data: TodayReadiness;
  weightUnit: WeightUnit;
}) {
  const headingId = useId();
  const painRegionId = useId();
  const painSeverityId = useId();
  const hrId = useId();
  const hrvId = useId();
  const bwId = useId();

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<FormState>(() =>
    initialForm(date, data.checkin, weightUnit),
  );
  const [newRegion, setNewRegion] = useState<StressTag>("knee");
  const [newSeverity, setNewSeverity] = useState<number>(3);

  const openSheet = () => {
    setForm(initialForm(date, data.checkin, weightUnit));
    setOpen(true);
  };

  const addPainFlag = () => {
    setForm((prev) => {
      const rest = prev.painFlags.filter((f) => f.region !== newRegion);
      return {
        ...prev,
        painFlags: [...rest, { region: newRegion, severity: newSeverity }],
      };
    });
  };

  const removePainFlag = (region: StressTag) => {
    setForm((prev) => ({
      ...prev,
      painFlags: prev.painFlags.filter((f) => f.region !== region),
    }));
  };

  const submit = async () => {
    setSaving(true);
    try {
      const bw = parsePositiveNumber(form.bodyweight);
      await saveReadinessCheckin({
        date: form.date,
        sleep: form.sleep,
        energy: form.energy,
        soreness: form.soreness,
        motivation: form.motivation,
        painFlags: form.painFlags,
        restingHr: parsePositiveInt(form.restingHr),
        hrv: parsePositiveNumber(form.hrv),
        bodyweight:
          bw !== null ? { value: bw, unit: form.bodyweightUnit } : null,
      });
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const { checkin, assessment } = data;
  const style = assessment
    ? READINESS_STYLES[assessment.effectiveReadiness]
    : null;

  return (
    <section
      aria-labelledby={headingId}
      className={`${card} flex flex-col gap-3`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h2 id={headingId} className="font-semibold">
              Readiness check-in
            </h2>
            {style && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${style.pill}`}
              >
                {style.label}
              </span>
            )}
          </div>
          {!checkin || !assessment ? (
            <p className="text-sm text-fg-muted">
              30 seconds · sleep, energy, soreness and pain
            </p>
          ) : (
            <p className="text-sm text-fg-muted tabular-nums">
              Sleep {checkin.sleep}/5 · Energy {checkin.energy}/5
              {assessment.baselineReady && assessment.composite !== null
                ? ` · Score ${assessment.composite >= 0 ? "+" : ""}${assessment.composite.toFixed(2)}`
                : ` · Baseline ${assessment.baselineDays}/${ENGINE_CONFIG.readiness.minBaselineDays} days`}
            </p>
          )}
        </div>
        <button type="button" className={button} onClick={openSheet}>
          {checkin ? "Edit" : "Check in"}
        </button>
      </div>

      {checkin && checkin.painFlags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {checkin.painFlags.map((flag) => (
            <span
              key={flag.region}
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${
                flag.severity >= ENGINE_CONFIG.readiness.severePainFrom
                  ? "bg-danger/20 text-danger"
                  : "bg-warning/20 text-warning"
              }`}
            >
              {capitalize(formatStressTag(flag.region))} {flag.severity}/10
            </span>
          ))}
        </div>
      )}

      {checkin && assessment && assessment.suggestions.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border/60 pt-2">
          <ul className="flex flex-col gap-1 text-sm text-fg-muted">
            {assessment.suggestions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {assessment.hasActionableSuggestion && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {checkin.suggestionAction === null ? (
                <>
                  <button
                    type="button"
                    className={`${buttonBase} min-h-tap bg-accent text-bg`}
                    onClick={() =>
                      void recordSuggestionAction(date, "accepted")
                    }
                  >
                    Accept adjustments
                  </button>
                  <button
                    type="button"
                    className={button}
                    onClick={() =>
                      void recordSuggestionAction(date, "overridden")
                    }
                  >
                    Train as planned
                  </button>
                </>
              ) : (
                <>
                  <span className="text-sm font-medium text-fg">
                    {checkin.suggestionAction === "accepted"
                      ? "Adjustments accepted"
                      : "Overridden — training as planned"}
                  </span>
                  <button
                    type="button"
                    className="min-h-tap px-2 text-sm text-fg-muted underline"
                    onClick={() =>
                      void recordSuggestionAction(
                        date,
                        checkin.suggestionAction === "accepted"
                          ? "overridden"
                          : "accepted",
                      )
                    }
                  >
                    {checkin.suggestionAction === "accepted"
                      ? "Train as planned instead"
                      : "Accept adjustments instead"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <BottomSheet
        title="Daily check-in"
        description="Log sleep, energy, soreness and any pain flags."
        open={open}
        onOpenChange={setOpen}
      >
        <div className="flex flex-col gap-4">
          <RatingRow
            label="Sleep"
            value={form.sleep}
            onChange={(next) => {
              if (next !== null) setForm((prev) => ({ ...prev, sleep: next }));
            }}
          />
          <RatingRow
            label="Energy"
            value={form.energy}
            onChange={(next) => {
              if (next !== null) setForm((prev) => ({ ...prev, energy: next }));
            }}
          />

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Soreness (0–3)</span>
            {SORENESS_REGIONS.map((region) => (
              <div key={region} className="flex flex-col gap-1">
                <span className="text-xs text-fg-muted">
                  {SORENESS_LABELS[region]}
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {SORENESS_LEVELS.map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={form.soreness[region] === value}
                      aria-label={`${SORENESS_LABELS[region]} soreness ${label}`}
                      className={`${toggle} px-1 text-sm`}
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          soreness: { ...prev.soreness, [region]: value },
                        }))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <RatingRow
            label="Motivation"
            value={form.motivation}
            optional
            onChange={(next) =>
              setForm((prev) => ({ ...prev, motivation: next }))
            }
          />

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Pain flags (0–10)</span>
            {form.painFlags.length > 0 && (
              <ul className="flex flex-col gap-1.5">
                {form.painFlags.map((flag) => (
                  <li
                    key={flag.region}
                    className="flex items-center justify-between rounded-lg bg-surface-raised px-3 py-1.5 text-sm"
                  >
                    <span className="tabular-nums">
                      {capitalize(formatStressTag(flag.region))} ·{" "}
                      {flag.severity}/10
                    </span>
                    <button
                      type="button"
                      className="min-h-tap px-2 text-fg-muted"
                      aria-label={`Remove ${formatStressTag(flag.region)} pain flag`}
                      onClick={() => removePainFlag(flag.region)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                <span>Region</span>
                <select
                  id={painRegionId}
                  aria-label="Pain region"
                  className={input}
                  value={newRegion}
                  onChange={(e) => setNewRegion(e.target.value as StressTag)}
                >
                  {STRESS_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {capitalize(formatStressTag(tag))}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                <span>Severity</span>
                <select
                  id={painSeverityId}
                  aria-label="Pain severity"
                  className={`${input} tabular-nums`}
                  value={newSeverity}
                  onChange={(e) => setNewSeverity(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}/10
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={button} onClick={addPainFlag}>
                Add flag
              </button>
            </div>
          </div>

          <details className="rounded-lg border border-border/60 p-3">
            <summary className="cursor-pointer text-sm font-medium text-fg-muted">
              Optional metrics (HR, HRV, weight)
            </summary>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                <span>Resting HR</span>
                <input
                  id={hrId}
                  type="number"
                  inputMode="numeric"
                  min={20}
                  max={220}
                  placeholder="bpm"
                  className={input}
                  value={form.restingHr}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, restingHr: e.target.value }))
                  }
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                <span>HRV</span>
                <input
                  id={hrvId}
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step="any"
                  placeholder="ms"
                  className={input}
                  value={form.hrv}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, hrv: e.target.value }))
                  }
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                <span>Weight ({form.bodyweightUnit})</span>
                <input
                  id={bwId}
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step="any"
                  placeholder={form.bodyweightUnit}
                  className={input}
                  value={form.bodyweight}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, bodyweight: e.target.value }))
                  }
                />
              </label>
            </div>
          </details>

          <button
            type="button"
            disabled={saving}
            className={`${buttonBase} min-h-tap w-full bg-accent text-bg`}
            onClick={() => void submit()}
          >
            {saving ? "Saving…" : "Save check-in"}
          </button>
        </div>
      </BottomSheet>
    </section>
  );
}
