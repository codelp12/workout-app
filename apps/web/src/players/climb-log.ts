import { disciplineOf, GRADE_SCALES, gradeIndex } from "@workout-app/engine";
import {
  localDateAt,
  newId,
  sessionLogId,
  type Ascent,
  type AscentStyle,
  type ClimbDiscipline,
  type Project,
  type SessionLog,
  type Settings,
} from "@workout-app/shared";
import type { SessionView } from "../plan/sessions";
import type { LocalDb } from "../sync/local-db";
import { deleteRow, saveRow } from "../sync/writes";

/** Style tags offered when logging a climb (§5.3: slab, overhang, crimp …). */
export const CLIMB_TAGS = [
  "slab",
  "vertical",
  "overhang",
  "crimp",
  "sloper",
  "pinch",
  "dyno",
  "compression",
] as const;

export const isSend = (style: AscentStyle) => style !== "attempt";

export const STYLE_LABELS: Record<AscentStyle, string> = {
  flash: "Flash",
  onsight: "Onsight",
  send: "Send",
  attempt: "Attempt",
};

export const plural = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

/** "V5 · Attempt · 3 attempts · crimp · Roof", given the project's name. */
export function describeAscent(
  ascent: Pick<Ascent, "grade" | "style" | "attempts" | "tags">,
  projectName: string | null,
): string {
  return [
    ascent.grade,
    STYLE_LABELS[ascent.style],
    ascent.attempts > 1 && plural(ascent.attempts, "attempt"),
    ascent.tags.length > 0 && ascent.tags.join(", "),
    projectName,
  ]
    .filter(Boolean)
    .join(" · ");
}

export { disciplineOf };

const scaleKey = (sessionId: string) => `climb-scale:${sessionId}`;

/** The grade scale picked on this device for the session, if any (#119). */
export function readScale(sessionId: string): ClimbDiscipline | null {
  try {
    const value = localStorage.getItem(scaleKey(sessionId));
    return value === "boulder" || value === "route" ? value : null;
  } catch {
    return null;
  }
}

export function rememberScale(
  sessionId: string,
  discipline: ClimbDiscipline,
): void {
  try {
    localStorage.setItem(scaleKey(sessionId), discipline);
  } catch {
    // Private mode: the pick lasts until the player closes.
  }
}

/** A project with its attempts summed over every session. */
export type ProjectView = {
  project: Project;
  attempts: number;
  sessions: number;
};

export type ProjectListEntry = ProjectView & {
  firstDate: string | null;
  lastDate: string | null;
};

export type ProjectScale = ClimbDiscipline | "other";

export type ProjectGroup = {
  scale: ProjectScale;
  active: ProjectListEntry[];
  sent: ProjectListEntry[];
  archived: ProjectListEntry[];
};

export type ClimbSession = {
  log: SessionLog | null;
  /** This session's ascents, oldest first. */
  ascents: Ascent[];
  /** Active projects, plus any this session touched. */
  projects: ProjectView[];
};

