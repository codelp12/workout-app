import {
  formatAmount,
  formatDuration,
  formatPace,
  type TrainingLoad,
  type WeekCompliance,
} from "@workout-app/engine";
import {
  addDays,
  MODALITIES,
  weekStartOf,
  type Modality,
  type WeekType,
} from "@workout-app/shared";
import { useCallback, useEffect, useId } from "react";
import { LastWeekClimbReview } from "../components/LastWeekClimbReview";
import { LastWeekLiftReview } from "../components/LastWeekLiftReview";
import { LoadWarnings } from "../components/LoadWarnings";
import { Loading, Skeleton } from "../components/Skeleton";
import { modalityStyles } from "../modality";
import {
  formatLongDate,
  formatShortDay,
  formatWeekRange,
} from "../plan/sessions";
import { useLocalDate } from "../plan/use-local-date";
import {
  readWeeklyReview,
  type ReviewSession,
  type WeeklyReview as WeeklyReviewData,
} from "../plan/weekly-review";
import { readSettings } from "../settings/settings";
import { markWeeklyReviewSeen } from "../settings/weekly-review-seen";
import { card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const SHOWN = ["lift", "run", "climb"] as const satisfies Modality[];

const WEEK_TYPE_LABELS: Record<WeekType, string> = {
  loading: "Loading week",
  deload: "Deload week",
  taper: "Taper week",
  test: "Test week",
};

function ThisWeek({
  weekType,
  deloadIn,
}: {
  weekType: WeekType | null;
  deloadIn: number | null;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-1`}>
      <h2 id={id} className="font-semibold">
        This week
      </h2>
      {weekType === null ? (
        <p className="text-fg-muted">This week isn't planned yet.</p>
      ) : (
        <p>{WEEK_TYPE_LABELS[weekType]}</p>
      )}
      {deloadIn !== null && deloadIn > 0 && (
        <p className="text-fg-muted">
          Next deload in {deloadIn} {deloadIn === 1 ? "week" : "weeks"}.
        </p>
      )}
    </section>
  );
}

function DoneVsPlanned({
  compliance,
  from,
}: {
  compliance: WeekCompliance;
  from: string | null;
}) {
  const id = useId();
  const total = SHOWN.reduce(
    (sum, m) => ({
      planned: sum.planned + compliance[m].planned,
      done: sum.done + compliance[m].done,
    }),
    { planned: 0, done: 0 },
  );
  // Dropped and extra sessions count across every modality — they're events,
  // not part of the "X of Y" rows, which show only lift, run and climb.
  const dropped = MODALITIES.reduce((sum, m) => sum + compliance[m].dropped, 0);
  const extra = MODALITIES.reduce((sum, m) => sum + compliance[m].extra, 0);
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Done vs planned
      </h2>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">
          Sessions done of planned last week
        </caption>
        <tbody>
          {SHOWN.map((m) => (
            <tr key={m}>
              <th
                scope="row"
                className={`font-medium ${modalityStyles[m].text}`}
              >
                {modalityStyles[m].label}
              </th>
              <td>
                {compliance[m].done} of {compliance[m].planned}
              </td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="font-medium">
              Total
            </th>
            <td>
              {total.done} of {total.planned}
            </td>
          </tr>
        </tbody>
      </table>
      {dropped > 0 && (
        <p className="text-sm text-fg-muted">
          {dropped} {dropped === 1 ? "session" : "sessions"} dropped from the
          plan.
        </p>
      )}
      {extra > 0 && (
        <p className="text-sm text-fg-muted">
          {extra} extra {extra === 1 ? "session" : "sessions"} not in the plan.
        </p>
      )}
      {from !== null && (
        <p className="text-sm text-fg-muted">
          Partial week: counted from {formatLongDate(from)}.
        </p>
      )}
    </section>
  );
}

function LoadSection({ load }: { load: TrainingLoad }) {
  const id = useId();
  const weeks = [...load.previous, load.week];
  const max = Math.max(...weeks.map((w) => w.total), 1);
  const before = load.previous[load.previous.length - 1];
  const rows = MODALITIES.filter(
    (m) => load.week.byModality[m] > 0 || (before?.byModality[m] ?? 0) > 0,
  );
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Training load
      </h2>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">
          Session load (RPE × minutes) for the last five weeks
        </caption>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.weekStart}>
              <th
                scope="row"
                className="whitespace-nowrap pr-3 text-sm font-medium"
              >
                {formatWeekRange(week.weekStart)}
              </th>
              <td className="pr-3">{Math.round(week.total)}</td>
              <td className="w-full">
                <div
                  aria-hidden="true"
                  className="h-2 w-full rounded bg-surface-raised"
                >
                  <div
                    className="h-2 rounded bg-accent"
                    style={{
                      width: `${Math.round((week.total / max) * 100)}%`,
                    }}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">
          Load by modality, the week before and last week
        </caption>
        <thead className="text-sm text-fg-muted">
          <tr>
            <th scope="col" className="font-normal">
              <span className="sr-only">Modality</span>
            </th>
            <th scope="col" className="font-normal">
              Week before
            </th>
            <th scope="col" className="font-normal">
              Last week
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m}>
              <th
                scope="row"
                className={`font-medium ${modalityStyles[m].text}`}
              >
                {modalityStyles[m].label}
              </th>
              <td>{Math.round(before?.byModality[m] ?? 0)}</td>
              <td>{Math.round(load.week.byModality[m])}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="font-medium">
              Total
            </th>
            <td>{Math.round(before?.total ?? 0)}</td>
            <td>{Math.round(load.week.total)}</td>
          </tr>
        </tbody>
      </table>
      <p className="text-sm text-fg-muted">
        {load.average === null
          ? "Needs a few more weeks of history for a 4-week average."
          : `4-week average: ${Math.round(load.average)}.`}
      </p>
      <LoadWarnings warnings={load.warnings} />
      <p className="text-sm text-fg-muted">Load is session RPE × minutes.</p>
    </section>
  );
}

function UpcomingSessions({
  sessions,
  empty,
}: {
  sessions: ReviewSession[];
  empty: string;
}) {
  if (sessions.length === 0) {
    return <p className="text-sm text-fg-muted">{empty}</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {sessions.map((session) => (
        <li
          key={session.sessionId}
          className="flex flex-col gap-1 border-t border-border pt-3 first:border-0 first:pt-0"
        >
          <p className="font-medium">
            {formatShortDay(session.date)} · {session.title}
          </p>
          {session.status === "skipped" ? (
            <p className="text-sm text-fg-muted">Skipped</p>
          ) : session.status === "done" ? (
            <p className="text-sm text-fg-muted">Done</p>
          ) : (
            session.summary !== "" && (
              <p className="text-sm text-fg-muted tabular-nums">
                {session.summary}
              </p>
            )
          )}
          {session.reasons.length > 0 && (
            <ul className="list-disc pl-5 text-sm text-fg-muted">
              {session.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function Running({ review }: { review: WeeklyReviewData }) {
  const id = useId();
  const { run } = review;
  const pace = (seconds: number | null) =>
    seconds === null ? "—" : `${formatPace(seconds)}/${run.unit}`;
  const rows = [
    {
      label: "Runs",
      before: `${run.before.runs}`,
      last: `${run.last.runs}`,
    },
    {
      label: "Distance",
      before: formatAmount(run.before.distance, run.unit),
      last: formatAmount(run.last.distance, run.unit),
    },
    {
      label: "Time",
      before: run.before.runs === 0 ? "—" : formatDuration(run.before.seconds),
      last: run.last.runs === 0 ? "—" : formatDuration(run.last.seconds),
    },
    {
      label: "Avg pace",
      before: pace(run.before.paceSecPerUnit),
      last: pace(run.last.paceSecPerUnit),
    },
    {
      label: "VDOT",
      before: run.vdotBefore?.value.toFixed(1) ?? "—",
      last: run.vdotAfter?.value.toFixed(1) ?? "—",
    },
  ];
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        Running
      </h2>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">
          Running totals, the week before and last week
        </caption>
        <thead className="text-sm text-fg-muted">
          <tr>
            <th scope="col" className="font-normal">
              <span className="sr-only">Total</span>
            </th>
            <th scope="col" className="font-normal">
              Week before
            </th>
            <th scope="col" className="font-normal">
              Last week
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row" className="font-medium">
                {row.label}
              </th>
              <td>{row.before}</td>
              <td>{row.last}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(run.last.crossTrainSeconds > 0 || run.before.crossTrainSeconds > 0) && (
        <p className="text-sm text-fg-muted">
          Cross-training: {formatDuration(run.last.crossTrainSeconds)} last
          week, {formatDuration(run.before.crossTrainSeconds)} the week before.
        </p>
      )}
      {(run.plannedLast !== null || run.plannedThis !== null) && (
        <p className="text-sm text-fg-muted">
          Planned distance:{" "}
          {run.plannedLast === null
            ? "—"
            : formatAmount(run.plannedLast, run.unit)}{" "}
          last week,{" "}
          {run.plannedThis === null
            ? "—"
            : formatAmount(run.plannedThis, run.unit)}{" "}
          this week.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">This week's runs</h3>
        <UpcomingSessions
          sessions={review.thisWeekRuns}
          empty="No runs planned this week."
        />
      </div>
    </section>
  );
}

function Climbing({ review }: { review: WeeklyReviewData }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        This week's climbing
      </h2>
      <UpcomingSessions
        sessions={review.thisWeekClimbs}
        empty="No climbs planned this week."
      />
    </section>
  );
}

/** The weekly review (SPEC §5.5): last week versus the week before, per
 * modality, plus compliance, load and the next deload. Reads IndexedDB only,
 * so it works offline. */
export function WeeklyReview() {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  const weekStart = today ? weekStartOf(today) : null;
  // Opening the review counts as seeing it for this rollover.
  useEffect(() => {
    if (weekStart) markWeeklyReviewSeen(weekStart);
  }, [weekStart]);
  const query = useCallback(
    () =>
      weekStart === null
        ? Promise.resolve(undefined)
        : readWeeklyReview(weekStart),
    [weekStart],
  );
  const review = useLiveQuery(query, undefined);
  return (
    <Screen title="Weekly review">
      {weekStart && (
        <p className="-mt-2 text-fg-muted">
          {formatWeekRange(addDays(weekStart, -7))}
        </p>
      )}
      {review === undefined || weekStart === null ? (
        <Loading label="Loading the weekly review">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </Loading>
      ) : (
        <>
          <ThisWeek weekType={review.weekType} deloadIn={review.deloadIn} />
          <DoneVsPlanned compliance={review.compliance} from={review.from} />
          <LoadSection load={review.load} />
          <LastWeekLiftReview weekStart={weekStart} />
          <Running review={review} />
          <LastWeekClimbReview weekStart={weekStart} />
          <Climbing review={review} />
        </>
      )}
    </Screen>
  );
}
