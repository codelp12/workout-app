import { addDays, weekStartOf } from "@workout-app/shared";

/**
 * `count` Mondays, oldest first, ending with the current week, trimmed to the
 * week of `firstDate` at the earliest. Empty when there is no first date.
 */
export function recentWeeks(
  today: string,
  firstDate: string | null,
  count = 12,
): string[] {
  if (firstDate === null) return [];
  const thisWeek = weekStartOf(today);
  const first = weekStartOf(firstDate);
  return Array.from({ length: count }, (_, i) =>
    addDays(thisWeek, -7 * (count - 1 - i)),
  ).filter((week) => week >= first);
}
