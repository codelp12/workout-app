/**
 * free-exercise-db ids whose "reps" are seconds held; rep-target caps do not
 * apply to them (SPEC §5.1).
 */
const TIMED_HOLDS = new Set(["Plank", "Side_Bridge", "Kneeling_Hip_Flexor"]);

export const isTimedHold = (
  exercise: { sourceId?: string | null } | null,
): boolean => exercise?.sourceId != null && TIMED_HOLDS.has(exercise.sourceId);
