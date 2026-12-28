/** "Nov 9"; "Nov 9, 2025" when the date isn't in `today`'s year. */
export function recordDate(date: string, today: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Nov 9" — column labels and table rows for a week's Monday. */
export const weekLabel = (week: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${week}T00:00:00Z`));
