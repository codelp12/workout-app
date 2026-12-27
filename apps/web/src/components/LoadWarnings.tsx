import type { LoadWarning } from "@workout-app/engine";

/**
 * Soft training-load warnings (SPEC §5.5): a raised surface, not an alert —
 * acute:chronic ratios are contested as injury predictors, so these only ever
 * say "worth a look".
 */
export function LoadWarnings({
  warnings,
}: {
  warnings: readonly LoadWarning[];
}) {
  if (warnings.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-3">
      <ul className="list-disc pl-5 text-sm">
        {warnings.map((warning) => (
          <li key={warning.code}>{warning.text}</li>
        ))}
      </ul>
      <p className="text-sm text-fg-muted">
        A heads-up, not an injury prediction.
      </p>
    </div>
  );
}
