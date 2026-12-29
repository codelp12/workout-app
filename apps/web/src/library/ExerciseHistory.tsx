import type { Exercise } from "@workout-app/shared";
import { useCallback, useId, useState } from "react";
import { Link } from "react-router";
import { Loading, Skeleton } from "../components/Skeleton";
import { readExerciseHistory, type ExerciseSession } from "../history/history";
import { useLocalDate } from "../plan/use-local-date";
import { plural } from "../players/climb-log";
import {
  describeSet,
  implementOf,
  isBodyweight,
  isTimedHold,
  loadBasis,
} from "../players/lift-log";
import { recordDate } from "../progress/dates";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import { button, card, rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";

/** How many sessions the list opens with and adds per tap. */
const PAGE = 10;

function SessionRow({
  session,
  exercise,
  today,
}: {
  session: ExerciseSession;
  exercise: Exercise;
  today: string;
}) {
  const { log, title, sets, warmups } = session;
  const date = recordDate(log.localDate, today);
  const bodyweight = isBodyweight(exercise);
  const timed = isTimedHold(exercise);
  const describe = (set: (typeof sets)[number]) =>
    describeSet(set, bodyweight, timed);
  return (
    <li className="flex flex-col gap-1">
      <Link to={`/log/${log.id}`} className={rowButton}>
        <span className="flex items-baseline gap-2">
          {title}
          {log.endedAt === null && (
            <span className="rounded-full bg-surface px-2 text-sm font-normal text-fg">
              Not finished
            </span>
          )}
        </span>
        <span className="shrink-0 pl-2 text-fg-muted">{date}</span>
      </Link>
      <ol
        aria-label={`Sets on ${date}`}
        className="flex flex-col gap-1 pl-4 tabular-nums"
      >
        {warmups.map((set) => (
          <li key={set.id} className="flex justify-between text-fg-muted">
            <span>Warm-up</span>
            <span>{describe(set)}</span>
          </li>
        ))}
        {sets.map((set) => (
          <li key={set.id} className="flex justify-between">
            <span className="text-fg-muted">Set {set.index + 1}</span>
            <span>{describe(set)}</span>
          </li>
        ))}
      </ol>
    </li>
  );
}

/** Sessions that logged this exercise, newest first (SPEC §6.8). */
export function ExerciseHistory({ exercise }: { exercise: Exercise }) {
  const id = useId();
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  const query = useCallback(
    () => readExerciseHistory(localDb, exercise.id),
    [exercise.id],
  );
  const sessions = useLiveQuery<ExerciseSession[] | undefined>(
    query,
    undefined,
  );
  const [shown, setShown] = useState(PAGE);

  if (sessions === undefined || today === null) {
    return (
      <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
        <h2 id={id} className="font-semibold">
          History
        </h2>
        <Loading label="Loading your history with this exercise">
          <Skeleton className="h-20 w-full" />
        </Loading>
      </section>
    );
  }

  const basis = loadBasis(implementOf(exercise));
  const visible = sessions.slice(0, shown);
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        History
      </h2>
      {sessions.length === 0 ? (
        <p className="text-fg-muted">You haven't logged this exercise yet.</p>
      ) : (
        <>
          <p className="text-sm text-fg-muted">
            {plural(sessions.length, "session")}
            {basis ? ` · Loads are ${basis}.` : ""}
          </p>
          <ol className="flex flex-col gap-3">
            {visible.map((session) => (
              <SessionRow
                key={session.log.id}
                session={session}
                exercise={exercise}
                today={today}
              />
            ))}
          </ol>
          {visible.length < sessions.length && (
            <button
              type="button"
              className={`${button} min-h-tap`}
              onClick={() => setShown((n) => n + PAGE)}
            >
              Show older sessions
            </button>
          )}
        </>
      )}
    </section>
  );
}
