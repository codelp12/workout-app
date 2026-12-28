import { formatAmount } from "@workout-app/engine";
import { useCallback, useId, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ColumnChart } from "../components/ColumnChart";
import { LineChart } from "../components/LineChart";
import { Loading, Skeleton } from "../components/Skeleton";
import { vocabLabel } from "../library/filter";
import { useLocalDate } from "../plan/use-local-date";
import { describeSet, implementOf, loadBasis } from "../players/lift-log";
import {
  readLiftingProgress,
  type LiftProgress,
  type LiftingProgress,
} from "../progress/lifting";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import { card, input, rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";

type Shown = "all" | "lift" | "run" | "climb";

const round1 = (value: number) => Math.round(value * 10) / 10;

/** "Nov 9"; "Nov 9, 2025" when the date isn't in `today`'s year. */
function recordDate(date: string, today: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Nov 9" — column labels and table rows for a week's Monday. */
const weekLabel = (week: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${week}T00:00:00Z`));

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-sm">
      <span className="text-fg-muted">{label}</span>
      <select
        id={id}
        className={`${input} min-h-tap`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Estimate({
  lift,
  unit,
  today,
}: {
  lift: LiftProgress;
  unit: LiftingProgress["unit"];
  today: string;
}) {
  const basis = loadBasis(implementOf(lift.exercise));
  const points = lift.e1rm;
  const latest = points.at(-1);
  const format = (value: number) => formatAmount(round1(value), unit);
  return (
    <>
      <p className="text-sm text-fg-muted">
        The estimate your targets are built from
        {basis ? ` (${basis})` : ""}.
      </p>
      {latest === undefined ? (
        <p className="text-fg-muted">
          {lift.timed
            ? "No 1RM estimate for timed holds."
            : lift.bodyweight
              ? "No 1RM estimate for bodyweight moves."
              : "No estimate yet. Log a loaded set of 12 reps or fewer."}
        </p>
      ) : (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xl font-semibold">
              {format(latest.value)}
            </span>
            {points.length > 1 && (
              <span className="text-sm text-fg-muted">
                {round1(latest.value - points[0]!.value) === 0
                  ? `No change since ${recordDate(points[0]!.date, today)}`
                  : `${
                      latest.value > points[0]!.value ? "Up" : "Down"
                    } ${format(Math.abs(latest.value - points[0]!.value))} since ${recordDate(points[0]!.date, today)}`}
              </span>
            )}
          </p>
          <LineChart
            label={`Estimated 1RM, ${lift.name}`}
            data={points}
            formatValue={format}
            valueHeader="Estimated 1RM"
            className="text-lift"
          />
        </>
      )}
    </>
  );
}

function Records({
  lift,
  unit,
  today,
}: {
  lift: LiftProgress;
  unit: LiftingProgress["unit"];
  today: string;
}) {
  const describe = (set: Parameters<typeof describeSet>[0]) =>
    describeSet(set, lift.bodyweight, lift.timed);
  return (
    <>
      {lift.bestSet && (
        <p className="text-sm">
          Best set: {describe({ ...lift.bestSet, rir: null })} on{" "}
          {recordDate(lift.bestSet.date, today)}, about{" "}
          {formatAmount(Math.round(lift.bestSet.e1rm), unit)} for one rep.
        </p>
      )}
      {lift.records.length === 0 ? (
        <p className="text-fg-muted">No sets logged yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lift.records.map((record) => (
            <li
              key={`${record.logId}:${record.band}:${record.loadValue}:${record.reps}`}
            >
              <Link to={`/log/${record.logId}`} className={rowButton}>
                <span>{describe({ ...record, rir: null })}</span>
                <span className="text-fg-muted">
                  {recordDate(record.date, today)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Lifting({ today }: { today: string }) {
  const [params, setParams] = useSearchParams();
  const query = useCallback(() => readLiftingProgress(localDb, today), [today]);
  const progress = useLiveQuery<LiftingProgress | undefined>(query, undefined);
  if (!progress) {
    return (
      <Loading label="Loading your progress">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  if (progress.lifts.length === 0) {
    return <p className={`${card} text-fg-muted`}>No lifting logged yet.</p>;
  }

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  // First lift with records, else the first lift; an unknown param falls back.
  const lift =
    progress.lifts.find((l) => l.exerciseId === params.get("lift")) ??
    progress.lifts.find((l) => l.records.length > 0) ??
    progress.lifts[0]!;

  const muscle =
    progress.muscles.find((m) => m.muscle === params.get("muscle")) ??
    progress.muscles[0];

  return (
    <>
      <Section title="Estimated 1RM">
        <SelectField
          label="Exercise"
          value={lift.exerciseId}
          options={progress.lifts.map((l) => ({
            value: l.exerciseId,
            label: l.name,
          }))}
          onChange={(value) => setParam("lift", value)}
        />
        <Estimate lift={lift} unit={progress.unit} today={today} />
      </Section>
      <Section title="Records">
        <Records lift={lift} unit={progress.unit} today={today} />
      </Section>
      <Section title="Weekly hard sets">
        {!muscle ? (
          <p className="text-fg-muted">No hard sets yet.</p>
        ) : (
          <>
            <SelectField
              label="Muscle"
              value={muscle.muscle}
              options={progress.muscles.map((m) => ({
                value: m.muscle,
                label: vocabLabel(m.muscle),
              }))}
              onChange={(value) => setParam("muscle", value)}
            />
            <ColumnChart
              label={`Weekly hard sets, ${vocabLabel(muscle.muscle)}`}
              data={progress.weeks.map((week, i) => ({
                label: weekLabel(week),
                value: muscle.hardSets[i]!,
              }))}
              cap={progress.cap}
              formatValue={(value) => `${value}`}
              valueHeader="Sets"
              className="text-lift"
            />
            <p className="text-sm text-fg-muted">
              Cap: {progress.cap} a week · this week{" "}
              {muscle.hardSets.at(-1) ?? 0} so far · the last column is this
              week, still counting.
            </p>
          </>
        )}
      </Section>
    </>
  );
}

/**
 * The Progress view: lifting charts built from the device's copy, so it works
 * offline (SPEC §6.6). Running and climbing are placeholders until #269.
 */
export function Progress({ shown }: { shown: Shown }) {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  if (shown === "run") {
    return <p className={`${card} text-fg-muted`}>No running progress yet.</p>;
  }
  if (shown === "climb") {
    return <p className={`${card} text-fg-muted`}>No climbing progress yet.</p>;
  }
  if (!settings || !today) {
    return (
      <Loading label="Loading your progress">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  return <Lifting today={today} />;
}