export async function readClimbSession(
  db: LocalDb,
  sessionId: string,
): Promise<ClimbSession> {
  const found = await db.rows("session_log").get(sessionLogId(sessionId));
  const log = found && found.deletedAt === null ? found : null;
  const all = (await db.rows("ascent").toArray()).filter(
    (a) => a.deletedAt === null,
  );
  const ascents = log
    ? all
        .filter((a) => a.sessionLogId === log.id)
        .sort((a, b) => a.createdAt - b.createdAt)
    : [];
  const touched = new Set(ascents.map((a) => a.projectId));
  const projects = (await db.rows("project").toArray())
    .filter(
      (p) =>
        p.deletedAt === null && (p.status === "active" || touched.has(p.id)),
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((project) => {
      const on = all.filter((a) => a.projectId === project.id);
      return {
        project,
        attempts: on.reduce((sum, a) => sum + a.attempts, 0),
        sessions: new Set(on.map((a) => a.sessionLogId)).size,
      };
    });
  return { log, ascents, projects };
}

/** Live projects, grouped by scale and status for the Projects screen. */
export async function readProjects(db: LocalDb): Promise<ProjectGroup[]> {
  const [projects, ascents, logs] = await Promise.all([
    db.rows("project").toArray(),
    db.rows("ascent").toArray(),
    db.rows("session_log").toArray(),
  ]);
  const liveAscents = ascents.filter((ascent) => ascent.deletedAt === null);
  const sessionDates = new Map(
    logs
      .filter((log) => log.deletedAt === null)
      .map((log) => [log.id, log.localDate]),
  );
  const totals = new Map<
    string,
    {
      attempts: number;
      sessions: Set<string>;
      firstDate: string | null;
      lastDate: string | null;
    }
  >();
  for (const ascent of liveAscents) {
    if (!ascent.projectId) continue;
    const total = totals.get(ascent.projectId) ?? {
      attempts: 0,
      sessions: new Set<string>(),
      firstDate: null,
      lastDate: null,
    };
    total.attempts += ascent.attempts;
    total.sessions.add(ascent.sessionLogId);
    const date = sessionDates.get(ascent.sessionLogId);
    if (date) {
      if (total.firstDate === null || date < total.firstDate) {
        total.firstDate = date;
      }
      if (total.lastDate === null || date > total.lastDate) {
        total.lastDate = date;
      }
    }
    totals.set(ascent.projectId, total);
  }

  const groups = new Map<ProjectScale, ProjectGroup>();
  const groupFor = (scale: ProjectScale) => {
    let group = groups.get(scale);
    if (!group) {
      group = { scale, active: [], sent: [], archived: [] };
      groups.set(scale, group);
    }
    return group;
  };
  for (const project of projects) {
    if (project.deletedAt !== null) continue;
    const total = totals.get(project.id);
    const entry: ProjectListEntry = {
      project,
      attempts: total?.attempts ?? 0,
      sessions: total?.sessions.size ?? 0,
      firstDate: total?.firstDate ?? null,
      lastDate: total?.lastDate ?? null,
    };
    const group = groupFor(disciplineOf(project.grade) ?? "other");
    if (project.status === "active") group.active.push(entry);
    else if (project.status === "sent") group.sent.push(entry);
    else group.archived.push(entry);
  }

  for (const group of groups.values()) {
    group.active.sort(
      (a, b) =>
        (b.lastDate ?? "").localeCompare(a.lastDate ?? "") ||
        b.project.createdAt - a.project.createdAt,
    );
    group.sent.sort(
      (a, b) =>
        (b.project.sentAt ?? 0) - (a.project.sentAt ?? 0) ||
        b.project.createdAt - a.project.createdAt,
    );
    group.archived.sort(
      (a, b) =>
        b.project.updatedAt - a.project.updatedAt ||
        b.project.createdAt - a.project.createdAt,
    );
  }

  return (["boulder", "route", "other"] as const)
    .map((scale) => groups.get(scale))
    .filter((group): group is ProjectGroup => group !== undefined);
}

/** Sends per grade, hardest first, with empty grades in between (§6.5). */
export function pyramid(
  ascents: readonly Pick<Ascent, "grade" | "style">[],
  discipline: ClimbDiscipline,
): { grade: string; sends: number }[] {
  const counts = new Map<number, number>();
  for (const ascent of ascents) {
    if (!isSend(ascent.style)) continue;
    const index = gradeIndex(discipline, ascent.grade);
    if (index !== null) counts.set(index, (counts.get(index) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  const indices = [...counts.keys()];
  const scale = GRADE_SCALES[discipline];
  const rows = [];
  for (let i = Math.max(...indices); i >= Math.min(...indices); i--) {
    rows.push({ grade: scale[i]!, sends: counts.get(i) ?? 0 });
  }
  return rows;
}

export function hardestSend(
  ascents: readonly Pick<Ascent, "grade" | "style">[],
  discipline: ClimbDiscipline,
): string | null {
  return pyramid(ascents, discipline)[0]?.grade ?? null;
}

type ClimbSettings = Pick<Settings, "timezone">;

/** Starts the session clock, if it isn't running yet. */
export async function startClimb(
  db: LocalDb,
  view: SessionView,
  settings: ClimbSettings,
  now = Date.now(),
): Promise<string> {
  const id = sessionLogId(view.session.id);
  const existing = await db.rows("session_log").get(id);
  if (existing && existing.deletedAt === null) return id;
  await saveRow(
    db,
    "session_log",
    {
      id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      plannedSessionId: view.session.id,
      modality: "climb",
      startedAt: now,
      endedAt: null,
      localDate: localDateAt(settings.timezone, now),
      timezone: settings.timezone,
      rpe: null,
      notes: null,
      checked: [],
    },
    now,
  );
  return id;
}

export type AscentEntry = {
  grade: string;
  style: AscentStyle;
  attempts: number;
  tags: string[];
  projectId: string | null;
  /** Name for a new project at this grade; wins over `projectId`. */
  newProject?: string;
};

/** Marks a project sent once a live send is logged on it, or active again. */
async function refreshProject(
  db: LocalDb,
  projectId: string | null,
  now: number,
  demoteWhenNoSends = false,
  promote = false,
): Promise<void> {
  if (!projectId) return;
  const project = await db.rows("project").get(projectId);
  if (!project || project.deletedAt !== null || project.status === "dropped") {
    return;
  }
  const sends = (await db.rows("ascent").toArray()).filter(
    (a) => a.deletedAt === null && a.projectId === projectId && isSend(a.style),
  );
  const latestSendAt = sends.length
    ? Math.max(...sends.map((a) => a.createdAt))
    : null;
  let status = project.status;
  let sentAt = project.sentAt;
  if (project.status === "active" && promote && latestSendAt !== null) {
    status = "sent";
    sentAt = latestSendAt;
  } else if (project.status === "sent") {
    if (sends.some((ascent) => ascent.createdAt === project.sentAt)) {
      sentAt = project.sentAt;
    } else if (latestSendAt !== null) {
      sentAt = latestSendAt;
    } else if (demoteWhenNoSends) {
      status = "active";
      sentAt = null;
    }
  }
  if (status === project.status && sentAt === project.sentAt) return;
  await saveRow(
    db,
    "project",
    {
      id: project.id,
      createdAt: project.createdAt,
      updatedAt: now,
      deletedAt: null,
      name: project.name,
      grade: project.grade,
      status,
      sentAt,
      notes: project.notes,
    },
    now,
  );
}

/** Saves project edits and status changes through the sync outbox. */
export async function updateProject(
  db: LocalDb,
  project: Project,
  patch: Partial<Pick<Project, "name" | "grade" | "notes" | "status">>,
  now = Date.now(),
): Promise<void> {
  const next = { ...project, ...patch };
  if (patch.status === "active" && project.status === "dropped") {
    const sends = (await db.rows("ascent").toArray()).filter(
      (ascent) =>
        ascent.deletedAt === null &&
        ascent.projectId === project.id &&
        isSend(ascent.style),
    );
    next.status = sends.length > 0 ? "sent" : "active";
    next.sentAt = sends.length
      ? Math.min(...sends.map((ascent) => ascent.createdAt))
      : null;
  } else if (patch.status === "sent") {
    const sends = (await db.rows("ascent").toArray()).filter(
      (ascent) =>
        ascent.deletedAt === null &&
        ascent.projectId === project.id &&
        isSend(ascent.style),
    );
    next.sentAt = sends.length
      ? Math.min(...sends.map((ascent) => ascent.createdAt))
      : now;
  } else if (patch.status === "active") {
    next.sentAt = null;
  }
  await saveRow(
    db,
    "project",
    {
      ...next,
      updatedAt: now,
      deletedAt: null,
    },
    now,
  );
}

async function projectFor(
  db: LocalDb,
  entry: AscentEntry,
  now: number,
): Promise<string | null> {
  const name = entry.newProject?.trim();
  if (!name) return entry.projectId;
  const id = newId();
  await saveRow(
    db,
    "project",
    {
      id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      name,
      grade: entry.grade,
      status: "active",
      sentAt: null,
      notes: null,
    },
    now,
  );
  return id;
}

const attemptsOf = (entry: AscentEntry) =>
  entry.style === "flash" || entry.style === "onsight"
    ? 1
    : Math.max(1, Math.round(entry.attempts));

/** Logs one problem; starts the session if it hasn't started (§4 ascent). */
export async function logAscent(
  db: LocalDb,
  view: SessionView,
  entry: AscentEntry,
  settings: ClimbSettings,
  now = Date.now(),
): Promise<void> {
  const logId = await startClimb(db, view, settings, now);
  const projectId = await projectFor(db, entry, now);
  await saveRow(
    db,
    "ascent",
    {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      sessionLogId: logId,
      projectId,
      grade: entry.grade,
      style: entry.style,
      attempts: attemptsOf(entry),
      tags: entry.tags,
    },
    now,
  );
  await refreshProject(db, projectId, now, false, isSend(entry.style));
}

export async function editAscent(
  db: LocalDb,
  ascent: Ascent,
  entry: AscentEntry,
  now = Date.now(),
): Promise<void> {
  const projectId = await projectFor(db, entry, now);
  await saveRow(
    db,
    "ascent",
    {
      id: ascent.id,
      createdAt: ascent.createdAt,
      updatedAt: now,
      deletedAt: null,
      sessionLogId: ascent.sessionLogId,
      projectId,
      grade: entry.grade,
      style: entry.style,
      attempts: attemptsOf(entry),
      tags: entry.tags,
    },
    now,
  );
  await refreshProject(db, ascent.projectId, now, isSend(ascent.style));
  await refreshProject(db, projectId, now, false, isSend(entry.style));
}

export async function removeAscent(
  db: LocalDb,
  ascent: Ascent,
  now = Date.now(),
): Promise<void> {
  await deleteRow(db, "ascent", ascent.id, now);
  await refreshProject(db, ascent.projectId, now, isSend(ascent.style));
}

/**
 * Throws away a started session: its climbs and log are deleted (and synced
 * as deletes), and projects it touched are recounted.
 */
export async function discardClimb(
  db: LocalDb,
  sessionId: string,
  now = Date.now(),
): Promise<void> {
  const logId = sessionLogId(sessionId);
  const ascents = (await db.rows("ascent").toArray()).filter(
    (a) => a.deletedAt === null && a.sessionLogId === logId,
  );
  for (const ascent of ascents) await removeAscent(db, ascent, now);
  await deleteRow(db, "session_log", logId, now);
}
