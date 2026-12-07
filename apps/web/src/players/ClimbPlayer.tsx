import {
  ENGINE_CONFIG,
  disciplineOf,
  GRADE_SCALES,
  gradeIndex,
} from "@workout-app/engine";
import {
  ASCENT_STYLES,
  type Ascent,
  type AscentStyle,
  type ClimbDiscipline,
} from "@workout-app/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { BottomSheet } from "../components/BottomSheet";
import { ChipGroup } from "../components/ChipGroup";
import { Stepper } from "../components/Stepper";
import { WhyThisSheet } from "../components/WhyThisSheet";
import {
  climbDetail,
  formatRange,
  type ClimbTargets,
  type SessionView,
} from "../plan/sessions";
import { climbDrillsFor } from "../content/climb-content";
import { readSettings } from "../settings/settings";
import { localDb, syncSoon } from "../sync";
import { button, buttonBase, card, input } from "../ui";
import { useLiveQuery } from "../use-live-query";
import {
  CLIMB_TAGS,
  describeAscent,
  discardClimb,
  editAscent,
  hardestSend,
  readScale,
  rememberScale,
  isSend,
  logAscent,
  plural,
  pyramid,
  readClimbSession,
  removeAscent,
  startClimb,
  STYLE_LABELS,
  type AscentEntry,
  type ClimbSession,
  type ProjectView,
} from "./climb-log";
import { DiscardSheet } from "./DiscardSheet";
import { FinishSheet } from "./FinishSheet";
import { StretchChecklist } from "./StretchChecklist";
import { WarmupChecklist } from "./WarmupChecklist";
import { formatDuration } from "./run-log";

const HOLD_MS = 500;

const STYLE_OPTIONS = ASCENT_STYLES.map((style) => ({
  value: style,
  label: STYLE_LABELS[style],
}));
const TAG_OPTIONS = CLIMB_TAGS.map((tag) => ({ value: tag, label: tag }));

