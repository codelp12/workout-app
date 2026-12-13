// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addDays,
  defaultSettings,
  localDateAt,
  newId,
  SETTINGS_ID,
  weekStartOf,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ToastProvider } from "../components/Toast";
import { Navigation } from "../Navigation";
import { rememberScreen } from "../settings/problem-report";
import { updateSettings } from "../settings/settings";
import { localDb } from "../sync";
import { UpdateContext, type AppUpdate } from "../update/update-context";

beforeAll(() => {
  window.scrollTo = () => {};
  if (!("hasPointerCapture" in Element.prototype))
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    });
});

beforeEach(async () => {
  await Promise.all(
    [localDb.rows("settings"), localDb.outbox].map((t) => t.clear()),
  );
});
afterEach(cleanup);

function renderSettings(update?: AppUpdate) {
  const page = (
    <ToastProvider>
      <MemoryRouter initialEntries={["/settings"]}>
        <Navigation />
      </MemoryRouter>
    </ToastProvider>
  );
  render(
    update ? (
      <UpdateContext.Provider value={update}>{page}</UpdateContext.Provider>
    ) : (
      page
    ),
  );
}

const saved = () => localDb.rows("settings").get(SETTINGS_ID);
const chip = (group: string, name: string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", {
    name,
  });

describe("Settings", () => {
  it("shows the SPEC §2 defaults without saving anything", async () => {
    renderSettings();
    expect(
      await screen.findByText(
        "24 weights: 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120 lb",
      ),
    ).toBeTruthy();
    expect(chip("Weight unit", "lb").getAttribute("aria-checked")).toBe("true");
    expect(chip("Distance unit", "Miles").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(chip("Diet phase", "Maintain").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(
      await screen.findByText("20–1200 lb in 2.5 lb steps (473 weights)"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "I have barbells" }).ariaPressed,
    ).toBe("true");
    const bands = screen.getByRole("list", { name: "Bands" });
    expect(
      within(bands)
        .getAllByRole("listitem")
        .map((li) => li.firstChild?.textContent),
    ).toEqual(["Light", "Medium", "Heavy", "Extra heavy"]);
    expect(screen.getByRole("button", { name: "Monday AM" }).ariaPressed).toBe(
      "true",
    );
    expect(chip("Lift-free day", "Any").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(await saved()).toBeUndefined();
    expect(await localDb.outbox.count()).toBe(0);
  });

  it("defaults the diet phase for an older saved settings row", async () => {
    const settings = {
      ...defaultSettings("UTC", 0),
      userId: 1,
      serverSeq: 1,
    };
    Reflect.deleteProperty(settings, "dietPhase");
    await localDb.rows("settings").put(settings);

    renderSettings();

    await screen.findByRole("radio", { name: "Maintain" });
    expect(chip("Diet phase", "Maintain").getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  it("saves each change to the settings row and the outbox", async () => {
    const user = userEvent.setup();
    renderSettings();

    await screen.findByRole("radio", { name: "Maintain" });
    await user.click(chip("Diet phase", "Cut"));
    await user.click(await screen.findByRole("radio", { name: "kg" }));
    await waitFor(async () => expect((await saved())?.weightUnit).toBe("kg"));

    await user.click(
      screen.getByRole("button", { name: "Increase Heaviest dumbbell" }),
    );
    await user.click(screen.getByRole("button", { name: "Sunday PM" }));
    await user.click(chip("Lift-free day", "Wed"));
    await user.click(chip("Long-run day", "Sat"));

    await waitFor(async () => {
      const row = await saved();
      expect(row?.equipment.dumbbells).toEqual({ min: 5, max: 125, step: 5 });
      expect(row?.availability.find((d) => d.weekday === 7)).toEqual({
        weekday: 7,
        am: true,
        pm: false,
        gym: true,
      });
      expect(row?.liftFreeDay).toBe(3);
      expect(row?.longRunDay).toBe(6);
      expect(row?.weightUnit).toBe("kg");
      expect(row?.dietPhase).toBe("cut");
    });
    const ops = await localDb.outbox.toArray();
    expect(ops).toHaveLength(6);
    expect(
      ops.every((op) => op.entity === "settings" && op.rowId === SETTINGS_ID),
    ).toBe(true);
  });

  it("edits the barbell range and toggles it off and on", async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.click(
      await screen.findByRole("button", {
        name: "Increase Heaviest barbell",
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Decrease Lightest barbell" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Increase Barbell step" }),
    );

    await waitFor(async () => {
      const row = await saved();
      expect(row?.equipment.barbells).toEqual({
        min: 17.5,
        max: 1202.5,
        step: 3,
      });
    });
    expect(
      await screen.findByText("17.5–1202.5 lb in 3 lb steps (396 weights)"),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "I have barbells" }));
    await waitFor(async () =>
      expect((await saved())?.equipment.barbells).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "I have barbells" }));
    expect(
      await screen.findByText("20–1200 lb in 2.5 lb steps (473 weights)"),
    ).toBeTruthy();
  });

  it("edits bands", async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.click(
      await screen.findByRole("button", { name: "Remove Light band" }),
    );
    await user.type(screen.getByLabelText("Band name"), "Mini");
    await user.click(screen.getByRole("button", { name: "Add band" }));
    await user.click(
      await screen.findByRole("button", { name: "Move Mini lighter" }),
    );

    await waitFor(async () =>
      expect((await saved())?.equipment.bands).toEqual([
        "Medium",
        "Heavy",
        "Mini",
        "Extra heavy",
      ]),
    );
  });

  it("turns dumbbells off and back on", async () => {
    const user = userEvent.setup();
    renderSettings();
    const owned = await screen.findByRole("button", {
      name: "I have dumbbells",
    });
    await user.click(owned);
    await waitFor(async () =>
      expect((await saved())?.equipment.dumbbells).toBeNull(),
    );
    // The saved row reaches the screen on the live query's next render.
    await waitFor(() => expect(screen.queryByText(/weights:/)).toBeNull());
    await user.click(owned);
    expect(await screen.findByText(/^24 weights:/)).toBeTruthy();
  });
});

