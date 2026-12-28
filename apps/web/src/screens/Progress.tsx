import { Loading, Skeleton } from "../components/Skeleton";
import { useLocalDate } from "../plan/use-local-date";
import { ConsistencyCalendar } from "../progress/ConsistencyCalendar";
import { ClimbingProgress } from "../progress/ClimbingProgress";
import { LiftingProgress } from "../progress/LiftingProgress";
import { RunningProgress } from "../progress/RunningProgress";
import { readSettings } from "../settings/settings";
import { useLiveQuery } from "../use-live-query";

type Shown = "all" | "lift" | "run" | "climb";

/**
 * The Progress view: consistency calendar plus the per-modality charts, all
 * built from the device's copy so it works offline (SPEC §6.6). A single
 * filter shows the calendar for that modality with its own sections.
 */
export function Progress({ shown }: { shown: Shown }) {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  if (!settings || !today) {
    return (
      <Loading label="Loading your progress">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  const modality = shown === "all" ? null : shown;
  return (
    <>
      <ConsistencyCalendar today={today} modality={modality} />
      {(shown === "all" || shown === "lift") && (
        <LiftingProgress today={today} />
      )}
      {(shown === "all" || shown === "run") && (
        <RunningProgress today={today} />
      )}
      {(shown === "all" || shown === "climb") && (
        <ClimbingProgress today={today} />
      )}
    </>
  );
}
