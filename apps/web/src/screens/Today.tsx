import type { DaySlot } from "@workout-app/shared";
import { useCallback, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Loading, Skeleton } from "../components/Skeleton";
import { WhyThisSheet, type WhyThisEntry } from "../components/WhyThisSheet";
import { modalityStyles } from "../modality";
import {
  climbDetail,
  dayPlan,
  formatLongDate,
  liftDetail,
  sessionSummary,
  type ClimbTargets,
  type DayPlan,
  type SessionView,
} from "../plan/sessions";
import { useLocalDate } from "../plan/use-local-date";
import {
  implementOf,
  isTimedHold,
  loadBasis,
  readLiftSession,
} from "../players/lift-log";
import { Projects } from "../Projects";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import { buttonBase, card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const SLOT_LABELS: Record<DaySlot, string> = { am: "AM", pm: "PM" };

const listWithAnd = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

function SessionCard({ view }: { view: SessionView }) {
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

function Slot({ slot, sessions }: { slot: DaySlot; sessions: SessionView[] }) {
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
            <SessionCard key={view.session.id} view={view} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CoachNote() {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-1`}>
      <h2 id={id} className="font-semibold">
        Coach note
      </h2>
      <p className="text-fg-muted">
        A note on today&apos;s plan will show here once the coaching engines
        arrive.
      </p>
    </section>
  );
}

function Plan({ date }: { date: string }) {
  const query = useCallback(() => dayPlan(date), [date]);
  const plan = useLiveQuery<DayPlan | undefined>(query, undefined);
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
      {plan.slots.am.length + plan.slots.pm.length === 0 ? (
        <p className={`${card} text-fg-muted`}>
          Rest day: nothing planned today.
        </p>
      ) : (
        (["am", "pm"] as const).map((slot) => (
          <Slot key={slot} slot={slot} sessions={plan.slots[slot]} />
        ))
      )}
    </>
  );
}

export function Today() {
  const settings = useLiveQuery(readSettings, null);
  const date = useLocalDate(settings?.timezone ?? null);
  return (
    <Screen title="Today">
      {date ? (
        <Plan date={date} />
      ) : (
        <Loading label="Loading today's sessions">
          <Skeleton className="h-20 w-full" />
        </Loading>
      )}
      <CoachNote />
      <Projects />
    </Screen>
  );
}
