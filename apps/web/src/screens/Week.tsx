import {
  addDays,
  DAY_SLOTS,
  MODALITIES,
  weekStartOf,
  type DaySlot,
  type Modality,
  type Template,
} from "@workout-app/shared";
import {
  formatAmount,
  type ClimbReview,
  type LiftReview,
  type ReplanWeekResult,
  type ScheduleCandidate,
  type TrainingLoad,
} from "@workout-app/engine";
import { useCallback, useId, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { BottomSheet } from "../components/BottomSheet";
import { ChipGroup } from "../components/ChipGroup";
import { LoadWarnings } from "../components/LoadWarnings";
import { Loading, Skeleton } from "../components/Skeleton";
import { vocabLabel } from "../library/filter";
import { modalityStyles } from "../modality";
import { readWeeklyClimbReview } from "../plan/climb-review";
import {
  readWeeklyLiftReview,
  type WeeklyLiftReview,
} from "../plan/lift-review";
import { moveSession, samePlacement, type Placement } from "../plan/moves";
import {
  applyReplanForMove,
  applyReplanResult,
  applyScheduleOption,
  computeWeekSchedules,
  evaluateMove,
  isRaceSession,
  type ScheduleSettings,
} from "../plan/schedule-ui";
import { readTrainingLoad } from "../plan/training-load";
import {
  formatLongDate,
  formatShortDay,
  formatWeekRange,
  liftDetail,
  sessionSummary,
  weekPlan,
  type LiftTargets,
  type SessionView,
  type WeekPlan,
  type WeekTally,
} from "../plan/sessions";
import { useLocalDate } from "../plan/use-local-date";
import { readSettings } from "../settings/settings";
import { localDb, syncSoon } from "../sync";
import { button, buttonBase, card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const SLOT_LABELS: Record<DaySlot, string> = { am: "AM", pm: "PM" };
const SHOWN = ["lift", "run", "climb"] as const satisfies Modality[];
type Filter = (typeof SHOWN)[number] | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  ...SHOWN.map((m) => ({ value: m, label: modalityStyles[m].label })),
];

function readFilter(params: URLSearchParams): Filter {
  const show = params.get("show");
  return SHOWN.find((m) => m === show) ?? "all";
}

const statusLabel = (view: SessionView) =>
  view.inProgress
    ? "In progress"
    : view.session.status === "done"
      ? "Done"
      : view.session.status === "skipped"
        ? "Skipped"
        : null;

const isMoved = (view: SessionView) =>
  !samePlacement(view.session, view.planned);

function SessionButton({
  view,
  onSelect,
  onDragStart,
}: {
  view: SessionView;
  onSelect: (view: SessionView) => void;
  onDragStart: (id: string) => void;
}) {
  const style = modalityStyles[view.session.modality];
  const status = statusLabel(view);
  const movable = view.session.status === "planned" && !view.inProgress;
  const label = [
    view.title,
    SLOT_LABELS[view.session.slot],
    status,
    isMoved(view) && "moved",
    view.combineCandidates.length > 0 && "can combine",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <button
      type="button"
      aria-label={label}
      draggable={movable}
      onDragStart={(e) => {
        if (!movable) return;
        e.dataTransfer.setData("text/plain", view.session.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart(view.session.id);
      }}
      className={`${style.accent} flex min-h-tap w-full min-w-0 flex-col rounded-lg bg-surface px-2 py-1 text-left active:bg-surface-raised`}
      onClick={() => onSelect(view)}
    >
      <span className="flex items-center gap-1">
        <span className="truncate font-medium">{view.title}</span>
        {isMoved(view) && (
          <span className="text-xs text-fg-muted" aria-hidden="true">
            moved
          </span>
        )}
      </span>
      <span className="truncate text-xs text-fg-muted tabular-nums">
        {status ?? sessionSummary(view)}
      </span>
      {view.combineCandidates.length > 0 && (
        <span className="truncate text-xs text-fg-muted">Can combine</span>
      )}
    </button>
  );
}

function Day({
  day,
  today,
  filter,
  dragTarget,
  onSelect,
  onDragStart,
  onDragTarget,
  onDropSlot,
}: {
  day: WeekPlan["days"][number];
  today: string;
  filter: Filter;
  dragTarget: Placement | null;
  onSelect: (view: SessionView) => void;
  onDragStart: (id: string) => void;
  onDragTarget: (target: Placement | null) => void;
  onDropSlot: (sessionId: string, to: Placement) => void;
}) {
  const isToday = day.date === today;
  return (
    <li
      aria-label={formatLongDate(day.date)}
      aria-current={isToday ? "date" : undefined}
      className={`grid grid-cols-[3rem_1fr_1fr] items-start gap-2 rounded-xl p-2 ${isToday ? "bg-surface-raised" : ""}`}
    >
      <span className="flex flex-col pt-1 leading-tight" aria-hidden="true">
        <span className="font-semibold">{formatShortDay(day.date)}</span>
        {isToday && <span className="text-xs text-accent">Today</span>}
      </span>
      {DAY_SLOTS.map((slot) => {
        const views = day.slots[slot].filter(
          (v) => filter === "all" || v.session.modality === filter,
        );
        const target: Placement = { date: day.date, slot };
        const isOver = dragTarget !== null && samePlacement(dragTarget, target);
        return (
          <div
            key={slot}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (!isOver) onDragTarget(target);
            }}
            onDragLeave={() => {
              if (isOver) onDragTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              onDragTarget(null);
              const sessionId = e.dataTransfer.getData("text/plain");
              if (sessionId) onDropSlot(sessionId, target);
            }}
            className={`flex min-w-0 flex-col gap-1 rounded-lg ${isOver ? "ring-2 ring-accent" : ""}`}
          >
            {views.length === 0 ? (
              <span className="min-h-tap px-2 py-1 text-fg-muted">
                <span aria-hidden="true">–</span>
                <span className="sr-only">
                  {SLOT_LABELS[slot]}: nothing planned
                </span>
              </span>
            ) : (
              views.map((v) => (
                <SessionButton
                  key={v.session.id}
                  view={v}
                  onSelect={onSelect}
                  onDragStart={onDragStart}
                />
              ))
            )}
          </div>
        );
      })}
    </li>
  );
}