describe("App updates", () => {
  const updates = () =>
    within(screen.getByRole("region", { name: "App updates" }));

  it("can't reload until an update is waiting", () => {
    const check = vi.fn();
    renderSettings({ status: "current", check, install: vi.fn() });
    expect(updates().getByText("You're on the latest version.")).toBeTruthy();
    expect(
      updates().getByRole<HTMLButtonElement>("button", {
        name: "Reload to update",
      }).disabled,
    ).toBe(true);
    expect(screen.getByRole("link", { name: "Settings" }).textContent).toBe(
      "Settings",
    );
  });

  it("checks for updates on tap", async () => {
    const check = vi.fn();
    renderSettings({ status: "idle", check, install: vi.fn() });
    await userEvent
      .setup()
      .click(updates().getByRole("button", { name: "Check for updates" }));
    expect(check).toHaveBeenCalledOnce();
  });

  it("disables checking while a check runs", () => {
    renderSettings({ status: "checking", check: vi.fn(), install: vi.fn() });
    expect(
      updates().getByRole<HTMLButtonElement>("button", {
        name: "Check for updates",
      }).disabled,
    ).toBe(true);
  });

  it("installs a waiting update and marks the Settings tab", async () => {
    const install = vi.fn();
    renderSettings({ status: "available", check: vi.fn(), install });
    expect(
      screen.getByRole("link", { name: "Settings, update available" }),
    ).toBeTruthy();
    await userEvent
      .setup()
      .click(updates().getByRole("button", { name: "Reload to update" }));
    expect(install).toHaveBeenCalledOnce();
  });

  it("explains when there's no service worker", () => {
    renderSettings();
    expect(
      updates().getByText("Updates aren't available in this browser."),
    ).toBeTruthy();
    expect(
      updates().getByRole<HTMLButtonElement>("button", {
        name: "Check for updates",
      }).disabled,
    ).toBe(true);
  });
});

describe("Export", () => {
  it("downloads everything as JSON and runs as CSV", async () => {
    const user = userEvent.setup();
    const blobs: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => {
        blobs.push(blob);
        return "blob:test";
      },
      revokeObjectURL: () => {},
    });
    renderSettings();
    const section = await screen.findByRole("region", { name: "Export" });
    await user.click(
      within(section).getByRole("button", { name: "Everything (JSON)" }),
    );
    await user.click(
      within(section).getByRole("button", { name: "Runs (CSV)" }),
    );
    await vi.waitFor(() => expect(blobs).toHaveLength(2));
    const json = JSON.parse(await blobs[0]!.text()) as { format: string };
    expect(json.format).toBe("workout-app/export");
    expect(blobs[1]!.type).toBe("text/csv");
    expect(await blobs[1]!.text()).toMatch(/^date,workout,distance/);
  });
});

