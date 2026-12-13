import { useState } from "react";
import { BottomSheet } from "../components/BottomSheet";
import { combineLifts } from "../plan/combine";
import type { SessionView } from "../plan/sessions";
import { localDb, syncSoon } from "../sync";
import { button, buttonBase } from "../ui";

export function CombineWorkouts({ view }: { view: SessionView }) {
  const candidates = view.combineCandidates;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const selectedCandidates = candidates.filter((candidate) =>
    selected.includes(candidate.id),
  );
  async function combine() {
    setSaving(true);
    try {
      if (
        await combineLifts(
          localDb,
          view.session.id,
          selectedCandidates.map((candidate) => candidate.id),
        )
      ) {
        syncSoon();
        setOpen(false);
      } else {
        setUnavailable(true);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      title="Combine workouts?"
      description="Finishing it will count toward every planned lift."
      open={open}
      onOpenChange={(next) => {
        if (!next) setUnavailable(false);
        else setSelected(candidates.map((candidate) => candidate.id));
        setOpen(next);
      }}
      trigger={
        <button type="button" className={`${button} min-h-tap`}>
          Combine workouts
        </button>
      }
    >
      {unavailable && (
        <p role="status">These workouts can no longer be combined.</p>
      )}
      <fieldset className="space-y-2">
        <legend className="font-medium">Other planned lifts</legend>
        {candidates.map((candidate) => (
          <label
            key={candidate.id}
            className="flex min-h-tap items-center gap-3"
          >
            <input
              type="checkbox"
              checked={selected.includes(candidate.id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((current) =>
                  checked
                    ? [...current, candidate.id]
                    : current.filter((id) => id !== candidate.id),
                );
              }}
            />
            <span>{candidate.title}</span>
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        className={`${buttonBase} min-h-tap bg-lift text-bg`}
        disabled={saving || unavailable || selectedCandidates.length === 0}
        onClick={() => void combine()}
      >
        Combine {selectedCandidates.length + 1} workouts
      </button>
    </BottomSheet>
  );
}
