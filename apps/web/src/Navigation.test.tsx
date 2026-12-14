// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { localDateAt, newId, sessionLogId } from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider } from "./components/Toast";
import { Navigation } from "./Navigation";
import { markActive } from "./players/lift-log";
import { deviceTimezone } from "./settings/settings";
import { localDb } from "./sync";

beforeAll(() => {
  // jsdom doesn't implement scrolling.
  window.scrollTo = () => {};
});
afterEach(cleanup);
beforeEach(async () => {
  localStorage.clear();
  await Promise.all(localDb.tables.map((table) => table.clear()));
});

const tabs = [
  ["/", "Today"],
  ["/week", "Week"],
  ["/log", "Log"],
  ["/library", "Library"],
  ["/settings", "Settings"],
] as const;

function renderAt(path: string) {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Navigation header={<p>Header</p>} />
      </MemoryRouter>
    </ToastProvider>,
  );
}

const today = localDateAt(deviceTimezone(), Date.now());

async function activeWorkout(date = today) {
  const id = newId();
  await localDb.rows("session_log").put({
    id: sessionLogId(id),
    plannedSessionId: id,
    modality: "lift",
    startedAt: Date.now(),
    endedAt: null,
    localDate: date,
    timezone: deviceTimezone(),
    rpe: null,
    notes: null,
    checked: [],
    userId: 1,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    serverSeq: 1,
  });
  markActive(id);
  return id;
}

const currentTab = () =>
  screen
    .getByRole("navigation", { name: "Tabs" })
    .querySelector('[aria-current="page"]')?.textContent;

describe("Navigation", () => {
  it("shows five named tabs in a navigation landmark", () => {
    renderAt("/");
    const nav = screen.getByRole("navigation", { name: "Tabs" });
    const links = [...nav.querySelectorAll("a")];
    expect(links.map((a) => [a.getAttribute("href"), a.textContent])).toEqual(
      tabs,
    );
  });

  it.each(tabs)("a deep link to %s opens %s", (path, title) => {
    renderAt(path);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(currentTab()).toBe(title);
    expect(document.title).toBe(`${title} · Workout`);
    expect(screen.getByRole("main").textContent).toContain("Header");
  });

  it("routes the Projects screen under the highlighted Log tab", () => {
    renderAt("/log/projects");
    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeTruthy();
    expect(currentTab()).toBe("Log");
  });

  it("switches screens when a tab is tapped", async () => {
    const user = userEvent.setup();
    renderAt("/");
    await user.click(screen.getByRole("link", { name: "Library" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Library" }),
    ).toBeTruthy();
    expect(currentTab()).toBe("Library");
    expect(screen.queryByRole("heading", { name: "Today" })).toBeNull();
  });

  it("routes Today to an open workout from today", async () => {
    const id = await activeWorkout();
    renderAt("/week");
    const today = await screen.findByRole("link", { name: "Today" });
    await waitFor(() =>
      expect(today.getAttribute("href")).toBe(`/session/${id}`),
    );
  });

  it("keeps Today styled as active at the root with an open workout", async () => {
    const id = await activeWorkout();
    renderAt("/");
    const today = await screen.findByRole("link", { name: "Today" });
    await waitFor(() =>
      expect(today.getAttribute("href")).toBe(`/session/${id}`),
    );
    expect(today.className).toContain("text-accent");
  });

  it("keeps Today pointed at the root while already on the open workout", async () => {
    const id = await activeWorkout();
    renderAt(`/session/${id}`);
    const today = await screen.findByRole("link", { name: "Today" });
    expect(today.getAttribute("href")).toBe("/");
  });

  it("routes to the open workout when on another session", async () => {
    const id = await activeWorkout();
    renderAt(`/session/${newId()}`);
    const today = await screen.findByRole("link", { name: "Today" });
    await waitFor(() =>
      expect(today.getAttribute("href")).toBe(`/session/${id}`),
    );
  });

  it("finds a workout started after the tab bar rendered", async () => {
    renderAt("/week");
    const today = await screen.findByRole("link", { name: "Today" });
    await waitFor(() => expect(today.getAttribute("href")).toBe("/"));
    const id = await activeWorkout();
    await userEvent.click(screen.getByRole("link", { name: "Log" }));
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Today" }).getAttribute("href"),
      ).toBe(`/session/${id}`),
    );
  });

  it.each([
    ["no open workout", null],
    [
      "a workout from another day",
      localDateAt(deviceTimezone(), Date.now() - 86_400_000),
    ],
  ])("keeps Today at the root with %s", async (_name, date) => {
    if (date) await activeWorkout(date);
    renderAt("/week");
    const today = await screen.findByRole("link", { name: "Today" });
    await waitFor(() => expect(today.getAttribute("href")).toBe("/"));
  });

  it("sends unknown paths to Today", () => {
    renderAt("/nope");
    expect(
      screen.getByRole("heading", { level: 1, name: "Today" }),
    ).toBeTruthy();
    expect(currentTab()).toBe("Today");
  });
});
