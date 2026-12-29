// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  defaultSettings,
  localDateAt,
  newId,
  weekId,
  weekStartOf,
  type Week,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, it } from "vitest";
import { ToastProvider } from "../components/Toast";
import { Navigation } from "../Navigation";
import { deviceTimezone, type SettingsData } from "../settings/settings";
import { localDb } from "../sync";

beforeAll(() => {
  window.scrollTo = () => {};
});

const today = localDateAt(deviceTimezone(), Date.now());
const monday = weekStartOf(today);
const sync = {
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
};

const settings = (
  change: (s: SettingsData) => Partial<SettingsData> = () => ({}),
) => ({
  ...defaultSettings(deviceTimezone(), 1000),
  ...sync,
  ...change(defaultSettings(deviceTimezone(), 1000)),
});

beforeEach(async () => {
  await Promise.all([
    ...localDb.tables.map((t) => t.clear()),
    localDb.outbox.clear(),
  ]);
  localStorage.clear();
});
afterEach(cleanup);

const renderAt = (path: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Navigation />
      </MemoryRouter>
    </ToastProvider>,
  );

describe("EngineConfig", () => {
  it("shows the versions and every config group", async () => {
    await localDb.rows("settings").put(settings());
    renderAt("/settings/engine");

    const versions = await screen.findByRole("region", { name: "Versions" });
    within(versions).getByText("Lifting engine");
    within(versions).getByText("Running engine");
    within(versions).getByText("Climbing engine");
    within(versions).getByText("Planner");
    within(versions).getByText("App build");
    within(versions).getByText("This week isn't planned yet.");
    screen.getByText(/^Lifting$/);
    screen.getByText(/^Running$/);
    screen.getByText(/^Climbing$/);
    screen.getByText("Block › Hard set cap");
    screen.getByText("No overrides saved. Engines use these defaults.");
  });

  it("says which engine version planned this week", async () => {
    await localDb.rows("settings").put(settings());
    const week: Week = {
      id: weekId(monday),
      ...sync,
      blockId: newId(),
      index: 0,
      startDate: monday,
      type: "loading",
      engineVersion: "engine@plan-3",
    };
    await localDb.rows("week").put(week);
    renderAt("/settings/engine");

    const versions = await screen.findByRole("region", { name: "Versions" });
    await within(versions).findByText(
      "This week was planned by engine@plan-3.",
    );
  });

  it("marks saved overrides and lists ones matching no threshold", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        engineConfig: {
          lift: { block: { hardSetCap: 18 } },
          "gear.knob": 3,
        },
      })),
    );
    renderAt("/settings/engine");

    await screen.findByText("Saved override: 18 (not applied yet)");
    screen.getByText(/1 saved override/);
    const other = await screen.findByRole("region", {
      name: "Other saved overrides",
    });
    within(other).getByText("gear.knob");
    within(other).getByText("3");
  });

  it("matches a dotted-key override to the same leaf", async () => {
    await localDb.rows("settings").put(
      settings(() => ({
        engineConfig: { "lift.block.hardSetCap": 18 },
      })),
    );
    renderAt("/settings/engine");

    await screen.findByText("Saved override: 18 (not applied yet)");
  });
});
