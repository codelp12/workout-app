import type { ClimbReview } from "@workout-app/engine";
import { useCallback, useId } from "react";
import { readWeeklyClimbReview } from "../plan/climb-review";
import { card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Skeleton } from "./Skeleton";

const CLIMB_SCALE_LABELS = {
  boulder: "Bouldering (V-scale)",
  route: "Routes (YDS)",
} as const;

/** Last week's climbing (SPEC §5.5): sessions done, send pyramid, hardest
 * sends, grade movement and project progress per discipline. */
export function LastWeekClimbReview({ weekStart }: { weekStart: string }) {
  const id = useId();
  const query = useCallback(
    () => readWeeklyClimbReview(weekStart),
    [weekStart],
  );
  const review = useLiveQuery<ClimbReview | undefined>(query, undefined);
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        Last week's climbing
      </h2>
      {review ? (
        <>
          <p className="text-sm">
            Sessions: {review.sessions.done} of {review.sessions.planned}{" "}
            planned.
          </p>
          {review.scales.length === 0 ? (
            <p className="text-fg-muted">No climbing logged last week.</p>
          ) : (
            review.scales.map((scale) => (
              <section
                key={scale.discipline}
                className="flex flex-col gap-2 border-t border-border pt-3 first:border-0 first:pt-0"
              >
                <h3 className="font-medium">
                  {CLIMB_SCALE_LABELS[scale.discipline]}
                </h3>
                <p className="text-sm">
                  {scale.sends.last} {scale.sends.last === 1 ? "send" : "sends"}{" "}
                  ({scale.sends.before} the week before), hardest{" "}
                  {scale.hardest.last ?? "—"} ({scale.hardest.before ?? "—"})
                </p>
                {scale.pyramid.length > 0 ? (
                  <table
                    aria-label={`${CLIMB_SCALE_LABELS[scale.discipline]} send pyramid`}
                    className="w-full text-sm"
                  >
                    <thead className="text-left text-fg-muted">
                      <tr>
                        <th scope="col">Grade</th>
                        <th scope="col">Last week</th>
                        <th scope="col">Week before</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {scale.pyramid.map((row) => (
                        <tr key={row.grade}>
                          <th scope="row" className="text-left font-medium">
                            {row.grade}
                          </th>
                          <td>{row.last}</td>
                          <td>{row.before}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-fg-muted">
                    No sends in either week.
                  </p>
                )}
                <p className="text-sm">
                  Limit: {scale.limit.before ?? "—"} →{" "}
                  {scale.limit.after ?? "—"}. {scale.limit.reason}
                </p>
                <p className="text-sm">
                  Volume: {scale.volume.before ?? "—"} →{" "}
                  {scale.volume.after ?? "—"}. {scale.volume.reason}
                </p>
                <p className="text-sm">
                  Hard attempts: {scale.hardAttempts.last} (
                  {scale.hardAttempts.before} the week before).
                </p>
                {scale.projects.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <h4 className="text-sm font-medium">Projects</h4>
                    <ul className="flex flex-col gap-1 text-sm">
                      {scale.projects.map((project) => (
                        <li key={project.id}>
                          {project.name} {project.grade}: {project.attempts}{" "}
                          {project.attempts === 1 ? "attempt" : "attempts"} over{" "}
                          {project.sessions}{" "}
                          {project.sessions === 1 ? "session" : "sessions"},{" "}
                          {project.sent ? "sent" : "not sent"}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            ))
          )}
        </>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
    </section>
  );
}
