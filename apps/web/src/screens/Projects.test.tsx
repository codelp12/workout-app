// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  newId,
  type Ascent,
  type Project,
  type SessionLog,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../sync";
import { Projects } from "./Projects";

const project = (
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

const session = (localDate: string): SessionLog => ({
  id: newId(),
  userId: 1,
  createdAt: 1000,
  updatedAt: 1000,
  deletedAt: null,
  serverSeq: 1,
  plannedSessionId: newId(),
  modality: "climb",
  startedAt: 1000,
  endedAt: null,
  localDate,
  timezone: "America/New_York",
  rpe: null,
  notes: null,
  checked: [],
});

const ascent = (
  projectId: string,
  sessionLogId: string,
  grade: string,
  overrides: Partial<Ascent> = {},
): Ascent => ({
  id: newId(),
  userId: 1,
  createdAt: 1000,
  updatedAt: 1000,
  deletedAt: null,
  serverSeq: 1,
  sessionLogId,
  projectId,
  grade,
  style: "attempt",
  attempts: 2,
  tags: [],
  ...overrides,
});

beforeEach(async () => {
  await Promise.all(localDb.tables.map((table) => table.clear()));
});
afterEach(cleanup);

function renderProjects() {
  render(
    <MemoryRouter>
      <Projects />
    </MemoryRouter>,
  );
}

describe("Projects screen", () => {
  it("shows the busiest scale and separates active, sent, archived and other projects", async () => {
    const recent = project("Recent Roof", "V5");
    const older = project("Older Roof", "V4");
    const route = project("Redpoint", "5.10a");
    const sent = project("Sent Arete", "V6", {
      status: "sent",
      sentAt: 2_000,
    });
    const archived = project("Old Roof", "V3", { status: "dropped" });
    const other = project("Legacy Grade", "unknown", { status: "dropped" });
    const first = session("2026-11-08");
    const latest = session("2026-11-10");
    await localDb
      .rows("project")
      .bulkPut([recent, older, route, sent, archived, other]);
    await localDb.rows("session_log").bulkPut([first, latest]);
    await localDb
      .rows("ascent")
      .bulkPut([
        ascent(recent.id, first.id, "V5", { attempts: 2 }),
        ascent(recent.id, latest.id, "V5", { attempts: 3 }),
        ascent(older.id, first.id, "V4"),
        ascent(route.id, latest.id, "5.10a"),
      ]);

    const user = userEvent.setup();
    renderProjects();

    expect(
      await screen.findByRole("heading", { name: "Projects" }),
    ).toBeTruthy();
    const scale = await screen.findByRole("radio", { name: "V-scale" });
    expect(scale.getAttribute("aria-checked")).toBe("true");
    const active = await screen.findByRole("region", { name: "Active" });
    expect(
      within(active)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Edit Recent Roof", "Edit Older Roof"]);
    expect(active.textContent).toContain("5 attempts over 2 sessions");

    const sentSection = await screen.findByRole("region", { name: "Sent" });
    expect(
      within(sentSection).getByRole("button", { name: "Edit Sent Arete" }),
    ).toBeTruthy();
    expect(sentSection.textContent).toContain("Sent");

    await user.click(screen.getByRole("radio", { name: "YDS" }));
    expect(
      within(screen.getByRole("region", { name: "Active" })).getByRole(
        "button",
        { name: "Edit Redpoint" },
      ),
    ).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: "Other" }));
    const archivedDetails = screen.getByText("Archived (1)");
    await user.click(archivedDetails);
    expect(
      await screen.findByRole("button", { name: "Edit Legacy Grade" }),
    ).toBeTruthy();
  });

  it("lets an Other project change to a route grade", async () => {
    const legacy = project("Legacy Grade", "5.10");
    await localDb.rows("project").put(legacy);
    const user = userEvent.setup();
    renderProjects();

    await user.click(
      await screen.findByRole("button", { name: "Edit Legacy Grade" }),
    );
    const sheet = screen.getByRole("dialog", { name: "Legacy Grade" });
    expect(
      within(sheet)
        .getByRole("radio", { name: "V-scale" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await user.click(within(sheet).getByRole("radio", { name: "YDS" }));
    await user.click(within(sheet).getByRole("radio", { name: "5.10a" }));
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    const route = await screen.findByRole("radio", { name: "YDS" });
    expect(route.getAttribute("aria-checked")).toBe("true");
    const active = await screen.findByRole("region", { name: "Active" });
    const updated = await within(active).findByRole("button", {
      name: "Edit Legacy Grade",
    });
    expect(updated.textContent).toContain("5.10a");
    expect(await localDb.rows("project").get(legacy.id)).toMatchObject({
      grade: "5.10a",
    });
  });

  it("persists project edits and status changes", async () => {
    const roof = project("Roof", "V5");
    await localDb.rows("project").put(roof);
    const user = userEvent.setup();
    renderProjects();

    await user.click(await screen.findByRole("button", { name: "Edit Roof" }));
    const sheet = screen.getByRole("dialog", { name: "Roof" });
    await user.clear(within(sheet).getByLabelText("Name"));
    await user.type(within(sheet).getByLabelText("Name"), "Crux");
    await user.click(within(sheet).getByRole("radio", { name: "V6" }));
    await user.type(
      within(sheet).getByLabelText("Notes"),
      "Match the left heel",
    );
    await user.click(within(sheet).getByRole("button", { name: "Save" }));

    const active = await screen.findByRole("region", { name: "Active" });
    const edited = await within(active).findByRole("button", {
      name: "Edit Crux",
    });
    expect(edited.textContent).toContain("Crux · V6");
    expect(edited.textContent).toContain("Match the left heel");
    expect(await localDb.rows("project").get(roof.id)).toMatchObject({
      name: "Crux",
      grade: "V6",
      notes: "Match the left heel",
    });

    await user.click(edited);
    await user.click(
      within(screen.getByRole("dialog", { name: "Crux" })).getByRole("button", {
        name: "Mark sent",
      }),
    );
    const sent = await screen.findByRole("region", { name: "Sent" });
    const sentRow = await within(sent).findByRole("button", {
      name: "Edit Crux",
    });
    const sentProject = await localDb.rows("project").get(roof.id);
    expect(sentProject?.status).toBe("sent");
    expect(typeof sentProject?.sentAt).toBe("number");

    await user.click(sentRow);
    await user.click(
      within(screen.getByRole("dialog", { name: "Crux" })).getByRole("button", {
        name: "Mark active",
      }),
    );
    const activeAfterSent = await screen.findByRole("region", {
      name: "Active",
    });
    const activeRow = await within(activeAfterSent).findByRole("button", {
      name: "Edit Crux",
    });
    expect(await localDb.rows("project").get(roof.id)).toMatchObject({
      status: "active",
      sentAt: null,
    });

    await user.click(activeRow);
    await user.click(
      within(screen.getByRole("dialog", { name: "Crux" })).getByRole("button", {
        name: "Archive",
      }),
    );
    await user.click(await screen.findByText("Archived (1)"));
    const archivedRow = await screen.findByRole("button", {
      name: "Edit Crux",
    });
    expect(await localDb.rows("project").get(roof.id)).toMatchObject({
      status: "dropped",
    });

    await user.click(archivedRow);
    await user.click(
      within(screen.getByRole("dialog", { name: "Crux" })).getByRole("button", {
        name: "Unarchive",
      }),
    );
    expect(
      await within(
        await screen.findByRole("region", { name: "Active" }),
      ).findByRole("button", { name: "Edit Crux" }),
    ).toBeTruthy();
    expect(await localDb.rows("project").get(roof.id)).toMatchObject({
      status: "active",
    });
  });
});
