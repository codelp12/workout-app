import { useCallback } from "react";
import { useSearchParams } from "react-router";
import { ColumnChart } from "../components/ColumnChart";
import { LineChart } from "../components/LineChart";
import { Loading, Skeleton } from "../components/Skeleton";
import { formatPace } from "../players/run-log";
import { localDb } from "../sync";
import { card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { recordDate, weekLabel } from "./dates";
import { readRunningProgress, type RunningProgress } from "./running";
import { Section, SelectField } from "./ui";

/** Column values: one decimal below 10, whole numbers from 10 on. */
const distanceLabel = (value: number) =>
  `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)}`;

function VdotSection({
  progress,
  today,
}: {
  progress: RunningProgress;
  today: string;
}) {
  const format = (value: number) => value.toFixed(1);
  const { current } = progress;
  return (
    <Section title="VDOT">
      {current === null || progress.vdot.length === 0 ? (
        <p className="text-fg-muted">
          No VDOT yet. Log a time trial of 1.5 km or more, or add a recent run
          in setup.
        </p>
      ) : (
        <>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-xl font-semibold">
              {format(current.value)}
            </span>
            <span className="text-sm text-fg-muted">
              {current.source === "setup"
                ? "From your setup run"
                : current.source === "time_trial"
                  ? `From a time trial on ${current.date ? recordDate(current.date, today) : "an unknown date"}`
                  : "Lowered after repeated quality sessions over target effort"}
            </span>
          </p>
          <LineChart
            label="VDOT"
            data={progress.vdot}
            formatValue={format}
            valueHeader="VDOT"
            className="text-run"
          />
        </>
      )}
    </Section>
  );
}

/** Running volume, pace per run type and VDOT (§6.6). */
export function RunningProgress({ today }: { today: string }) {
  const [params, setParams] = useSearchParams();
  const query = useCallback(() => readRunningProgress(localDb, today), [today]);
  const progress = useLiveQuery<RunningProgress | undefined>(query, undefined);
  if (!progress) {
    return (
      <Loading label="Loading your running progress">
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  if (!progress.hasRuns && progress.current === null) {
    return <p className={`${card} text-fg-muted`}>No running logged yet.</p>;
  }

  const unit = progress.unit;
  const formatPaceValue = (sec: number) => formatPace(sec, unit);
  const types = progress.paces;
  const pace =
    types.find((t) => t.type === params.get("pace")) ??
    types.find((t) => t.type === "easy") ??
    [...types].sort((a, b) => b.runs - a.runs)[0];

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  return (
    <>
      <Section title="Running volume">
        {progress.volume.length === 0 ? (
          <p className="text-fg-muted">No runs with distance yet.</p>
        ) : (
          <>
            <ColumnChart
              label={`Weekly running distance (${unit})`}
              data={progress.weeks.map((week, i) => ({
                label: weekLabel(week),
                value: progress.volume[i]!,
              }))}
              formatValue={distanceLabel}
              valueHeader={`Distance (${unit})`}
              className="text-run"
            />
            <p className="text-sm text-fg-muted">
              This week {(progress.volume.at(-1) ?? 0).toFixed(1)} {unit} so far
              · the last column is this week, still counting.
            </p>
          </>
        )}
      </Section>
      <Section title="Running pace">
        {types.length === 0 ? (
          <p className="text-fg-muted">
            No runs with a distance and a duration yet.
          </p>
        ) : (
          <>
            <SelectField
              label="Run type"
              value={pace!.type}
              options={types.map((t) => ({ value: t.type, label: t.name }))}
              onChange={(value) => setParam("pace", value)}
            />
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xl font-semibold">
                {formatPaceValue(pace!.points.at(-1)!.value)}
              </span>
              <span className="text-sm text-fg-muted">latest average pace</span>
            </p>
            <LineChart
              label={`Average pace, ${pace!.name}`}
              data={pace!.points}
              formatValue={formatPaceValue}
              valueHeader="Pace"
              className="text-run"
              invert
            />
            <p className="text-sm text-fg-muted">
              Average pace of the whole run, warm-up and cool-down included.
              Higher is faster.
            </p>
          </>
        )}
      </Section>
      <VdotSection progress={progress} today={today} />
    </>
  );
}
