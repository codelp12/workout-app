import { type ClimbDiscipline } from "@workout-app/shared";
import { useCallback } from "react";
import { Link, useSearchParams } from "react-router";
import { ChipGroup } from "../components/ChipGroup";
import { Pyramid } from "../components/Pyramid";
import { Loading, Skeleton } from "../components/Skeleton";
import { STYLE_LABELS } from "../players/climb-log";
import { localDb } from "../sync";
import { card, rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";
import {
  inPyramidRange,
  readClimbingProgress,
  type ClimbingProgress as Progress,
} from "./climbing";
import { recordDate } from "./dates";
import { Section } from "./ui";

const SCALE_TITLE: Record<ClimbDiscipline, string> = {
  boulder: "Boulder pyramid (V-scale)",
  route: "Route pyramid (YDS)",
};

const HARDEST_TITLE: Record<ClimbDiscipline, string> = {
  boulder: "Hardest boulders",
  route: "Hardest routes",
};

function Scales({
  progress,
  allTime,
  today,
}: {
  progress: Progress;
  allTime: boolean;
  today: string;
}) {
  const weeks = Math.round(progress.days / 7);
  return progress.scales.map((scale) => {
    const inRange = allTime
      ? scale.ascents
      : inPyramidRange(scale.ascents, progress.days, today);
    return (
      <div key={scale.discipline} className="flex flex-col gap-4">
        <Pyramid
          ascents={inRange}
          discipline={scale.discipline}
          title={SCALE_TITLE[scale.discipline]}
          emptyText={
            allTime ? undefined : `No sends in the last ${weeks} weeks.`
          }
        />
        <Section title={HARDEST_TITLE[scale.discipline]}>
          <ul className="flex flex-col gap-2">
            {scale.hardest.map((send) => (
              <li key={send.grade}>
                <Link to={`/log/${send.logId}`} className={rowButton}>
                  <span>
                    {send.grade} · {STYLE_LABELS[send.style]}
                  </span>
                  <span className="text-fg-muted">
                    {recordDate(send.date, today)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    );
  });
}

/** Climbing pyramids and hardest sends per grade scale (§6.6). */
export function ClimbingProgress({ today }: { today: string }) {
  const [params, setParams] = useSearchParams();
  const query = useCallback(
    () => readClimbingProgress(localDb, today),
    [today],
  );
  const progress = useLiveQuery<Progress | undefined>(query, undefined);
  if (!progress) {
    return (
      <Loading label="Loading your climbing progress">
        <Skeleton className="h-40 w-full" />
      </Loading>
    );
  }
  if (progress.scales.length === 0) {
    return (
      <p className={`${card} text-fg-muted`}>No climbing sends logged yet.</p>
    );
  }

  const weeks = Math.round(progress.days / 7);
  const allTime = params.get("pyramid") === "all";
  const setRange = (all: boolean) => {
    const next = new URLSearchParams(params);
    if (all) next.set("pyramid", "all");
    else next.delete("pyramid");
    setParams(next, { replace: true });
  };

  return (
    <>
      <ChipGroup
        type="single"
        label="Pyramid range"
        showLabel
        options={[
          { value: "weeks", label: `Last ${weeks} weeks` },
          { value: "all", label: "All time" },
        ]}
        value={allTime ? "all" : "weeks"}
        onValueChange={(value) => setRange(value === "all")}
      />
      <Scales progress={progress} allTime={allTime} today={today} />
    </>
  );
}
