import type { Ascent, ClimbDiscipline } from "@workout-app/shared";
import { isSend, plural, pyramid } from "../players/climb-log";
import { card } from "../ui";

/** Sends per grade as bars, with totals and the hardest send. */
export function Pyramid({
  ascents,
  discipline,
  title = "Pyramid",
  emptyText = "Your sends show up here.",
}: {
  ascents: readonly Ascent[];
  discipline: ClimbDiscipline;
  title?: string;
  /** What to say when there are no sends to show. */
  emptyText?: string;
}) {
  const rows = pyramid(ascents, discipline);
  const most = Math.max(1, ...rows.map((r) => r.sends));
  const sends = ascents.filter((a) => isSend(a.style)).length;
  const tries = ascents.reduce((sum, a) => sum + a.attempts, 0);
  return (
    <section aria-label={title} className={`${card} flex flex-col gap-2`}>
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-fg-muted">{emptyText}</p>
      ) : (
        <>
          <ol className="flex flex-col gap-1">
            {rows.map((row) => (
              <li
                key={row.grade}
                aria-label={`${row.grade}: ${plural(row.sends, "send")}`}
                className="flex items-center gap-2 tabular-nums"
              >
                <span className="w-12 shrink-0">{row.grade}</span>
                <span className="flex flex-1 justify-center">
                  <span
                    aria-hidden="true"
                    className="block h-4 rounded bg-climb"
                    style={{
                      width: row.sends ? `${(row.sends / most) * 100}%` : 0,
                    }}
                  />
                </span>
                <span className="w-6 shrink-0 text-right">{row.sends}</span>
              </li>
            ))}
          </ol>
          <p className="text-fg-muted tabular-nums">
            {plural(sends, "send")} · {plural(tries, "attempt")} · hardest{" "}
            {rows[0]!.grade}
          </p>
        </>
      )}
    </section>
  );
}
