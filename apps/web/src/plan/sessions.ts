import {
  formatAmount,
  formatPace,
  type ClimbPrescription,
  type LiftItem,
  type PaceZone,
  type RunPrescription,
  type RunTargets as PlannedRun,
} from "@workout-app/engine";
import {
  addDays,
  dropOverrideDataSchema,
  liftCombinations,
  moveOverrideDataSchema,
  sessionLogId,
  DAY_SLOTS,
  weekId,
  weekStartOf,
  type DaySlot,
  type Modality,
  type PlannedItem,
  type PlannedSession,
  type PlanOverride,
  type SessionLog,
  type Week,
} from "@workout-app/shared";
import { localDb } from "../sync";
import {
  latestMoves,
  placeSession,
  samePlacement,
  type Placement,
} from "./moves";

/** A planned session with what the screens show about it. */
export type SessionView = {
  /** The session where it sits now, after any move by hand. */
  session: PlannedSession;
  /** Where the plan put it. */
  planned: Placement;
  inProgress: boolean;
  title: string;
  /** Live items, in order. */
  items: PlannedItem[];
  /** Names of the items' exercises, by id. */
  exerciseNames: Map<string, string>;
  combinedWith?: string[];
  combinedIntent?: PlannedSession["intent"];
  combineCandidates: { id: string; title: string }[];
  /** Why a replan moved it, if its live move override records a reason. */
  moveReason?: string;
  /** Why a replan dropped it, if its live drop override records a reason. */
  dropReason?: string;
};

/**
 * Why a session's placement or status changed, or `null` when nothing to say:
 * a replan drop or move's stated reason, a by-hand move, or a missed session
 * the week will drop rather than stack as make-up volume.
 */
export function changeReason(view: SessionView, today: string): string | null {
  if (view.session.status === "skipped") {
    return (
      view.dropReason ??
      "Dropped from the plan by an earlier replan; the reason wasn't saved."
    );
  }
  if (
    view.session.status === "planned" &&
    !view.inProgress &&
    view.session.date < today
  ) {
    return "Missed — skipped instead of stacking make-up volume.";
  }
  if (!samePlacement(view.session, view.planned)) {
    return view.moveReason ?? "Moved by you.";
  }
  return null;
}

// Item targets are the engine's prescription minus its reasons (#47).
export type LiftTargets = Omit<LiftItem, "exerciseId" | "reasons">;
/** Plans from before the running engine (`stub-1`) have no paces or reps. */
export type RunTargets = Omit<RunPrescription, "reasons"> &
  Partial<
    Pick<PlannedRun, "pace" | "minutes" | "quality" | "strides" | "trial">
  >;
export type ClimbTargets = Omit<ClimbPrescription, "reasons">;

const WORKOUT_NAMES: Record<string, string> = {
  easy: "Easy run",
  threshold: "Threshold run",
  intervals: "Intervals",
  long: "Long run",
  time_trial: "Time trial",
  cross_train: "Cross-training",
  limit: "Limit climb",
  volume: "Volume climb",
};

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** "Push A" from the template, else from the workout type (`push_a` → "Push A"). */
export function sessionTitle(
  session: Pick<PlannedSession, "workoutType">,
  templateName: string | null,
): string {
  if (templateName) return templateName;
  return (
    WORKOUT_NAMES[session.workoutType] ??
    session.workoutType
      .split("_")
      .map((word) => (word.length === 1 ? word.toUpperCase() : word))
      .map(capitalize)
      .join(" ")
  );
}

/** `3`, or `3–5` for a real range. */
export const formatRange = <T extends number | string>({
  min,
  max,
}: {
  min: T;
  max: T;
}) => (min === max ? `${min}` : `${min}–${max}`);