function PlannedClimb({ view }: { view: SessionView }) {
  if (view.items.length === 0) {
    return (
      <p className={`${card} text-fg-muted`}>
        Nothing is planned for this session yet.
      </p>
    );
  }
  const whyEntries = view.items.map((item) => ({
    exerciseName: view.title,
    target: climbDetail(item.targets as ClimbTargets).join(" · "),
    reasons: item.reasons,
  }));
  const seenDrills = new Set<string>();
  const drills = view.items.flatMap((item) =>
    climbDrillsFor(item.targets as ClimbTargets).filter((drill) => {
      if (seenDrills.has(drill.id)) return false;
      seenDrills.add(drill.id);
      return true;
    }),
  );
  return (
    <section className={`${card} flex flex-col gap-2`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Planned climb</h2>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <WhyThisSheet
            ariaLabel={`Why this? ${view.title}`}
            entries={whyEntries}
          />
          {drills.map((drill) => (
            <BottomSheet
              key={drill.id}
              title={drill.title}
              trigger={
                <button
                  type="button"
                  className={`${button} min-h-tap`}
                  aria-label={`How to: ${drill.title}`}
                >
                  How to
                </button>
              }
            >
              <p>{drill.summary}</p>
              <img
                className="mx-auto max-h-40 w-full max-w-sm object-contain"
                src={drill.diagram.src}
                alt={drill.diagram.alt}
              />
              <ol className="list-decimal space-y-2 pl-5">
                {drill.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
              <section>
                <h3 className="mb-2 font-semibold">Cues</h3>
                <ul className="list-disc space-y-1 pl-5">
                  {drill.cues.map((cue) => (
                    <li key={cue}>{cue}</li>
                  ))}
                </ul>
              </section>
            </BottomSheet>
          ))}
        </div>
      </div>
      <ul aria-label="Planned climb" className="flex flex-col gap-1">
        {view.items.map((item) => {
          const climb = item.targets as ClimbTargets;
          const layout = climb.layout ?? null;
          const grades = climb.grades ?? null;
          const warmup = climb.warmup ?? null;
          const restSec = climb.restSec ?? null;
          const rounds = climb.rounds ?? null;
          const backoff = climb.backoff ?? null;
          const maxHardAttempts = climb.maxHardAttempts ?? null;
          const between =
            climb.format === "pyramid"
              ? "between problems"
              : climb.format === "4x4"
                ? "between rounds"
                : "between attempts";
          return (
            <li key={item.id} className="flex flex-col">
              {warmup && (
                <span className="text-fg-muted tabular-nums">
                  Warm-up: {formatRange(warmup.problems)} problems{" "}
                  {formatRange(warmup.grades)}
                </span>
              )}
              <span className="font-medium tabular-nums">
                {layout?.length
                  ? layout
                      .map(({ grade, problems }) => `${problems} at ${grade}`)
                      .join(" · ")
                  : grades
                    ? formatRange(grades)
                    : "Grades by feel"}
              </span>
              <span className="text-fg-muted tabular-nums">
                {[
                  `${formatRange(climb.problems)} problems${rounds !== null ? ` × ${rounds} rounds` : ""}`,
                  maxHardAttempts !== null &&
                    `up to ${maxHardAttempts} hard attempts`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {restSec && (
                <span className="text-fg-muted tabular-nums">
                  Rest{" "}
                  {formatRange({
                    min: restSec.min / 60,
                    max: restSec.max / 60,
                  })}{" "}
                  min {between}
                </span>
              )}
              {backoff && (
                <span className="text-fg-muted tabular-nums">
                  Back-off: {formatRange(backoff.problems)} problems{" "}
                  {formatRange(backoff.grades)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function HardAttemptCounter({
  targets,
  ascents,
}: {
  targets: ClimbTargets | undefined;
  ascents: readonly Ascent[];
}) {
  const maxHardAttempts = targets?.maxHardAttempts ?? null;
  const hardFrom = targets?.hardFrom ?? null;
  if (!targets || maxHardAttempts === null || hardFrom === null) return null;

  const hardFromIndex = gradeIndex(targets.discipline, hardFrom);
  const count =
    hardFromIndex === null
      ? 0
      : ascents.reduce((total, ascent) => {
          if (disciplineOf(ascent.grade) !== targets.discipline) return total;
          const index = gradeIndex(targets.discipline, ascent.grade);
          return index !== null && index >= hardFromIndex
            ? total + ascent.attempts
            : total;
        }, 0);

  return (
    <p role="status" className="text-sm text-fg-muted tabular-nums">
      <span>
        Hard attempts: {count} of {maxHardAttempts} (hard means {hardFrom} or
        harder)
      </span>
      {count >= maxHardAttempts ? (
        <span className="block">Cap reached: finish on easier climbs.</span>
      ) : (
        count >= ENGINE_CONFIG.climb.hardAttemptsFrom && (
          <span className="block">Stop once quality drops.</span>
        )
      )}
    </p>
  );
}

/** Time since the session started, from its timestamp (§3.4). */
function SessionClock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <p className="text-2xl font-semibold tabular-nums">
      <span className="sr-only">Session time </span>
      <span role="timer">{formatDuration(sec)}</span>
    </p>
  );
}

/** Tap to log a send; hold to open the sheet for flash, attempts and tags. */
function GradeChip({
  grade,
  onTap,
  onHold,
}: {
  grade: string;
  onTap: () => void;
  onHold: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <button
      type="button"
      className="min-h-tap min-w-tap touch-manipulation select-none rounded-full bg-surface-raised px-4 font-medium text-fg [-webkit-touch-callout:none] active:bg-climb active:text-bg"
      onPointerDown={() => {
        held.current = false;
        cancel();
        timer.current = setTimeout(() => {
          held.current = true;
          timer.current = null;
          onHold();
        }, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        onTap();
      }}
    >
      {grade}
    </button>
  );
}

type SheetState = { initial: AscentEntry; editing: Ascent | null };

function AscentSheet({
  state,
  discipline,
  projects,
  onClose,
  onSave,
  onDelete,
}: {
  state: SheetState;
  discipline: ClimbDiscipline;
  projects: readonly ProjectView[];
  onClose: () => void;
  onSave: (entry: AscentEntry) => Promise<void>;
  onDelete: (ascent: Ascent) => Promise<void>;
}) {
  const { initial, editing } = state;
  const nameId = useId();
  const [grade, setGrade] = useState(initial.grade);
  const [style, setStyle] = useState<AscentStyle>(initial.style);
  const [attempts, setAttempts] = useState(initial.attempts);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [project, setProject] = useState(initial.projectId ?? "none");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const firstTry = style === "flash" || style === "onsight";
  const scale = disciplineOf(initial.grade) ?? discipline;
  const projectOptions = [
    { value: "none", label: "None" },
    ...projects
      .filter(
        (p) =>
          p.project.id === initial.projectId ||
          (p.project.status === "active" &&
            disciplineOf(p.project.grade) === scale),
      )
      .map((p) => ({
        value: p.project.id,
        label: `${p.project.name} (${p.project.grade})`,
      })),
    { value: "new", label: "New project" },
  ];
  const ready = project !== "new" || name.trim() !== "";

  async function run(action: () => Promise<void>) {
    setSaving(true);
    try {
      await action();
      syncSoon();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      title={editing ? `Edit ${editing.grade}` : "Log a climb"}
      open
      onOpenChange={(open) => !open && onClose()}
    >
      <ChipGroup
        type="single"
        label="Grade"
        modality="climb"
        options={GRADE_SCALES[scale].map((g) => ({ value: g, label: g }))}
        value={grade}
        onValueChange={setGrade}
      />
      <ChipGroup
        type="single"
        label="Style"
        modality="climb"
        options={STYLE_OPTIONS}
        value={style}
        onValueChange={setStyle}
      />
      {!firstTry && (
        <Stepper
          label="Attempts"
          value={attempts}
          onValueChange={setAttempts}
          min={1}
          max={99}
        />
      )}
      <ChipGroup
        type="multiple"
        label="Tags"
        modality="climb"
        options={TAG_OPTIONS}
        value={tags}
        onValueChange={setTags}
      />
      <ChipGroup
        type="single"
        label="Project"
        modality="climb"
        options={projectOptions}
        value={project}
        onValueChange={setProject}
      />
      {project === "new" && (
        <>
          <label htmlFor={nameId} className="font-medium">
            Project name
          </label>
          <input
            id={nameId}
            className={`${input} min-h-tap`}
            placeholder="e.g. Blue roof traverse"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </>
      )}
      <button
        type="button"
        className={`${buttonBase} min-h-tap bg-climb text-bg`}
        disabled={saving || !ready}
        onClick={() =>
          void run(() =>
            onSave({
              grade,
              style,
              attempts: firstTry ? 1 : attempts,
              tags,
              projectId:
                project === "none" || project === "new" ? null : project,
              newProject: project === "new" ? name : undefined,
            }),
          )
        }
      >
        {editing ? "Save" : "Log climb"}
      </button>
      {editing && (
        <button
          type="button"
          className={`${button} min-h-tap`}
          disabled={saving}
          onClick={() => void run(() => onDelete(editing))}
        >
          Delete climb
        </button>
      )}
    </BottomSheet>
  );
}

/** Sends per grade as bars, with totals and the hardest send. */
export function Pyramid({
  ascents,
  discipline,
  title = "Pyramid",
}: {
  ascents: readonly Ascent[];
  discipline: ClimbDiscipline;
  title?: string;
}) {
  const rows = pyramid(ascents, discipline);
  const most = Math.max(1, ...rows.map((r) => r.sends));
  const sends = ascents.filter((a) => isSend(a.style)).length;
  const tries = ascents.reduce((sum, a) => sum + a.attempts, 0);
  return (
    <section aria-label={title} className={`${card} flex flex-col gap-2`}>
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-fg-muted">Your sends show up here.</p>
      ) : (
        <>
          <ol className="flex flex-col gap-1">
            {rows.map((row) => (
              <li
                key={row.grade}
                aria-label={`${row.grade}: ${plural(row.sends, "send")}`}
                className="flex items-center gap-2 tabular-nums"
              >
                <span className="w-12 shrink-0">{row.grade}</span>
                <span className="flex flex-1 justify-center">
                  <span
                    aria-hidden="true"
                    className="block h-4 rounded bg-climb"
                    style={{
                      width: row.sends ? `${(row.sends / most) * 100}%` : 0,
                    }}
                  />
                </span>
                <span className="w-6 shrink-0 text-right">{row.sends}</span>
              </li>
            ))}
          </ol>
          <p className="text-fg-muted tabular-nums">
            {plural(sends, "send")} · {plural(tries, "attempt")} · hardest{" "}
            {rows[0]!.grade}
          </p>
        </>
      )}
    </section>
  );
}

const SCALE_OPTIONS: { value: ClimbDiscipline; label: string }[] = [
  { value: "boulder", label: "V-scale" },
  { value: "route", label: "YDS" },
];

/** One pyramid per grade scale, so V-scale and YDS grades never mix (#119). */
function Pyramids({
  ascents,
  discipline,
}: {
  ascents: readonly Ascent[];
  discipline: ClimbDiscipline;
}) {
  const shown = SCALE_OPTIONS.filter(
    ({ value }) =>
      value === discipline ||
      ascents.some((a) => disciplineOf(a.grade) === value),
  );
  return shown.map(({ value, label }) => (
    <Pyramid
      key={value}
      ascents={ascents.filter((a) => disciplineOf(a.grade) === value)}
      discipline={value}
      title={shown.length > 1 ? `${label} pyramid` : "Pyramid"}
    />
  ));
}

function Projects({ projects }: { projects: readonly ProjectView[] }) {
  return (
    <section aria-label="Projects" className={`${card} flex flex-col gap-2`}>
      <h2 className="font-semibold">Projects</h2>
      {projects.length === 0 ? (
        <p className="text-fg-muted">
          No projects yet. Hold a grade to start one.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {projects.map(({ project, attempts, sessions }) => (
            <li key={project.id} className="flex flex-col">
              <span className="font-medium">
                {project.name} · {project.grade}
                {project.status === "sent" && (
                  <span className="text-climb"> · Sent</span>
                )}
              </span>
              <span className="text-fg-muted tabular-nums">
                {plural(attempts, "attempt")} over {plural(sessions, "session")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AscentList({
  data,
  onEdit,
}: {
  data: ClimbSession;
  onEdit?: (ascent: Ascent) => void;
}) {
  if (data.ascents.length === 0) return null;
  return (
    <ol aria-label="This session" className="flex flex-col gap-1">
      {data.ascents.map((ascent) => {
        const project = data.projects.find(
          (p) => p.project.id === ascent.projectId,
        );
        const text = describeAscent(ascent, project?.project.name ?? null);
        return (
          <li key={ascent.id}>
            {onEdit ? (
              <button
                type="button"
                className="flex min-h-tap w-full items-center rounded-lg bg-surface-raised px-4 py-2 text-left font-medium text-fg tabular-nums active:opacity-80"
                onClick={() => onEdit(ascent)}
              >
                {text}
              </button>
            ) : (
              <span className="tabular-nums">{text}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ClimbLogger({
  view,
  data,
  discipline,
  onScale,
}: {
  view: SessionView;
  data: ClimbSession;
  discipline: ClimbDiscipline;
  onScale: (discipline: ClimbDiscipline) => void;
}) {
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [status, setStatus] = useState("");
  const targets = view.items[0]?.targets as ClimbTargets | undefined;
  const planned =
    targets?.discipline === discipline ? targets.grades : undefined;
  const blank = (grade: string): AscentEntry => ({
    grade,
    style: "send",
    attempts: 1,
    tags: [],
    projectId: null,
  });

  async function log(entry: AscentEntry) {
    const settings = await readSettings();
    await logAscent(localDb, view, entry, settings);
    syncSoon();
    setStatus(
      `Logged ${entry.grade} ${STYLE_LABELS[entry.style].toLowerCase()}.`,
    );
  }

  async function start() {
    const settings = await readSettings();
    await startClimb(localDb, view, settings);
    syncSoon();
  }

  return (
    <>
      <section
        aria-label="Log climbs"
        className={`${card} flex flex-col gap-3`}
      >
        {data.log ? (
          <SessionClock startedAt={data.log.startedAt} />
        ) : (
          <button
            type="button"
            className={`${button} min-h-tap self-start`}
            onClick={() => void start()}
          >
            Start session
          </button>
        )}
        <p className="text-fg-muted">
          Tap a grade to log a send. Hold it for flash, attempts, tags or a
          project.
        </p>
        <ChipGroup
          type="single"
          label="Scale"
          modality="climb"
          options={SCALE_OPTIONS}
          value={discipline}
          onValueChange={(value) => value && onScale(value)}
        />
        <div role="group" aria-label="Grades" className="flex flex-wrap gap-2">
          {GRADE_SCALES[discipline].map((grade) => (
            <GradeChip
              key={grade}
              grade={grade}
              onTap={() => void log(blank(grade))}
              onHold={() => setSheet({ initial: blank(grade), editing: null })}
            />
          ))}
        </div>
        <button
          type="button"
          className={`${button} min-h-tap self-start`}
          onClick={() =>
            setSheet({
              initial: blank(
                data.ascents.findLast(
                  (a) => disciplineOf(a.grade) === discipline,
                )?.grade ??
                  planned?.min ??
                  GRADE_SCALES[discipline][0]!,
              ),
              editing: null,
            })
          }
        >
          More options
        </button>
        <p role="status" className="text-fg-muted">
          {status}
        </p>
        <AscentList
          data={data}
          onEdit={(ascent) =>
            setSheet({
              initial: {
                grade: ascent.grade,
                style: ascent.style,
                attempts: ascent.attempts,
                tags: ascent.tags,
                projectId: ascent.projectId,
              },
              editing: ascent,
            })
          }
        />
        {data.ascents.length > 0 && (
          <FinishSheet view={view} title="Finish session" modality="climb" />
        )}
        {data.log && (
          <DiscardSheet
            title="Discard session"
            onDiscard={async () => {
              await discardClimb(localDb, view.session.id);
              syncSoon();
            }}
          />
        )}
      </section>
      {sheet && (
        <AscentSheet
          state={sheet}
          discipline={discipline}
          projects={data.projects}
          onClose={() => setSheet(null)}
          onSave={(entry) =>
            sheet.editing
              ? editAscent(localDb, sheet.editing, entry)
              : log(entry)
          }
          onDelete={(ascent) => removeAscent(localDb, ascent)}
        />
      )}
    </>
  );
}

function ClimbFinished({ data }: { data: ClimbSession }) {
  const log = data.log!;
  const sends = data.ascents.filter((a) => isSend(a.style)).length;
  const hardest = SCALE_OPTIONS.flatMap(
    ({ value }) => hardestSend(data.ascents, value) ?? [],
  ).join(", ");
  const minutes = Math.max(
    1,
    Math.round((log.endedAt! - log.startedAt) / 60_000),
  );
  const facts = [
    plural(sends, "send"),
    hardest && `hardest ${hardest}`,
    `${minutes} min`,
    log.rpe !== null && `RPE ${log.rpe}`,
  ].filter(Boolean);
  return (
    <section
      aria-label="Session finished"
      className={`${card} flex flex-col gap-2`}
    >
      <h2 className="text-xl font-semibold text-climb">Session finished</h2>
      <p className="tabular-nums">{facts.join(" · ")}</p>
      {log.notes && <p className="whitespace-pre-wrap">{log.notes}</p>}
      <AscentList data={data} />
      <Link to="/" className={`${button} min-h-tap self-start`}>
        Back to Today
      </Link>
    </section>
  );
}

/** Climb logging: grade chips, session clock, live pyramid, projects (§6.5). */
export function ClimbPlayer({ view }: { view: SessionView }) {
  const sessionId = view.session.id;
  const query = useCallback(
    () => readClimbSession(localDb, sessionId),
    [sessionId],
  );
  const data = useLiveQuery<ClimbSession | undefined>(query, undefined);
  const settings = useLiveQuery(readSettings, null);
  const [picked, setPicked] = useState(() => readScale(sessionId));
  if (!data || !settings) return <section aria-label="Climb player" />;
  const last = data.ascents.at(-1);
  // This session's pick, else the scale it was logged on, else the plan's.
  const discipline =
    picked ??
    (last && disciplineOf(last.grade)) ??
    (view.items[0]?.targets as ClimbTargets | undefined)?.discipline ??
    settings.onboarding?.climb?.discipline ??
    "boulder";
  const pick = (value: ClimbDiscipline) => {
    rememberScale(sessionId, value);
    setPicked(value);
  };
  return (
    <section aria-label="Climb player" className="flex flex-col gap-3">
      <PlannedClimb view={view} />
      {data.log?.endedAt != null ? (
        <>
          <ClimbFinished data={data} />
          <StretchChecklist session={view.session} log={data.log} />
        </>
      ) : (
        <>
          <WarmupChecklist
            view={view}
            checked={data.log?.checked ?? []}
            startOpen={data.ascents.length === 0}
          />
          <HardAttemptCounter
            targets={view.items[0]?.targets as ClimbTargets | undefined}
            ascents={data.ascents}
          />
          <ClimbLogger
            view={view}
            data={data}
            discipline={discipline}
            onScale={pick}
          />
        </>
      )}
      <Pyramids ascents={data.ascents} discipline={discipline} />
      <Projects projects={data.projects} />
    </section>
  );
}
