import { MODALITIES, type Modality } from "@workout-app/shared";
import { useCallback } from "react";
import { Loading, Skeleton } from "../components/Skeleton";
import { modalityStyles } from "../modality";
import { localDb } from "../sync";
import { useLiveQuery } from "../use-live-query";
import {
  MODALITY_LETTERS,
  readConsistency,
  type ConsistencyDay,
  type ConsistencyProgress,
} from "./consistency";
import { weekLabel } from "./dates";
import { Section } from "./ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "9", or "Nov 9" on the first cell and each month's 1st. */
const dayLabel = (date: string, withMonth: boolean) =>
  withMonth ? weekLabel(date) : `${Number(date.slice(8))}`;

function Chip({ modality }: { modality: Modality }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 items-center justify-center rounded text-xs font-semibold ${modalityStyles[modality].fill}`}
    >
      {MODALITY_LETTERS[modality]}
    </span>
  );
}

function Cell({ day, first }: { day: ConsistencyDay; first: boolean }) {
  // "2 Lifting, Running": a count only where a modality was done twice or more.
  const spoken = day.modalities
    .map((m) => {
      const n = day.counts[m]!;
      return `${n > 1 ? `${n} ` : ""}${modalityStyles[m].label}`;
    })
    .join(", ");
  const text = `${weekLabel(day.date)}: ${spoken || "nothing"}`;
  return (
    <td className={`p-1 align-top ${day.future ? "opacity-40" : ""}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="flex flex-col items-center gap-1">
        <span className="text-xs text-fg-muted tabular-nums">
          {dayLabel(day.date, first || day.date.slice(8) === "01")}
        </span>
        <span className="flex flex-wrap justify-center gap-0.5">
          {day.modalities.map((m) => (
            <Chip key={m} modality={m} />
          ))}
        </span>
      </span>
    </td>
  );
}

function Calendar({ progress }: { progress: ConsistencyProgress }) {
  const first = progress.weeks[0]![0]!.date;
  return (
    <table aria-label="Consistency calendar" className="w-full table-fixed">
      <thead>
        <tr>
          {WEEKDAYS.map((day) => (
            <th
              key={day}
              scope="col"
              className="p-1 text-xs font-medium text-fg-muted"
            >
              {day}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {progress.weeks.map((week) => (
          <tr key={week[0]!.date} className="border-t border-border">
            {week.map((day) => (
              <Cell key={day.date} day={day} first={day.date === first} />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Sessions per day over the last weeks, all modalities together or just the
 * filtered one (§6.6).
 */
export function ConsistencyCalendar({
  today,
  modality = null,
}: {
  today: string;
  modality?: Modality | null;
}) {
  const query = useCallback(
    () => readConsistency(localDb, today, modality),
    [today, modality],
  );
  const progress = useLiveQuery<ConsistencyProgress | null | undefined>(
    query,
    undefined,
  );
  if (progress === undefined) {
    return (
      <Loading label="Loading your consistency">
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  const shown = modality === null ? MODALITIES : [modality];
  return (
    <Section title="Consistency">
      {progress === null ? (
        <p className="text-fg-muted">No sessions finished yet.</p>
      ) : (
        <>
          <Calendar progress={progress} />
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-fg-muted">
            {shown.map((m) => (
              <span key={m} className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 items-center justify-center rounded text-[10px] font-semibold ${modalityStyles[m].fill}`}
                >
                  {MODALITY_LETTERS[m]}
                </span>
                {modalityStyles[m].label}
              </span>
            ))}
          </p>
          <p className="text-sm text-fg-muted">
            {progress.sessions}{" "}
            {progress.sessions === 1 ? "session" : "sessions"} on{" "}
            {progress.days} {progress.days === 1 ? "day" : "days"} in the last{" "}
            {progress.weeks.length}{" "}
            {progress.weeks.length === 1 ? "week" : "weeks"}
          </p>
        </>
      )}
    </Section>
  );
}