/** The planned climbing work in a form shared by Today, Plan and the player. */
export function climbDetail(climb: ClimbTargets): string[] {
  const format = climb.format ?? null;
  const grades = climb.grades ? formatRange(climb.grades) : null;
  const problems = climb.problems
    ? `${formatRange(climb.problems)} problems`
    : null;
  const rounds = climb.rounds ?? null;

  if (format === "pyramid") {
    return ["Pyramid", grades, problems].filter(
      (part): part is string => typeof part === "string",
    );
  }
  if (format === "4x4") {
    return [
      "4×4",
      grades,
      problems && rounds !== null ? `${problems} × ${rounds} rounds` : problems,
    ].filter((part): part is string => typeof part === "string");
  }

  const maxHardAttempts = climb.maxHardAttempts ?? null;
  return [
    grades,
    problems,
    maxHardAttempts !== null ? `up to ${maxHardAttempts} hard attempts` : null,
  ].filter((part): part is string => typeof part === "string");
}

const formatRest = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/** `3 × 6–10 · 60 lb · RIR 2 · rest 2:30` */
export function liftDetail(
  t: LiftTargets & { dropped?: boolean },
  timed = false,
  basis?: "per dumbbell" | "total" | null,
): string {
  if (t.dropped) return "Dropped (pain)";
  const reps =
    t.repMin === t.repMax ? `${t.repMin}` : `${t.repMin}–${t.repMax}`;
  return [
    `${t.sets} × ${reps}${timed ? " s" : ""}`,
    t.load &&
      `${formatAmount(t.load.value, t.load.unit)}${basis ? ` ${basis}` : ""}`,
    t.band,
    t.targetRir !== null && `RIR ${t.targetRir}`,
    `rest ${formatRest(t.restSec)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const ZONE_NAMES: Record<PaceZone, string> = {
  easy: "easy",
  marathon: "marathon",
  threshold: "threshold",
  interval: "interval",
  repetition: "repetition",
};

const formatMinutes = (minutes: number) =>
  minutes % 1 === 0 ? `${minutes} min` : formatRest(minutes * 60);

/** `4.2 mi · about 38 min · 3 × 6 min (1:30 jog) · threshold 6:46–7:00/mi · RPE 7` */
export function runDetail(run: RunTargets): string[] {
  const unit = run.distance?.unit;
  const reps = run.quality?.reps;
  return [
    run.distance
      ? formatAmount(run.distance.value, run.distance.unit)
      : "By feel",
    run.minutes != null && `about ${run.minutes} min`,
    run.trial &&
      `${formatAmount(run.trial.distance.value, run.trial.distance.unit)} all-out${run.trial.goalSec === null ? "" : `, goal ${formatPace(run.trial.goalSec)}`}`,
    reps &&
      `${reps.count} × ${formatMinutes(reps.minutes)}${reps.recoveryMinutes > 0 ? ` (${formatMinutes(reps.recoveryMinutes)} jog)` : ""}`,
    run.pace &&
      unit &&
      `${ZONE_NAMES[run.pace.zone]} ${formatPace(run.pace.min)}–${formatPace(run.pace.max)}/${unit}`,
    `RPE ${formatRange(run.targetRpe)}`,
    run.strides && `${run.strides.count} × ${run.strides.seconds} s strides`,
  ].filter((part): part is string => typeof part === "string");
}

/** One line about a session's targets for the Today card. */
export function sessionSummary({ session, items }: SessionView): string {
  if (session.modality === "lift") {
    const exercises = items.filter(
      (i) =>
        i.kind === "exercise" && !(i.targets as { dropped?: boolean }).dropped,
    );
    if (exercises.length === 0) return "No exercises yet";
    const sets = exercises.reduce(
      (sum, i) => sum + (i.targets as LiftTargets).sets,
      0,
    );
    return `${exercises.length} exercise${exercises.length === 1 ? "" : "s"} · ${sets} sets`;
  }
  const targets = items[0]?.targets;
  if (session.modality === "run" && targets) {
    const run = targets as RunTargets;
    return runDetail(run)
      .filter((part) => part !== "By feel")
      .join(" · ");
  }
  if (session.modality === "climb" && targets) {
    const climb = targets as ClimbTargets;
    return climbDetail(climb).join(" · ");
  }
  return "";
}

/** "Monday, November 9" for a `YYYY-MM-DD` date. */
export function formatLongDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(y!, m! - 1, d));
}

export type Placed = Pick<
  SessionView,
  "session" | "planned" | "combinedWith" | "inProgress"
> & {
  combinedInto?: string;
  started: boolean;
};

/**
 * Marks a planned session `done` once its log is finished. The server owns
 * plan rows, so the client works this out from the log instead of writing it.
 */
export async function placedSessions(includeMoved = false): Promise<Placed[]> {
  const overrides = await localDb.rows("plan_override").toArray();
  const logs = await localDb.rows("session_log").toArray();
  const moves = latestMoves(overrides);
  const sessions = (await localDb.rows("planned_session").toArray()).filter(
    (s) => s.deletedAt === null && (includeMoved || s.status !== "moved"),
  );
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const byLogId = new Map(
    logs.filter((l) => l.deletedAt === null).map((l) => [l.id, l]),
  );
  const combinations = liftCombinations(
    overrides,
    sessions,
    logs,
    await localDb.rows("set_log").toArray(),
  );
  const absorbed = new Map(
    [...combinations].flatMap(([primary, others]) =>
      others.map((other) => [other, primary] as const),
    ),
  );
  return sessions.map((s) => {
    const combinedInto = absorbed.get(s.id);
    const primary = combinedInto ? byId.get(combinedInto)! : s;
    const log = byLogId.get(sessionLogId(primary.id));
    const finished = log != null && log.endedAt !== null;
    const { date, slot } = placeSession(primary, moves);
    return {
      session: {
        ...s,
        date,
        slot,
        status: finished ? "done" : s.status,
      },
      planned: { date: s.date, slot: s.slot },
      combinedWith: combinations.get(s.id),
      combinedInto,
      started: log != null,
      inProgress: s.status === "planned" && log?.endedAt === null,
    };
  });
}

/** A planned session of a week with what reviews count about it. */
export type WeekEntry = {
  sessionId: string;
  modality: Modality;
  /** Where the session sits, after any move by hand. */
  date: string;
  /** The date a finished log covers it, or null while it isn't done. */
  doneOn: string | null;
  skipped: boolean;
};

/**
 * One entry per live planned session sitting in the week starting `weekStart`
 * (moved sessions excluded by {@link placedSessions}), shared by the debrief's
 * week standing and the weekly review's compliance. A `done` status without a
 * finished log counts as done on its own date; a combined lift's other
 * sessions are covered by the primary's log.
 */
export async function weekSessionEntries(
  weekStart: string,
  liveLogs?: readonly SessionLog[],
): Promise<WeekEntry[]> {
  const logsById = new Map(
    (
      liveLogs ??
      (await localDb.rows("session_log").toArray()).filter(
        (log) => log.deletedAt === null,
      )
    ).map((log) => [log.id, log]),
  );
  return (await placedSessions())
    .filter(
      (p) =>
        p.session.date >= weekStart && p.session.date <= addDays(weekStart, 6),
    )
    .map((p) => {
      const primaryId = p.combinedInto ?? p.session.id;
      const covering = logsById.get(sessionLogId(primaryId));
      return {
        sessionId: p.session.id,
        modality: p.session.modality,
        date: p.session.date,
        doneOn:
          covering?.endedAt != null
            ? covering.localDate
            : p.session.status === "done"
              ? p.session.date
              : null,
        skipped: p.session.status === "skipped",
      };
    });
}

const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d);
};

/** "Mon 9" for a `YYYY-MM-DD` date. */
export function formatShortDay(date: string): string {
  const parts = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  }).formatToParts(utc(date));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("weekday")} ${part("day")}`;
}

/** "Nov 9 – Dec 6" from `from` to `to`, inclusive. */
export function formatDateRange(from: string, to: string): string {
  const format = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `${format.format(utc(from))} – ${format.format(utc(to))}`;
}

/** "Nov 9 – Nov 15" for the week starting `weekStart`. */
export const formatWeekRange = (weekStart: string) =>
  formatDateRange(weekStart, addDays(weekStart, 6));

/** Each session's stated reason from its latest live override of `kind`. */
function overrideReasons(
  overrides: readonly PlanOverride[],
  kind: "move" | "drop",
): Map<string, string> {
  const schema =
    kind === "move" ? moveOverrideDataSchema : dropOverrideDataSchema;
  const latest = new Map<string, PlanOverride>();
  for (const o of overrides) {
    if (
      o.kind !== kind ||
      o.plannedSessionId === null ||
      o.deletedAt !== null ||
      o.supersededAt !== null
    )
      continue;
    const current = latest.get(o.plannedSessionId);
    if (!current || o.updatedAt > current.updatedAt) {
      latest.set(o.plannedSessionId, o);
    }
  }
  const reasons = new Map<string, string>();
  for (const [sessionId, o] of latest) {
    const data = schema.safeParse(o.data);
    if (data.success && data.data.reason) {
      reasons.set(sessionId, data.data.reason);
    }
  }
  return reasons;
}

async function views(placed: Placed[]): Promise<SessionView[]> {
  const overrides = await localDb.rows("plan_override").toArray();
  const moveReasons = overrideReasons(overrides, "move");
  const dropReasons = overrideReasons(overrides, "drop");
  const sessions = placed.map((p) => p.session);
  const ids = new Set(sessions.map((s) => s.id));
  const items = (await localDb.rows("planned_item").toArray())
    .filter((i) => i.deletedAt === null && ids.has(i.plannedSessionId))
    .sort((a, b) => a.position - b.position);
  const templates = await localDb
    .rows("template")
    .bulkGet(sessions.flatMap((s) => (s.templateId ? [s.templateId] : [])));
  const names = new Map(
    templates.flatMap((t) =>
      t && t.deletedAt === null ? [[t.id, t.name]] : [],
    ),
  );
  const exercises = await localDb
    .rows("exercise")
    .bulkGet(items.flatMap((i) => (i.exerciseId ? [i.exerciseId] : [])));
  const exerciseNames = new Map(
    exercises.flatMap((e) => (e ? [[e.id, e.name]] : [])),
  );
  const titleOf = (s: PlannedSession) =>
    sessionTitle(s, (s.templateId && names.get(s.templateId)) || null);
  const available = ({
    session,
    combinedInto,
    combinedWith,
    started,
  }: Placed) =>
    session.modality === "lift" &&
    session.status === "planned" &&
    !started &&
    !combinedInto &&
    !combinedWith?.length;
  const canAddOthers = ({ session, combinedInto, started }: Placed) =>
    session.modality === "lift" &&
    session.status === "planned" &&
    !started &&
    !combinedInto;
  return placed
    .filter((p) => !p.combinedInto)
    .map((p) => {
      const { session, planned, combinedWith, inProgress } = p;
      const candidates = canAddOthers(p)
        ? placed.filter(
            (next) =>
              next !== p &&
              available(next) &&
              samePlacement(session, next.session),
          )
        : [];
      const otherIds = combinedWith ?? [];
      const otherSessions = otherIds
        .map((id) => sessions.find((s) => s.id === id))
        .filter((s): s is PlannedSession => s !== undefined);
      const intentRank = { key: 2, support: 1, recovery: 0 } as const;
      const combinedIntent =
        otherSessions.length > 0
          ? [session, ...otherSessions].reduce(
              (best, next) =>
                intentRank[next.intent] > intentRank[best] ? next.intent : best,
              session.intent,
            )
          : undefined;
      const titles = [
        titleOf(session),
        ...otherSessions.map((other) => titleOf(other)),
      ];
      return {
        session,
        planned,
        combinedWith,
        combinedIntent,
        inProgress,
        moveReason: moveReasons.get(session.id),
        dropReason: dropReasons.get(session.id),
        combineCandidates: candidates.map(({ session: candidate }) => ({
          id: candidate.id,
          title: titleOf(candidate),
        })),
        title: titles.join(" + "),
        items: [session.id, ...otherIds].flatMap((id) =>
          items.filter((item) => item.plannedSessionId === id),
        ),
        exerciseNames,
      };
    });
}

export type DayPlan = {
  /** The week `date` falls in, if it's been planned. */
  week: Week | null;
  slots: Record<DaySlot, SessionView[]>;
};

const bySlot = (all: SessionView[]) =>
  Object.fromEntries(
    DAY_SLOTS.map((slot) => [
      slot,
      all
        .filter((v) => v.session.slot === slot)
        .sort((a, b) => a.session.modality.localeCompare(b.session.modality)),
    ]),
  ) as Record<DaySlot, SessionView[]>;

async function readWeek(weekStart: string): Promise<Week | null> {
  const week = await localDb.rows("week").get(weekId(weekStart));
  return week && week.deletedAt === null ? week : null;
}

/**
 * The sessions on `date` by slot, where the owner put them, leaving out
 * deleted ones and ones marked `moved`.
 */
export async function dayPlan(date: string): Promise<DayPlan> {
  const placed = (await placedSessions()).filter(
    (p) => p.session.date === date,
  );
  return {
    week: await readWeek(weekStartOf(date)),
    slots: bySlot(await views(placed)),
  };
}

/** Planned and finished sessions in a week, per modality. */
export type WeekTally = Record<Modality, { planned: number; done: number }>;

export type WeekPlan = {
  week: Week | null;
  /** Monday to Sunday. */
  days: { date: string; slots: Record<DaySlot, SessionView[]> }[];
  tally: { last: WeekTally; current: WeekTally };
};

const inWeek = (weekStart: string, date: string) =>
  date >= weekStart && date <= addDays(weekStart, 6);

/**
 * The week starting Monday `weekStart`, day by day, with the sessions where
 * the owner put them, plus how many were planned and done this week and last.
 * "Done" counts finished session logs on the week's dates.
 */
export async function weekPlan(weekStart: string): Promise<WeekPlan> {
  const placed = await placedSessions();
  const logs = (await localDb.rows("session_log").toArray()).filter(
    (l) => l.deletedAt === null && l.endedAt !== null,
  );
  const absorbed = new Set(
    placed.filter((p) => p.combinedInto).map((p) => p.session.id),
  );
  const tally = (start: string): WeekTally => {
    const count = (modality: Modality) => ({
      planned: placed.filter(
        (p) => p.session.modality === modality && inWeek(start, p.session.date),
      ).length,
      done: logs.reduce((sum, l) => {
        if (
          l.modality !== modality ||
          !inWeek(start, l.localDate) ||
          (l.plannedSessionId !== null && absorbed.has(l.plannedSessionId))
        )
          return sum;
        const others =
          placed.find((p) => p.session.id === l.plannedSessionId)?.combinedWith
            ?.length ?? 0;
        return sum + 1 + others;
      }, 0),
    });
    return {
      lift: count("lift"),
      run: count("run"),
      climb: count("climb"),
      mobility: count("mobility"),
    };
  };
  const all = await views(
    placed.filter((p) => inWeek(weekStart, p.session.date)),
  );
  return {
    week: await readWeek(weekStart),
    days: Array.from({ length: 7 }, (_, i) => {
      const date = addDays(weekStart, i);
      return {
        date,
        slots: bySlot(all.filter((v) => v.session.date === date)),
      };
    }),
    tally: { last: tally(addDays(weekStart, -7)), current: tally(weekStart) },
  };
}

/** A live planned session where it sits now, or `null` if there's no such session. */
export async function readSession(id: string): Promise<SessionView | null> {
  const placed = await placedSessions(true);
  const row = placed.find((p) => p.session.id === id);
  if (!row) return null;
  const siblings = placed.filter((p) => samePlacement(row.session, p.session));
  return (
    (await views(siblings)).find(
      (v) => v.session.id === (row.combinedInto ?? id),
    ) ?? null
  );
}
