import {
  weekStartOf,
  type DaySlot,
  type WeightUnit,
} from "@workout-app/shared";
import type { TrainingLoad } from "@workout-app/engine";
import { useCallback, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { LoadWarnings } from "../components/LoadWarnings";
import { Loading, Skeleton } from "../components/Skeleton";
import { WhyThisSheet, type WhyThisEntry } from "../components/WhyThisSheet";
import { modalityStyles } from "../modality";
import { weeklyReviewDue } from "../plan/weekly-review";
import { ReadinessCard } from "../readiness/ReadinessCard";
import {
  readTodayReadiness,
  type TodayReadiness,
} from "../readiness/readiness";
import {
  changeReason,
  climbDetail,
  dayPlan,
  formatLongDate,
  liftDetail,
  sessionSummary,
  type ClimbTargets,
  type DayPlan,
  type SessionView,
} from "../plan/sessions";
import { readTrainingLoad } from "../plan/training-load";
import { useLocalDate } from "../plan/use-local-date";
import {
  implementOf,
  isTimedHold,
  loadBasis,
  readLiftSession,
} from "../players/lift-log";
import { readSettings } from "../settings/settings";
import {
  markWeeklyReviewSeen,
  weeklyReviewSeen,
} from "../settings/weekly-review-seen";
import { localDb } from "../sync";
import { button, buttonBase, card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const SLOT_LABELS: Record<DaySlot, string> = { am: "AM", pm: "PM" };

const listWithAnd = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

function SessionCard({ view, today }: { view: SessionView; today: string }) {
  const navigate = useNavigate();
  const { session, title } = view;
  const [whyOpen, setWhyOpen] = useState(false);
  const [whyLoading, setWhyLoading] = useState(false);
  const [whyEntries, setWhyEntries] = useState<WhyThisEntry[]>([]);
  const whyRequest = useRef(0);
  const style = modalityStyles[session.modality];
  const summary = sessionSummary(view);
  const action = view.inProgress
    ? "Resume"
    : session.modality === "lift"
      ? "Preview"
      : "Start";
  const changeWhyOpen = (open: boolean) => {
    setWhyOpen(open);
    if (!open) {
      whyRequest.current += 1;
      setWhyLoading(false);
      return;
    }
    if (session.modality !== "lift") return;
    const request = ++whyRequest.current;
    setWhyLoading(true);
    setWhyEntries([]);
    void readLiftSession(localDb, view)
      .then(({ cards }) => {
        if (request !== whyRequest.current) return;
        setWhyEntries(
          cards.map((card) => ({
            exerciseName: card.exercise?.name ?? "Pick an exercise",
            target: liftDetail(
              card.targets,
              isTimedHold(card.exercise),
              loadBasis(implementOf(card.exercise)),
            ),
            reasons: card.reasons,
          })),
        );
      })
      .catch(() => {
        if (request === whyRequest.current) setWhyEntries([]);
      })
      .finally(() => {
        if (request === whyRequest.current) setWhyLoading(false);
      });
  };
  return (
    <li
      className={`${card} ${style.accent} flex items-center gap-3`}
      aria-label={title}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className={`text-sm font-medium ${style.text}`}>
          {style.label}
        </span>
        <span className="text-lg font-semibold">{title}</span>
        {summary && (
          <span className="text-fg-muted tabular-nums">{summary}</span>
        )}
        {view.inProgress && <span className="font-medium">In progress</span>}
        {changeReason(view, today) && (
          <span className="text-sm text-fg-muted">
            {changeReason(view, today)}
          </span>
        )}
        {view.combineCandidates.length > 0 && (
          <span className="text-sm text-fg-muted">
            Can combine with{" "}
            {listWithAnd(
              view.combineCandidates.map((candidate) => candidate.title),
            )}
          </span>
        )}
      </div>
      {session.modality === "lift" && session.status === "planned" && (
        <WhyThisSheet
          ariaLabel={`Why this? ${title}`}
          entries={whyEntries}
          open={whyOpen}
          loading={whyLoading}
          onOpenChange={changeWhyOpen}
          triggerClassName={style.fill}
        />
      )}
      {session.modality === "climb" && session.status === "planned" && (
        <WhyThisSheet
          ariaLabel={`Why this? ${title}`}
          entries={view.items.map((item) => ({
            exerciseName: title,
            target: climbDetail(item.targets as ClimbTargets).join(" · "),
            reasons: item.reasons,
          }))}
          triggerClassName={style.fill}
        />
      )}
      {session.status === "planned" ? (
        <button
          type="button"
          className={`${buttonBase} min-h-tap ${style.fill}`}
          aria-label={`${action} ${title}`}
          onClick={() => void navigate(`/session/${session.id}`)}
        >
          {action}
        </button>
      ) : (
        <span className="font-medium text-fg-muted">
          {session.status === "done" ? "Done" : "Skipped"}
        </span>
      )}
    </li>
  );
}

function Slot({
  slot,
  sessions,
  today,
}: {
  slot: DaySlot;
  sessions: SessionView[];
  today: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold text-fg-muted">
        {SLOT_LABELS[slot]}
      </h2>
      {sessions.length === 0 ? (
        <p className={`${card} text-fg-muted`}>Nothing planned.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sessions.map((view) => (
            <SessionCard key={view.session.id} view={view} today={today} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CoachNote({ readiness }: { readiness: TodayReadiness | null }) {
  const id = useId();
  let text = "Log your daily check-in for readiness-based guidance today.";
  if (readiness?.assessment) {
    const { assessment } = readiness;
    if (assessment.suggestions.length > 0) {
      text = assessment.suggestions[0]!;
    } else if (assessment.baselineReady) {
      text = "Readiness is green — proceed as planned.";
    } else {
      text = `Building your readiness baseline (${assessment.baselineDays}/7 days) — proceed as planned.`;
    }
  }
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-1`}>
      <h2 id={id} className="font-semibold">
        Coach note
      </h2>
      <p className="text-fg-muted">{text}</p>
    </section>
  );
}

/** Soft load spike warnings for the current week; nothing without them. */
function LoadNotice({ date }: { date: string }) {
  const id = useId();
  const weekStart = weekStartOf(date);
  const query = useCallback(() => readTrainingLoad(weekStart), [weekStart]);
  const load = useLiveQuery<TrainingLoad | undefined>(query, undefined);
  if (!load || load.warnings.length === 0) return null;
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Training load
      </h2>
      <LoadWarnings warnings={load.warnings} />
    </section>
  );
}

/** The rollover nudge: last week's review is ready, once per week per device. */
function WeeklyReviewCard({ onDismiss }: { onDismiss: () => void }) {
  const id = useId();
  const navigate = useNavigate();
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Weekly review
      </h2>
      <p className="text-fg-muted">Last week's review is ready.</p>
      <div className="flex gap-2">
        <button
          type="button"
          className={`${buttonBase} min-h-tap bg-accent text-bg`}
          onClick={() => void navigate("/week/review")}
        >
          Open review
        </button>
        <button
          type="button"
          className={`${button} min-h-tap`}
          onClick={onDismiss}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}

function Plan({
  date,
  weightUnit,
  readiness,
}: {
  date: string;
  weightUnit: WeightUnit;
  readiness: TodayReadiness;
}) {
  const query = useCallback(() => dayPlan(date), [date]);
  const plan = useLiveQuery<DayPlan | undefined>(query, undefined);
  const weekStart = weekStartOf(date);
  const [reviewSeen, setReviewSeen] = useState(weeklyReviewSeen);
  const reviewDueQuery = useCallback(
    () => weeklyReviewDue(weekStart),
    [weekStart],
  );
  const reviewDue = useLiveQuery(reviewDueQuery, false);
  const showReviewCard = reviewDue && reviewSeen !== weekStart;
  const dismissReview = () => {
    markWeeklyReviewSeen(weekStart);
    setReviewSeen(weekStart);
  };
  if (!plan) {
    return (
      <Loading label="Loading today's sessions">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </Loading>
    );
  }
  return (
    <>
      <p className="-mt-2 flex items-center gap-2 text-fg-muted">
        {formatLongDate(date)}
        {(plan.week?.type === "deload" || plan.week?.type === "taper") && (
          <span className="rounded-full bg-surface-raised px-2 text-sm font-medium text-fg">
            {plan.week.type === "taper" ? "Taper week" : "Deload week"}
          </span>
        )}
      </p>
      <ReadinessCard date={date} data={readiness} weightUnit={weightUnit} />
      {showReviewCard && <WeeklyReviewCard onDismiss={dismissReview} />}
      {plan.slots.am.length + plan.slots.pm.length === 0 ? (
        <p className={`${card} text-fg-muted`}>
          Rest day: nothing planned today.
        </p>
      ) : (
        (["am", "pm"] as const).map((slot) => (
          <Slot
            key={slot}
            slot={slot}
            sessions={plan.slots[slot]}
            today={date}
          />
        ))
      )}
      {!showReviewCard && (
        <p>
          <Link
            to="/week/review"
            className="font-medium text-accent underline underline-offset-4"
          >
            Weekly review
          </Link>
        </p>
      )}
    </>
  );
}

const EMPTY_READINESS: TodayReadiness = { checkin: null, assessment: null };

export function Today() {
  const settings = useLiveQuery(readSettings, null);
  const date = useLocalDate(settings?.timezone ?? null);
  const readinessQuery = useCallback(
    () => (date ? readTodayReadiness(date) : Promise.resolve(EMPTY_READINESS)),
    [date],
  );
  const readiness = useLiveQuery<TodayReadiness>(
    readinessQuery,
    EMPTY_READINESS,
  );
  return (
    <Screen title="Today">
      {date ? (
        <Plan
          date={date}
          weightUnit={settings?.weightUnit ?? "lb"}
          readiness={readiness}
        />
      ) : (
        <Loading label="Loading today's sessions">
          <Skeleton className="h-20 w-full" />
        </Loading>
      )}
      <CoachNote readiness={date ? readiness : null} />
      {date && <LoadNotice date={date} />}
    </Screen>
  );
}