describe("Report a problem", () => {
  const reports = () => localDb.rows("problem_report");
  const section = () =>
    within(screen.getByRole("region", { name: "Report a problem" }));

  beforeEach(async () => {
    await reports().clear();
    rememberScreen("/week");
  });

  it("saves a report with its details to the outbox and lists it as waiting", async () => {
    const user = userEvent.setup();
    renderSettings();
    const send = section().getByRole<HTMLButtonElement>("button", {
      name: "Send report",
    });
    expect(send.disabled).toBe(true);
    expect(await section().findByText("/week")).toBeTruthy();

    await user.type(
      section().getByLabelText(/What went wrong/),
      "  Rest timer kept going  ",
    );
    await user.click(send);

    expect(
      await screen.findByText("Report saved", { exact: true }),
    ).toBeTruthy();
    const [row] = await reports().toArray();
    expect(row).toMatchObject({
      text: "Rest timer kept going",
      screen: "/week",
      status: "new",
      githubIssue: null,
      serverSeq: 0,
    });
    expect(row?.appBuild).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
    expect(row?.userAgent).toBe(navigator.userAgent);
    expect((await localDb.outbox.toArray()).map((op) => op.entity)).toContain(
      "problem_report",
    );
    const list = await screen.findByRole("list", { name: "Your reports" });
    expect(within(list).getByText("Waiting to send")).toBeTruthy();
    expect(
      section().getByLabelText<HTMLTextAreaElement>(/What went wrong/).value,
    ).toBe("");
  });

  it("shows which reports were sent and which were filed", async () => {
    const row = (text: string, createdAt: number, fields: object) => ({
      id: newId(),
      userId: 1,
      createdAt,
      updatedAt: createdAt,
      deletedAt: null,
      text,
      appBuild: "2026-11-10T16:00Z",
      screen: null,
      userAgent: "test",
      syncStatus: "Synced",
      status: "new" as const,
      githubIssue: null,
      serverSeq: 3,
      ...fields,
    });
    await reports().bulkPut([
      row("Older", 1, { status: "filed", githubIssue: 112 }),
      row("Newer", 2, {}),
    ]);
    renderSettings();

    const list = await screen.findByRole("list", { name: "Your reports" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["NewerSent", "OlderFiled as #112"]);
  });
});

describe("Race goal", () => {
  const race = () => within(screen.getByRole("region", { name: "Race goal" }));

  it("saves a race from next Monday, warns, and removes it", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(await screen.findByRole("button", { name: "Add a race" }));
    await user.type(race().getByLabelText("Race name"), "City Marathon");
    await user.click(chip("Race distance", "Marathon"));
    await user.click(race().getByRole("button", { name: "Add a target time" }));
    await user.click(
      race().getByRole("button", { name: "Increase Target hours" }),
    );
    await user.click(
      race().getByRole("button", { name: "Increase Target hours" }),
    );
    const date = race().getByLabelText<HTMLInputElement>("Race date");
    const start = date.min;
    expect(new Date(`${start}T12:00:00`).getDay()).toBe(1);
    fireEvent.change(date, { target: { value: start } });
    expect(
      within(race().getByRole("list", { name: "Race warnings" })).getByText(
        /^Only 1 week to train; 16 is the least/,
      ),
    ).toBeTruthy();
    await user.click(race().getByRole("button", { name: "Save race" }));

    await waitFor(async () =>
      expect((await saved())?.goals.race).toEqual({
        name: "City Marathon",
        date: start,
        distanceValue: 42.195,
        distanceUnit: "km",
        targetSec: 2 * 3600,
        startDate: start,
      }),
    );
    expect(
      await race().findByText(
        `City Marathon: Marathon on ${start}, target 2:00:00.`,
      ),
    ).toBeTruthy();

    await user.click(race().getByRole("button", { name: "Remove race" }));
    await waitFor(async () => expect((await saved())?.goals.race).toBeNull());
  });

  it("lets a race this week change its target time", async () => {
    const today = localDateAt(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      Date.now(),
    );
    const goal = {
      name: "Parkrun",
      date: addDays(weekStartOf(today), 6),
      distanceValue: 5,
      distanceUnit: "km" as const,
      startDate: addDays(weekStartOf(today), -42),
    };
    await updateSettings((s) => ({ goals: { ...s.goals, race: goal } }));
    const user = userEvent.setup();
    renderSettings();
    await screen.findByRole("region", { name: "Race goal" });
    await user.click(await race().findByRole("button", { name: "Edit race" }));
    await user.click(race().getByRole("button", { name: "Add a target time" }));
    await user.click(
      race().getByRole("button", { name: "Increase Target minutes" }),
    );
    await user.click(race().getByRole("button", { name: "Save race" }));
    await waitFor(async () =>
      expect((await saved())?.goals.race).toEqual({ ...goal, targetSec: 60 }),
    );
  });
});
