import { useId, useRef, useState, type KeyboardEvent } from "react";

type LoadPickerProps = {
  /** Visible label, also used to name the buttons ("Increase Weight"). */
  label: string;
  value: number;
  /** The loads − and + step through, lightest first; a typed value needn't be one. */
  options: readonly number[];
  unit: string;
  /** Snaps a typed load to one the equipment can make; null keeps the value at focus. */
  snap: (load: number) => number | null;
  onValueChange: (value: number) => void;
};

const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/**
 * A weight that can only be one the equipment makes: − and + step through
 * `options`, and the number is a field to type into. Typing snaps to the
 * nearest loadable weight on every change, so "Log set" uses it even if the
 * blur never fires; blur or Enter closes the draft, Escape restores the
 * weight the field was focused on (SPEC §6.3).
 */
export function LoadPicker({
  label,
  value,
  options,
  unit,
  snap,
  onValueChange,
}: LoadPickerProps) {
  const labelId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  /** The value the field was focused on, for Escape and unsnappable input. */
  const original = useRef(value);
  const lighter = options
    .filter((option) => option < value && !same(option, value))
    .at(-1);
  const heavier = options.find(
    (option) => option > value && !same(option, value),
  );

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      setDraft(null);
    } else if (event.key === "Escape") {
      onValueChange(original.current);
      setDraft(null);
    } else {
      return;
    }
    event.preventDefault();
  }

  const buttonClass =
    "min-w-tap rounded-lg bg-surface-raised text-2xl leading-none text-fg active:opacity-80 disabled:opacity-40";

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
      <span id={labelId} className="text-sm text-fg-muted">
        {label}
      </span>
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          className={buttonClass}
          aria-label={`Decrease ${label}`}
          disabled={lighter === undefined}
          onClick={() => lighter !== undefined && onValueChange(lighter)}
        >
          −
        </button>
        <div className="flex min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-border bg-surface px-2">
          <input
            type="text"
            role="spinbutton"
            inputMode="decimal"
            aria-labelledby={labelId}
            aria-valuenow={value}
            aria-valuetext={`${value} ${unit}`}
            className="w-full min-w-0 bg-transparent text-center text-2xl font-semibold text-fg outline-none"
            value={draft ?? String(value)}
            onFocus={(event) => {
              original.current = value;
              event.currentTarget.select();
            }}
            onChange={(event) => {
              const text = event.currentTarget.value;
              setDraft(text);
              const parsed = Number(text.trim().replace(",", "."));
              onValueChange(
                text.trim() !== "" && Number.isFinite(parsed) && parsed >= 0
                  ? (snap(parsed) ?? original.current)
                  : original.current,
              );
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={onKeyDown}
          />
          <span aria-hidden="true" className="text-fg-muted">
            {unit}
          </span>
        </div>
        <button
          type="button"
          className={buttonClass}
          aria-label={`Increase ${label}`}
          disabled={heavier === undefined}
          onClick={() => heavier !== undefined && onValueChange(heavier)}
        >
          +
        </button>
      </div>
    </div>
  );
}