function Tally({
  tally,
  filter,
}: {
  tally: WeekPlan["tally"];
  filter: Filter;
}) {
  const id = useId();
  const cell = (t: WeekTally[Modality]) =>
    t.planned === 0 && t.done === 0 ? "–" : `${t.done} of ${t.planned}`;
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Last week vs this week
      </h2>
      <table className="w-full text-left tabular-nums">
        <caption className="sr-only">Sessions done of planned</caption>
        <thead className="text-sm text-fg-muted">
          <tr>
            <th scope="col" className="font-normal">
              <span className="sr-only">Modality</span>
            </th>
            <th scope="col" className="font-normal">
              Last week
            </th>
            <th scope="col" className="font-normal">
              This week
            </th>
          </tr>
        </thead>
        <tbody>
          {SHOWN.filter((m) => filter === "all" || m === filter).map((m) => (
            <tr key={m}>
              <th
                scope="row"
                className={`font-medium ${modalityStyles[m].text}`}
              >
                {modalityStyles[m].label}
              </th>
              <td>{cell(tally.last[m])}</td>
              <td>{cell(tally.current[m])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm text-fg-muted">Sessions done of planned.</p>
    </section>
  );
}

function TrainingLoadCard({
  weekStart,
  filter,
}: {
  weekStart: string;
  filter: Filter;
}) {
  const id = useId();
  const query = useCallback(() => readTrainingLoad(weekStart), [weekStart]);
  const load = useLiveQuery<TrainingLoad | undefined>(query, undefined);
  const last = load?.previous[load.previous.length - 1];
  // Like the tally, a modality filter narrows the breakdown's rows; the
  // totals and warnings are about the whole week, so they always show.
  const rows = load
    ? MODALITIES.filter(
        (m) =>
          (filter === "all" || m === filter) &&
          (load.week.byModality[m] > 0 || (last?.byModality[m] ?? 0) > 0),
      )
    : [];
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-2`}>
      <h2 id={id} className="font-semibold">
        Training load
      </h2>
      {load ? (
        <>
          <table className="w-full text-left tabular-nums">
            <caption className="sr-only">
              Session load (RPE × minutes), last week and this week
            </caption>
            <thead className="text-sm text-fg-muted">
              <tr>
                <th scope="col" className="font-normal">
                  <span className="sr-only">Modality</span>
                </th>
                <th scope="col" className="font-normal">
                  Last week
                </th>
                <th scope="col" className="font-normal">
                  This week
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
                  <td>{Math.round(last?.byModality[m] ?? 0)}</td>
                  <td>{Math.round(load.week.byModality[m] ?? 0)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="font-medium">
                  Total
                </th>
                <td>{Math.round(last?.total ?? 0)}</td>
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
          <p className="text-sm text-fg-muted">
            Load is session RPE × minutes.
          </p>
        </>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
    </section>
  );
}

function LastWeekLiftReview({ weekStart }: { weekStart: string }) {
  const id = useId();
  const query = useCallback(() => readWeeklyLiftReview(weekStart), [weekStart]);
  const review = useLiveQuery<WeeklyLiftReview | undefined>(query, undefined);
  const e1rmSummary = (exercise: LiftReview["exercises"][number]) => {
    if (exercise.e1rmAfter === null) return "e1RM —";
    const change = exercise.e1rmChange
      ? ` (${exercise.e1rmChange.value >= 0 ? "+" : "-"}${formatAmount(
          Math.abs(exercise.e1rmChange.value),
          exercise.e1rmChange.unit,
        )})`
      : "";
    return `e1RM ${formatAmount(exercise.e1rmAfter.value, exercise.e1rmAfter.unit)}${change}`;
  };
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        Last week's lifting
      </h2>
      {review ? (
        <>
          {review.exercises.length === 0 ? (
            <p className="text-fg-muted">No lifting logged last week.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {review.exercises.map((exercise) => {
                const timed = review.timedExerciseIds.includes(
                  exercise.exerciseId,
                );
                return (
                  <li
                    key={exercise.exerciseId}
                    className="flex flex-col gap-1 border-b border-border pb-3 last:border-0 last:pb-0"
                  >
                    <h3 className="font-medium">{exercise.name}</h3>
                    <p className="text-sm">
                      Top set{" "}
                      {exercise.topSet.load
                        ? formatAmount(
                            exercise.topSet.load.value,
                            exercise.topSet.load.unit,
                          )
                        : (exercise.topSet.band ?? "Bodyweight")}{" "}
                      × {exercise.topSet.reps}
                      {timed ? " s" : ""} · {exercise.workingSets} sets ·{" "}
                      {exercise.totalReps}
                      {timed ? " s total" : " reps"}
                    </p>
                    <p className="text-sm">{e1rmSummary(exercise)}</p>
                    {exercise.thisWeek ? (
                      <>
                        <p className="text-sm">
                          This week:{" "}
                          {liftDetail(
                            exercise.thisWeek.targets as LiftTargets,
                            timed,
                          )}
                        </p>
                        {exercise.thisWeek.reasons.length > 0 && (
                          <ul className="list-disc pl-5 text-sm text-fg-muted">
                            {exercise.thisWeek.reasons.map((reason, index) => (
                              <li key={`${index}:${reason}`}>{reason}</li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-fg-muted">
                        Not planned this week
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">Hard sets per muscle</h3>
            {review.muscles.length > 0 ? (
              <ul className="flex flex-col gap-1 text-sm">
                {review.muscles.map(({ muscle, hardSets, cap }) => (
                  <li
                    key={muscle}
                    className="flex flex-wrap items-baseline justify-between gap-x-3"
                  >
                    <span>{vocabLabel(muscle)}</span>
                    <span className="tabular-nums">
                      {hardSets} / {cap}
                      {hardSets > cap && (
                        <span className="ml-2 font-medium">Over cap</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-fg-muted">No hard sets to count.</p>
            )}
          </div>
        </>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
    </section>
  );
}

const CLIMB_SCALE_LABELS = {
  boulder: "Bouldering (V-scale)",
  route: "Routes (YDS)",
} as const;

function LastWeekClimbReview({ weekStart }: { weekStart: string }) {
  const id = useId();
  const query = useCallback(
    () => readWeeklyClimbReview(weekStart),
    [weekStart],
  );
  const review = useLiveQuery<ClimbReview | undefined>(query, undefined);
  return (
    <section aria-labelledby={id} className={`${card} flex flex-col gap-3`}>
      <h2 id={id} className="font-semibold">
        Last week's climbing
      </h2>
      {review ? (
        <>
          <p className="text-sm">
            Sessions: {review.sessions.done} of {review.sessions.planned}{" "}
            planned.
          </p>
          {review.scales.length === 0 ? (
            <p className="text-fg-muted">No climbing logged last week.</p>
          ) : (
            review.scales.map((scale) => (
              <section
                key={scale.discipline}
                className="flex flex-col gap-2 border-t border-border pt-3 first:border-0 first:pt-0"
              >
                <h3 className="font-medium">
                  {CLIMB_SCALE_LABELS[scale.discipline]}
                </h3>
                <p className="text-sm">
                  {scale.sends.last} {scale.sends.last === 1 ? "send" : "sends"}{" "}
                  ({scale.sends.before} the week before), hardest{" "}
                  {scale.hardest.last ?? "—"} ({scale.hardest.before ?? "—"})
                </p>
                {scale.pyramid.length > 0 ? (
                  <table
                    aria-label={`${CLIMB_SCALE_LABELS[scale.discipline]} send pyramid`}
                    className="w-full text-sm"
                  >
                    <thead className="text-left text-fg-muted">
                      <tr>
                        <th scope="col">Grade</th>
                        <th scope="col">Last week</th>
                        <th scope="col">Week before</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {scale.pyramid.map((row) => (
                        <tr key={row.grade}>
                          <th scope="row" className="text-left font-medium">
                            {row.grade}
                          </th>
                          <td>{row.last}</td>
                          <td>{row.before}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-fg-muted">
                    No sends in either week.
                  </p>
                )}
                <p className="text-sm">
                  Limit: {scale.limit.before ?? "—"} →{" "}
                  {scale.limit.after ?? "—"}. {scale.limit.reason}
                </p>
                <p className="text-sm">
                  Volume: {scale.volume.before ?? "—"} →{" "}
                  {scale.volume.after ?? "—"}. {scale.volume.reason}
                </p>
                <p className="text-sm">
                  Hard attempts: {scale.hardAttempts.last} (
                  {scale.hardAttempts.before} the week before).
                </p>
                {scale.projects.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <h4 className="text-sm font-medium">Projects</h4>
                    <ul className="flex flex-col gap-1 text-sm">
                      {scale.projects.map((project) => (
                        <li key={project.id}>
                          {project.name} {project.grade}: {project.attempts}{" "}
                          {project.attempts === 1 ? "attempt" : "attempts"} over{" "}
                          {project.sessions}{" "}
                          {project.sessions === 1 ? "session" : "sessions"},{" "}
                          {project.sent ? "sent" : "not sent"}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            ))
          )}
        </>
      ) : (
        <Skeleton className="h-24 w-full" />
      )}
    </section>
  );
}

function MoveForm({
  view,
  initialTo,
  allViews,
  templates,
  settings,
  explanation,
  weekStart,
  today,
  onDone,
}: {
  view: SessionView;
  initialTo: Placement | null;
  allViews: readonly SessionView[];
  templates: readonly Template[];
  settings: ScheduleSettings;
  explanation?: string;
  weekStart: string;
  today: string;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const [to, setTo] = useState<Placement>(
    initialTo ?? {
      date: view.session.date,
      slot: view.session.slot,
    },
  );
  const [saving, setSaving] = useState(false);
  const movable = view.session.status === "planned";
  const style = modalityStyles[view.session.modality];
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const moving = movable && !samePlacement(to, view.session);
  const evaluation = useMemo(
    () =>
      moving
        ? evaluateMove(allViews, templates, settings, view.session.id, to)
        : null,
    [moving, allViews, templates, settings, view.session.id, to],
  );
  const hasWarnings =
    evaluation !== null &&
    (evaluation.violations.length > 0 || evaluation.penalties.length > 0);

  const move = async (placement: Placement) => {
    setSaving(true);
    try {
      await moveSession(localDb, view.session, view.planned, placement);
      syncSoon();
      onDone();
    } finally {
      setSaving(false);
    }
  };

  const moveAndReplan = async (placement: Placement) => {
    setSaving(true);
    try {
      await applyReplanForMove(
        localDb,
        allViews,
        templates,
        settings,
        weekStart,
        today,
        view.session.id,
        placement,
      );
      syncSoon();
      onDone();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <p className="flex flex-wrap gap-x-2 text-fg-muted">
        <span className={`font-medium ${style.text}`}>{style.label}</span>
        <span className="tabular-nums">{sessionSummary(view)}</span>
      </p>
      {explanation && <p className="text-sm text-fg-muted">{explanation}</p>}
      {isMoved(view) && (
        <p className="text-fg-muted">
          Planned for {formatLongDate(view.planned.date)},{" "}
          {SLOT_LABELS[view.planned.slot]}.
        </p>
      )}
      {movable ? (
        <>
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold">Day</h3>
            <ChipGroup
              type="single"
              label="Day"
              modality={view.session.modality}
              options={days.map((date) => ({
                value: date,
                label: formatShortDay(date),
              }))}
              value={to.date}
              onValueChange={(date) => setTo({ ...to, date })}
            />
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold">Time</h3>
            <ChipGroup
              type="single"
              label="Time"
              modality={view.session.modality}
              options={DAY_SLOTS.map((slot) => ({
                value: slot,
                label: SLOT_LABELS[slot],
              }))}
              value={to.slot}
              onValueChange={(slot) => setTo({ ...to, slot })}
            />
          </section>
          {hasWarnings && evaluation && (
            <div
              role="alert"
              className="flex flex-col gap-1 rounded-xl border border-border bg-surface-raised p-3 text-sm"
            >
              <p className="font-semibold">
                Constraint warnings (you can still override)
              </p>
              <ul className="list-disc pl-4 text-fg-muted">
                {evaluation.violations.map((v, i) => (
                  <li key={`v-${i}`}>{v}</li>
                ))}
                {evaluation.penalties.map((p, i) => (
                  <li key={`p-${i}`}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          <button
            type="button"
            className={`${buttonBase} min-h-tap ${style.fill}`}
            disabled={saving || samePlacement(to, view.session)}
            onClick={() => void move(to)}
          >
            Move
          </button>
          <button
            type="button"
            className={`${button} min-h-tap`}
            disabled={saving || samePlacement(to, view.session)}
            onClick={() => void moveAndReplan(to)}
          >
            Replan around this slot
          </button>
          {isMoved(view) && (
            <button
              type="button"
              className={`${button} min-h-tap`}
              disabled={saving}
              onClick={() => void move(view.planned)}
            >
              Put back
            </button>
          )}
        </>
      ) : (
        <p className="text-fg-muted">
          {statusLabel(view)} sessions stay where they are.
        </p>
      )}
      <button
        type="button"
        className={`${button} min-h-tap`}
        onClick={() => void navigate(`/session/${view.session.id}`)}
      >
        {view.inProgress ? "Resume session" : "Open session"}
      </button>
    </>
  );
}

function AlternatePlansSheet({
  options,
  allViews,
  settings,
  weekStart,
  today,
  onDone,
}: {
  options: readonly ScheduleCandidate[];
  allViews: readonly SessionView[];
  settings: ScheduleSettings;
  weekStart: string;
  today: string;
  onDone: () => void;
}) {
  const [applying, setApplying] = useState(false);
  const apply = async (candidate: ScheduleCandidate) => {
    setApplying(true);
    try {
      await applyScheduleOption(
        localDb,
        allViews,
        settings,
        weekStart,
        today,
        candidate,
      );
      syncSoon();
      onDone();
    } finally {
      setApplying(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">
        Completed, past, and race sessions stay pinned. Pick a layout for
        remaining sessions.
      </p>
      <ul className="flex flex-col gap-2">
        {options.map((option, index) => (
          <li
            key={index}
            className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                {index === 0 ? "Best plan" : `Alternate ${index}`}
              </span>
              <button
                type="button"
                className={`${button} min-h-tap`}
                disabled={applying}
                onClick={() => void apply(option)}
              >
                Apply
              </button>
            </div>
            <p className="text-sm text-fg-muted">
              {option.penalties.length === 0
                ? "All constraints satisfied."
                : option.penalties.join(" · ")}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReplanSheet({
  replan,
  allViews,
  settings,
  weekStart,
  today,
  onDone,
}: {
  replan: ReplanWeekResult;
  allViews: readonly SessionView[];
  settings: ScheduleSettings;
  weekStart: string;
  today: string;
  onDone: () => void;
}) {
  const [applying, setApplying] = useState(false);
  const titleOf = (id: string) =>
    allViews.find((v) => v.session.id === id)?.title ?? id;
  const apply = async () => {
    setApplying(true);
    try {
      await applyReplanResult(
        localDb,
        allViews,
        settings,
        weekStart,
        today,
        replan,
      );
      syncSoon();
      onDone();
    } finally {
      setApplying(false);
    }
  };
  const hasActionableChanges =
    replan.moved.length > 0 || replan.dropped.some((d) => !d.missed);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">
        Completed, past, and race sessions stay pinned. Missed sessions are
        never stacked as make-up volume.
      </p>
      {replan.moved.length === 0 && replan.dropped.length === 0 ? (
        <p className="text-sm text-fg-muted">
          Remaining sessions are already in their best slots.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {replan.moved.map((m) => (
            <li
              key={`m-${m.key}`}
              className="rounded-xl border border-border bg-surface p-2"
            >
              <span className="font-medium">{titleOf(m.key)}:</span> {m.reason}
            </li>
          ))}
          {replan.dropped.map((d) => (
            <li
              key={`d-${d.key}`}
              className="rounded-xl border border-border bg-surface p-2"
            >
              <span className="font-medium">{titleOf(d.key)}:</span> {d.reason}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className={`${button} min-h-tap`}
        disabled={applying || !hasActionableChanges}
        onClick={() => void apply()}
      >
        Apply replan
      </button>
    </div>
  );
}

const readTemplates = () => localDb.rows("template").toArray();

function Plan({
  weekStart,
  today,
  settings,
}: {
  weekStart: string;
  today: string;
  settings: ScheduleSettings;
}) {
  const [params, setParams] = useSearchParams();
  const filter = readFilter(params);
  const query = useCallback(() => weekPlan(weekStart), [weekStart]);
  const plan = useLiveQuery<WeekPlan | undefined>(query, undefined);
  const templates = useLiveQuery<Template[]>(readTemplates, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingDrop, setPendingDrop] = useState<Placement | null>(null);
  const [dragTarget, setDragTarget] = useState<Placement | null>(null);
  const [showAlternates, setShowAlternates] = useState(false);
  const [showReplan, setShowReplan] = useState(false);

  const allViews = useMemo(
    () =>
      plan
        ? plan.days.flatMap((day) => [...day.slots.am, ...day.slots.pm])
        : [],
    [plan],
  );
  const schedule = useMemo(
    () => computeWeekSchedules(allViews, templates, settings, weekStart, today),
    [allViews, templates, settings, weekStart, today],
  );

  if (!plan) {
    return (
      <Loading label="Loading this week">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </Loading>
    );
  }
  const empty = allViews.length === 0;
  const hasMovable = allViews.some(
    (v) =>
      v.session.status === "planned" &&
      !v.inProgress &&
      v.session.date >= today &&
      !isRaceSession(v, settings),
  );
  const selected = allViews.find((view) => view.session.id === selectedId);

  const handleDropSlot = (sessionId: string, to: Placement) => {
    const view = allViews.find((v) => v.session.id === sessionId);
    if (!view || view.session.status !== "planned" || view.inProgress) return;
    if (samePlacement(view.session, to)) return;
    const evaluation = evaluateMove(
      allViews,
      templates,
      settings,
      sessionId,
      to,
    );
    if (
      evaluation.violations.length === 0 &&
      evaluation.penalties.length === 0
    ) {
      void moveSession(localDb, view.session, view.planned, to).then(() =>
        syncSoon(),
      );
      return;
    }
    setPendingDrop(to);
    setSelectedId(sessionId);
  };

  return (
    <>
      <div className="-mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-fg-muted">
          {formatWeekRange(weekStart)}
          {(plan.week?.type === "deload" || plan.week?.type === "taper") && (
            <span className="rounded-full bg-surface-raised px-2 text-sm font-medium text-fg">
              {plan.week.type === "taper" ? "Taper week" : "Deload week"}
            </span>
          )}
        </p>
        {hasMovable && (
          <div className="flex items-center gap-2">
            {schedule.replan &&
              (schedule.replan.moved.length > 0 ||
                schedule.replan.dropped.length > 0) && (
                <button
                  type="button"
                  className={`${button} min-h-tap text-sm`}
                  onClick={() => setShowReplan(true)}
                >
                  Replan remaining
                </button>
              )}
            {schedule.options.length > 1 && (
              <button
                type="button"
                className={`${button} min-h-tap text-sm`}
                onClick={() => setShowAlternates(true)}
              >
                Alternate plans
              </button>
            )}
          </div>
        )}
      </div>
      <ChipGroup
        type="single"
        label="Show"
        options={FILTERS}
        value={filter}
        onValueChange={(next) =>
          setParams(next === "all" ? {} : { show: next }, { replace: true })
        }
      />
      <Tally tally={plan.tally} filter={filter} />
      <TrainingLoadCard weekStart={weekStart} filter={filter} />
      {empty ? (
        <p className={`${card} text-fg-muted`}>
          Nothing planned this week yet.
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          <div
            aria-hidden="true"
            className="grid grid-cols-[3rem_1fr_1fr] gap-2 px-2 text-sm font-semibold text-fg-muted"
          >
            <span />
            <span>AM</span>
            <span>PM</span>
          </div>
          <ol aria-label="Days" className="flex flex-col gap-1">
            {plan.days.map((day) => (
              <Day
                key={day.date}
                day={day}
                today={today}
                filter={filter}
                dragTarget={dragTarget}
                onSelect={(view) => {
                  setPendingDrop(null);
                  setSelectedId(view.session.id);
                }}
                onDragStart={() => setDragTarget(null)}
                onDragTarget={setDragTarget}
                onDropSlot={handleDropSlot}
              />
            ))}
          </ol>
        </div>
      )}
      {(filter === "all" || filter === "lift") && (
        <LastWeekLiftReview weekStart={weekStart} />
      )}
      {(filter === "all" || filter === "climb") && (
        <LastWeekClimbReview weekStart={weekStart} />
      )}
      <BottomSheet
        title={selected?.title ?? ""}
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
            setPendingDrop(null);
          }
        }}
      >
        {selected && (
          <MoveForm
            key={`${selected.session.id}:${pendingDrop ? `${pendingDrop.date}:${pendingDrop.slot}` : ""}`}
            view={selected}
            initialTo={pendingDrop}
            allViews={allViews}
            templates={templates}
            settings={settings}
            explanation={schedule.explanations.get(selected.session.id)}
            weekStart={weekStart}
            today={today}
            onDone={() => {
              setSelectedId(null);
              setPendingDrop(null);
            }}
          />
        )}
      </BottomSheet>
      <BottomSheet
        title="Alternate plans"
        open={showAlternates}
        onOpenChange={setShowAlternates}
      >
        <AlternatePlansSheet
          options={schedule.options}
          allViews={allViews}
          settings={settings}
          weekStart={weekStart}
          today={today}
          onDone={() => setShowAlternates(false)}
        />
      </BottomSheet>
      <BottomSheet
        title="Replan remaining days"
        open={showReplan && schedule.replan !== null}
        onOpenChange={setShowReplan}
      >
        {schedule.replan && (
          <ReplanSheet
            replan={schedule.replan}
            allViews={allViews}
            settings={settings}
            weekStart={weekStart}
            today={today}
            onDone={() => setShowReplan(false)}
          />
        )}
      </BottomSheet>
    </>
  );
}

export function Week() {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  return (
    <Screen title="Week">
      {today ? (
        <Plan
          weekStart={weekStartOf(today)}
          today={today}
          settings={settings}
        />
      ) : (
        <Loading label="Loading this week">
          <Skeleton className="h-64 w-full" />
        </Loading>
      )}
    </Screen>
  );
}
