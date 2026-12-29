import type { RacePhase } from "@workout-app/engine";
import {
  MODALITIES,
  weekStartOf,
  type Modality,
  type WeekType,
} from "@workout-app/shared";
import { useCallback } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Loading, Skeleton } from "../components/Skeleton";
import { modalityStyles } from "../modality";
import { readPlan, type PlanData, type PlanSession } from "../plan/plan";
import { formatShortDay } from "../plan/sessions";
import { useLocalDate } from "../plan/use-local-date";
import { weekLabel } from "../progress/dates";
import { AvailabilityEditor } from "../settings/Availability";
import { RaceGoal } from "../settings/RaceGoal";
import { Section, Subsection } from "../settings/Sections";
import { readSettings } from "../settings/settings";
import { TargetLifts } from "../settings/TargetLifts";
import { Templates } from "../settings/Templates";
import { button } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const TYPE_LABELS: Record<WeekType, string> = {
  loading: "Loading",
  deload: "Deload",
  taper: "Taper",
  test: "Test",
};

const PHASE_LABELS: Record<RacePhase, string> = {
  base: "Base",
  build: "Build",
  specific: "Specific",
  taper: "Taper",
  recovery: "Recovery",
};

function PlanNav() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div className="flex items-center justify-between gap-2">
      <button
        type="button"
        className={`${button} min-h-tap`}
        // Back keeps Week's scroll and filters; a deep link has no history.
        onClick={() =>
          void (location.key === "default" ? navigate("/week") : navigate(-1))
        }
      >
        Back
      </button>
      <Link to="/week/review" className={`${button} min-h-tap text-sm`}>
        Weekly review
      </Link>
    </div>
  );
}

function CurrentBlock({
  plan,
  weekStart,
}: {
  plan: PlanData;
  weekStart: string;
}) {
  const { week, outline, deloadIn } = plan;
  return (
    <Section title="Current block">
      {week === null ? (
        <p className="text-sm text-fg-muted">
          This week isn't planned yet. It arrives with your next sync.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-medium">{outline?.name ?? "Training block"}</p>
            {outline !== null && (
              <p className="text-fg-muted">
                Week {outline.index + 1} of {outline.weeks.length} ·{" "}
                {TYPE_LABELS[week.type]} week
                {outline.phase !== null &&
                  ` · ${PHASE_LABELS[outline.phase]} phase`}
                {outline.weeksToRace !== null &&
                  outline.weeksToRace > 0 &&
                  ` · ${outline.weeksToRace} week${outline.weeksToRace === 1 ? "" : "s"} to race`}
                {outline.weeksToRace === 0 && " · Race week"}
                {outline.weeksToRace !== null &&
                  outline.weeksToRace < 0 &&
                  " · Recovery"}
              </p>
            )}
            <p className="text-fg-muted">
              {deloadIn === null
                ? "No deload date yet."
                : deloadIn === 0
                  ? "This week is a deload."
                  : `Next deload in ${deloadIn} ${deloadIn === 1 ? "week" : "weeks"}.`}
            </p>
          </div>
          {outline !== null && outline.weeks.length > 0 && (
            <ol
              aria-label="Block weeks"
              className="flex flex-col gap-1 text-sm"
            >
              {outline.weeks.map((w, i) => {
                const current = w.startDate === weekStart;
                return (
                  <li
                    key={w.startDate}
                    aria-current={current ? "step" : undefined}
                    className={`flex items-baseline justify-between gap-2 rounded-lg px-2 py-1 ${current ? "bg-surface-raised font-medium" : ""}`}
                  >
                    <span>
                      {i + 1} · {weekLabel(w.startDate)}
                      {current && (
                        <span className="ml-2 text-fg-muted">— this week</span>
                      )}
                    </span>
                    <span className="text-fg-muted">{TYPE_LABELS[w.type]}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </Section>
  );
}

function ThisWeek({ sessions }: { sessions: PlanSession[] }) {
  const byModality = new Map<Modality, PlanSession[]>();
  for (const session of sessions) {
    const list = byModality.get(session.modality) ?? [];
    list.push(session);
    byModality.set(session.modality, list);
  }
  const shown = MODALITIES.filter((m) => byModality.has(m));
  return (
    <Section title="This week">
      {shown.length === 0 ? (
        <p className="text-sm text-fg-muted">No sessions planned this week.</p>
      ) : (
        shown.map((modality) => {
          const rows = byModality.get(modality)!;
          const planned = rows.filter((r) => !r.skipped);
          const done = planned.filter((r) => r.done).length;
          return (
            <div key={modality} className="flex flex-col gap-2">
              <h3 className="font-medium">
                <span className={modalityStyles[modality].text}>
                  {modalityStyles[modality].label}
                </span>
                <span className="text-fg-muted">
                  {" "}
                  · {done} of {planned.length} done
                </span>
              </h3>
              <ul className="flex flex-col gap-2">
                {rows.map((session) => (
                  <li key={session.sessionId} className="flex flex-col">
                    <div className="flex items-baseline justify-between gap-2">
                      <span>
                        <span className="text-fg-muted">
                          {formatShortDay(session.date)} ·{" "}
                        </span>
                        {session.title}
                      </span>
                      {(session.skipped || session.done) && (
                        <span className="text-sm text-fg-muted">
                          {session.skipped ? "Skipped" : "Done"}
                        </span>
                      )}
                    </div>
                    {session.summary && (
                      <span className="text-sm text-fg-muted tabular-nums">
                        {session.summary}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
    </Section>
  );
}

/**
 * The Plan screen (SPEC §6.9): the current block week by week, this week's
 * sessions per modality, goals, templates and weekly availability. Reads
 * IndexedDB only, so it works offline.
 */
export function Plan() {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  const weekStart = today ? weekStartOf(today) : null;
  const query = useCallback(
    () =>
      weekStart === null ? Promise.resolve(undefined) : readPlan(weekStart),
    [weekStart],
  );
  const plan = useLiveQuery(query, undefined);
  return (
    <Screen title="Plan">
      <PlanNav />
      {plan === undefined || weekStart === null || today === null ? (
        <Loading label="Loading the plan">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </Loading>
      ) : (
        <>
          <CurrentBlock plan={plan} weekStart={weekStart} />
          <ThisWeek sessions={plan.sessions} />
          <Section title="Goals">
            <Subsection title="Race goal">
              <RaceGoal settings={plan.settings} />
            </Subsection>
            <Subsection title="Target lifts">
              <TargetLifts settings={plan.settings} today={today} />
            </Subsection>
          </Section>
          <Templates />
          <Section title="Weekly availability">
            <AvailabilityEditor settings={plan.settings} />
          </Section>
        </>
      )}
    </Screen>
  );
}
