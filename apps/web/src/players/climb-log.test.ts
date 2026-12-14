import "fake-indexeddb/auto";
import {
  newId,
  type Ascent,
  type PlannedSession,
  type Project,
  type SessionLog,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import type { SessionView } from "../plan/sessions";
import { openLocalDb } from "../sync/local-db";
import {
  editAscent,
  hardestSend,
  logAscent,
  pyramid,
  readClimbSession,
  readProjects,
  removeAscent,
  startClimb,
  updateProject,
} from "./climb-log";

describe("pyramid", () => {
  it("counts sends per grade, hardest first, with gaps filled", () => {
    const rows = pyramid(
      [
        { grade: "V2", style: "send" },
        { grade: "V2", style: "flash" },
        { grade: "V5", style: "send" },
        { grade: "V6", style: "attempt" },
        { grade: "V3", style: "onsight" },
      ],
      "boulder",
    );
    expect(rows).toEqual([
      { grade: "V5", sends: 1 },
      { grade: "V4", sends: 0 },
      { grade: "V3", sends: 1 },
      { grade: "V2", sends: 2 },
    ]);
  });

  it("leaves out attempts and grades off the scale", () => {
    expect(
      pyramid(
        [
          { grade: "V7", style: "attempt" },
          { grade: "5.10a", style: "send" },
        ],
        "boulder",
      ),
    ).toEqual([]);
    expect(hardestSend([{ grade: "V7", style: "attempt" }], "boulder")).toBe(
      null,
    );
  });

  it("works on the route scale", () => {
    expect(
      hardestSend(
        [
          { grade: "5.10d", style: "send" },
          { grade: "5.11a", style: "send" },
          { grade: "5.9", style: "send" },
        ],
        "route",
      ),
    ).toBe("5.11a");
  });
});

describe("climb logging", () => {
  const db = openLocalDb("climb-log-test");
  const planned = (): PlannedSession => ({
    id: newId(),
    userId: 1,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    serverSeq: 1,
    weekId: null,
    date: "2026-11-10",
    slot: "pm",
    modality: "climb",
    workoutType: "limit",
    templateId: null,
    intent: "key",
    status: "planned",
    generatedBy: "engine@stub-1",
  });
  const settings = { timezone: "America/New_York" };
  const send = {
    grade: "V4",
    style: "send" as const,
    attempts: 1,
    tags: [],
    projectId: null,
  };
  const projectRow = (
    name: string,
    grade: string,
    overrides: Partial<Project> = {},
  ): Project => ({
    id: newId(),
    userId: 1,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    serverSeq: 1,
    name,
    grade,
    status: "active",
    sentAt: null,
    notes: null,
    ...overrides,
  });
  const sessionRow = (localDate: string, createdAt: number): SessionLog => ({
    id: newId(),
    userId: 1,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    serverSeq: 1,
    plannedSessionId: newId(),
    modality: "climb",
    startedAt: createdAt,
    endedAt: null,
    localDate,
    timezone: settings.timezone,
    rpe: null,
    notes: null,
    checked: [],
  });
  const ascentRow = (
    projectId: string,
    sessionLogId: string,
    createdAt: number,
    overrides: Partial<Ascent> = {},
  ): Ascent => ({
    id: newId(),
    userId: 1,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    serverSeq: 1,
    sessionLogId,
    projectId,
    grade: "V5",
    style: "attempt",
    attempts: 1,
    tags: [],
    ...overrides,
  });

  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it("groups live projects by scale with summed attempts, dates and status ordering", async () => {
    const recent = projectRow("Recent Roof", "V5", { createdAt: 100 });
    const recentTie = projectRow("Recent Arete", "V6", { createdAt: 200 });
    const older = projectRow("Older Roof", "V7", { createdAt: 300 });
    const quiet = projectRow("Quiet Wall", "V8", { createdAt: 400 });
    const sentOld = projectRow("Route Send", "5.10a", {
      status: "sent",
      sentAt: 100,
    });
    const sentNew = projectRow("Boulder Send", "V4", {
      status: "sent",
      sentAt: 300,
    });
    const archivedOld = projectRow("Legacy Grade", "old grade", {
      status: "dropped",
      updatedAt: 400,
    });
    const archivedNew = projectRow("Old Roof", "V3", {
      status: "dropped",
      updatedAt: 600,
    });
    const deleted = projectRow("Deleted", "5.9", { deletedAt: 700 });
    const first = sessionRow("2026-11-08", 1000);
    const latest = sessionRow("2026-11-10", 2000);

    await db
      .rows("project")
      .bulkPut([
        recent,
        recentTie,
        older,
        quiet,
        sentOld,
        sentNew,
        archivedOld,
        archivedNew,
        deleted,
      ]);
    await db.rows("session_log").bulkPut([first, latest]);
    await db
      .rows("ascent")
      .bulkPut([
        ascentRow(recent.id, first.id, 1100, { attempts: 2 }),
        ascentRow(recent.id, latest.id, 2100, { attempts: 3 }),
        ascentRow(recentTie.id, latest.id, 2200),
        ascentRow(older.id, first.id, 1200),
        ascentRow(recent.id, latest.id, 2300, { deletedAt: 2300 }),
      ]);

    const groups = await readProjects(db);

    expect(groups.map(({ scale }) => scale)).toEqual([
      "boulder",
      "route",
      "other",
    ]);
    expect(groups[0]).toMatchObject({
      active: [
        {
          project: { name: "Recent Arete" },
          attempts: 1,
          sessions: 1,
          firstDate: "2026-11-10",
          lastDate: "2026-11-10",
        },
        {
          project: { name: "Recent Roof" },
          attempts: 5,
          sessions: 2,
          firstDate: "2026-11-08",
          lastDate: "2026-11-10",
        },
        {
          project: { name: "Older Roof" },
          firstDate: "2026-11-08",
        },
        {
          project: { name: "Quiet Wall" },
          attempts: 0,
          sessions: 0,
          firstDate: null,
          lastDate: null,
        },
      ],
      sent: [{ project: { name: "Boulder Send" } }],
      archived: [{ project: { name: "Old Roof" } }],
    });
    expect(groups[1]?.sent.map(({ project }) => project.name)).toEqual([
      "Route Send",
    ]);
    expect(groups[2]?.archived.map(({ project }) => project.name)).toEqual([
      "Legacy Grade",
    ]);
  });

  it("applies mark-sent, mark-active, archive and unarchive status rules", async () => {
    const project = projectRow("Roof", "V5");
    const noSend = projectRow("No send", "V3", {
      status: "dropped",
      sentAt: 500,
    });
    const session = sessionRow("2026-11-10", 1000);
    await db.rows("project").bulkPut([project, noSend]);
    await db.rows("session_log").put(session);
    await db
      .rows("ascent")
      .put(ascentRow(project.id, session.id, 1200, { style: "send" }));

    await updateProject(db, project, { status: "sent" }, 2000);
    let current = (await db.rows("project").get(project.id))!;
    expect(current).toMatchObject({ status: "sent", sentAt: 1200 });

    await updateProject(db, current, { status: "dropped" }, 3000);
    current = (await db.rows("project").get(project.id))!;
    expect(current).toMatchObject({ status: "dropped", sentAt: 1200 });

    await updateProject(db, current, { status: "active" }, 4000);
    current = (await db.rows("project").get(project.id))!;
    expect(current).toMatchObject({ status: "sent", sentAt: 1200 });

    await updateProject(db, current, { status: "active" }, 5000);
    current = (await db.rows("project").get(project.id))!;
    expect(current).toMatchObject({ status: "active", sentAt: null });

    await updateProject(db, current, { status: "sent" }, 6000);
    current = (await db.rows("project").get(project.id))!;
    expect(current).toMatchObject({ status: "sent", sentAt: 1200 });

    await updateProject(db, noSend, { status: "active" }, 7000);
    expect(await db.rows("project").get(noSend.id)).toMatchObject({
      status: "active",
      sentAt: null,
    });
    const manualSent = projectRow("Manual", "V2");
    await db.rows("project").put(manualSent);
    await updateProject(db, manualSent, { status: "sent" }, 8000);
    expect(await db.rows("project").get(manualSent.id)).toMatchObject({
      status: "sent",
      sentAt: 8000,
    });
  });

  it("keeps a manually sent project sent when a later attempt is logged", async () => {
    const view = { session: planned() } as SessionView;
    await logAscent(
      db,
      view,
      { ...send, style: "attempt", attempts: 2, newProject: "Roof" },
      settings,
      1000,
    );
    const data = await readClimbSession(db, view.session.id);
    const project = data.projects[0]!.project;
    await updateProject(db, project, { status: "sent" }, 2000);

    await logAscent(
      db,
      view,
      { ...send, style: "attempt", attempts: 1, projectId: project.id },
      settings,
      3000,
    );

    expect(await db.rows("project").get(project.id)).toMatchObject({
      status: "sent",
      sentAt: 2000,
    });
  });

  it("only re-sends an active project after a new send", async () => {
    const view = { session: planned() } as SessionView;
    await logAscent(
      db,
      view,
      { ...send, style: "attempt", attempts: 2, newProject: "Roof" },
      settings,
      1000,
    );
    const data = await readClimbSession(db, view.session.id);
    const projectId = data.projects[0]!.project.id;
    await logAscent(db, view, { ...send, projectId }, settings, 2000);

    const sentProject = (await db.rows("project").get(projectId))!;
    await updateProject(db, sentProject, { status: "active" }, 3000);
    await logAscent(
      db,
      view,
      {
        ...send,
        style: "attempt",
        attempts: 2,
        projectId,
      },
      settings,
      4000,
    );
    expect(await db.rows("project").get(projectId)).toMatchObject({
      status: "active",
      sentAt: null,
    });

    await logAscent(db, view, { ...send, projectId }, settings, 5000);
    expect(await db.rows("project").get(projectId)).toMatchObject({
      status: "sent",
      sentAt: 5000,
    });
  });

  it("keeps the re-send date when editing it and falls back after deleting it", async () => {
    const view = { session: planned() } as SessionView;
    await logAscent(
      db,
      view,
      { ...send, style: "attempt", attempts: 2, newProject: "Roof" },
      settings,
      1000,
    );
    const data = await readClimbSession(db, view.session.id);
    const projectId = data.projects[0]!.project.id;
    await logAscent(db, view, { ...send, projectId }, settings, 2000);

    const sentProject = (await db.rows("project").get(projectId))!;
    await updateProject(db, sentProject, { status: "active" }, 3000);
    await logAscent(db, view, { ...send, projectId }, settings, 4000);
    expect(await db.rows("project").get(projectId)).toMatchObject({
      status: "sent",
      sentAt: 4000,
    });

    const afterResend = await readClimbSession(db, view.session.id);
    const resend = afterResend.ascents.find(
      (ascent) => ascent.createdAt === 4000,
    )!;
    await editAscent(db, resend, { ...send, projectId, tags: ["crimp"] }, 5000);
    expect(await db.rows("project").get(projectId)).toMatchObject({
      status: "sent",
      sentAt: 4000,
    });

    await removeAscent(db, resend, 6000);
    expect(await db.rows("project").get(projectId)).toMatchObject({
      status: "sent",
      sentAt: 2000,
    });
  });

  it("starts the session on the first climb and queues both rows", async () => {
    const view = { session: planned() } as SessionView;
    const now = Date.UTC(2026, 10, 10, 22);
    await logAscent(db, view, { ...send, tags: ["crimp"] }, settings, now);
    const { log, ascents } = await readClimbSession(db, view.session.id);
    expect(log).toMatchObject({
      modality: "climb",
      startedAt: now,
      endedAt: null,
      localDate: "2026-11-10",
      plannedSessionId: view.session.id,
    });
    expect(ascents).toHaveLength(1);
    expect(ascents[0]).toMatchObject({
      sessionLogId: log!.id,
      grade: "V4",
      style: "send",
      attempts: 1,
      tags: ["crimp"],
      projectId: null,
    });
    const ops = await db.outbox.toArray();
    expect(ops.map((op) => op.entity)).toEqual(["session_log", "ascent"]);
  });

  it("keeps the start time of a session already started", async () => {
    const view = { session: planned() } as SessionView;
    await startClimb(db, view, settings, 1000);
    await logAscent(db, view, send, settings, 5000);
    const { log } = await readClimbSession(db, view.session.id);
    expect(log!.startedAt).toBe(1000);
  });

  it("counts a flash or onsight as one attempt", async () => {
    const view = { session: planned() } as SessionView;
    await logAscent(
      db,
      view,
      { ...send, style: "flash", attempts: 4 },
      settings,
    );
    const { ascents } = await readClimbSession(db, view.session.id);
    expect(ascents[0]!.attempts).toBe(1);
  });

  it("carries a project's attempts across sessions until it's sent", async () => {
    const first = { session: planned() } as SessionView;
    await logAscent(
      db,
      first,
      {
        ...send,
        grade: "V6",
        style: "attempt",
        attempts: 3,
        newProject: " Roof ",
      },
      settings,
      1000,
    );
    let { projects } = await readClimbSession(db, first.session.id);
    expect(projects).toHaveLength(1);
    const project = projects[0]!.project;
    expect(project).toMatchObject({
      name: "Roof",
      grade: "V6",
      status: "active",
    });

    const second = { session: planned() } as SessionView;
    ({ projects } = await readClimbSession(db, second.session.id));
    expect(projects[0]).toMatchObject({ attempts: 3, sessions: 1 });

    await logAscent(
      db,
      second,
      { ...send, grade: "V6", attempts: 2, projectId: project.id },
      settings,
      2000,
    );
    ({ projects } = await readClimbSession(db, second.session.id));
    expect(projects[0]).toMatchObject({ attempts: 5, sessions: 2 });
    expect(projects[0]!.project).toMatchObject({
      status: "sent",
      sentAt: 2000,
    });

    // A sent project drops off the list of sessions that didn't touch it.
    const third = { session: planned() } as SessionView;
    ({ projects } = await readClimbSession(db, third.session.id));
    expect(projects).toEqual([]);
  });

  it("reopens a project when its send is undone", async () => {
    const view = { session: planned() } as SessionView;
    await logAscent(
      db,
      view,
      { ...send, style: "attempt", attempts: 2, newProject: "Arete" },
      settings,
      1000,
    );
    let data = await readClimbSession(db, view.session.id);
    const projectId = data.projects[0]!.project.id;
    await logAscent(db, view, { ...send, projectId }, settings, 2000);
    data = await readClimbSession(db, view.session.id);
    expect(data.projects[0]!.project.status).toBe("sent");

    await removeAscent(db, data.ascents[1]!, 3000);
    data = await readClimbSession(db, view.session.id);
    expect(data.ascents).toHaveLength(1);
    expect(data.projects[0]!.project).toMatchObject({
      status: "active",
      sentAt: null,
    });

    await editAscent(
      db,
      data.ascents[0]!,
      {
        ...send,
        style: "send",
        attempts: 2,
        projectId,
      },
      4000,
    );
    data = await readClimbSession(db, view.session.id);
    expect(data.projects[0]!.project).toMatchObject({
      status: "sent",
      sentAt: 1000,
    });
  });
});
