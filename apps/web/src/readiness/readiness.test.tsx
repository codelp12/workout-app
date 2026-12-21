// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  addDays,
  localDateAt,
  plannedSessionId,
  readinessCheckinId,
  weekStartOf,
  type ReadinessCheckin,
} from "@workout-app/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { planProvisionalWeek } from "../plan/provisional";
import { Today } from "../screens/Today";
import { deviceTimezone } from "../settings/settings";
import { localDb } from "../sync";
import { ReadinessCard } from "./ReadinessCard";
import {
  readTodayReadiness,
  recordSuggestionAction,
  saveReadinessCheckin,
} from "./readiness";

beforeAll(() => {
  window.scrollTo = () => {};
});

const today = localDateAt(deviceTimezone(), Date.now());

const checkinRow = (
  date: string,
  overrides: Partial<ReadinessCheckin> = {},
): ReadinessCheckin => ({
  id: readinessCheckinId(date),
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
  date,
  sleep: 4,
  energy: 4,
  soreness: { legs: 1, upperPush: 1, upperPull: 1, forearmsFingers: 1 },
  motivation: null,
  painFlags: [],
  restingHr: null,
  hrv: null,
  bodyweight: null,
  suggestionAction: null,
  ...overrides,
});

beforeEach(async () => {
  await Promise.all([
    localDb.rows("readiness_checkin").clear(),
    localDb.rows("planned_session").clear(),
    localDb.rows("planned_item").clear(),
    localDb.rows("settings").clear(),
    localDb.outbox.clear(),
  ]);
});

afterEach(() => cleanup());

describe("readiness storage", () => {
  it("saves a check-in locally, queues an outbox op, and records accept/override", async () => {
    await saveReadinessCheckin({
      date: today,
      sleep: 3,
      energy: 2,
      soreness: { legs: 2, upperPush: 0, upperPull: 1, forearmsFingers: 0 },
      motivation: 4,
      painFlags: [{ region: "shoulder", severity: 5 }],
      restingHr: 55,
      hrv: 60,
      bodyweight: { value: 175, unit: "lb" },
    });

    const loaded = await readTodayReadiness(today);
    expect(loaded.checkin?.sleep).toBe(3);
    expect(loaded.assessment?.effectiveReadiness).toBe("red");
    expect(await localDb.outbox.count()).toBe(1);

    await recordSuggestionAction(today, "overridden");
    const updated = await readTodayReadiness(today);
    expect(updated.checkin?.suggestionAction).toBe("overridden");
    expect(await localDb.outbox.count()).toBe(2);
  });
});

describe("Today readiness check-in UI", () => {
  it("logs a daily check-in from Today, shows pain suggestions, and accepts or overrides", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Today />
      </MemoryRouter>,
    );

    const openBtn = await screen.findByRole("button", { name: "Check in" });
    await user.click(openBtn);

    const dialog = await screen.findByRole("dialog", {
      name: "Daily check-in",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Sleep 2 of 5" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Energy 2 of 5" }),
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Pain region"),
      "shoulder",
    );
    await user.selectOptions(
      within(dialog).getByLabelText("Pain severity"),
      "5",
    );
    await user.click(within(dialog).getByRole("button", { name: "Add flag" }));
    await user.click(
      within(dialog).getByRole("button", { name: "Save check-in" }),
    );

    const section = await screen.findByRole("region", {
      name: "Readiness check-in",
    });
    expect(await within(section).findByText("Red")).toBeTruthy();
    expect(within(section).getByText("Shoulder 5/10")).toBeTruthy();
    expect(
      within(section).getByText(/Switch to easy aerobic work/),
    ).toBeTruthy();

    await user.click(
      within(section).getByRole("button", { name: "Train as planned" }),
    );
    expect(
      await within(section).findByText("Overridden — training as planned"),
    ).toBeTruthy();

    const stored = await readTodayReadiness(today);
    expect(stored.checkin?.suggestionAction).toBe("overridden");
  });

  it("shows yellow baseline suggestions and clinician note on 7+ day persistent pain", async () => {
    // 14-day baseline alternating 3 and 5 (mean 4, stdDev 1) with persistent knee pain for 6 prior days.
    for (let i = 14; i >= 1; i -= 1) {
      const date = addDays(today, -i);
      const high = i % 2 === 0;
      await localDb.rows("readiness_checkin").put(
        checkinRow(date, {
          sleep: high ? 5 : 3,
          energy: high ? 5 : 3,
          soreness: high
            ? { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 }
            : { legs: 2, upperPush: 2, upperPull: 2, forearmsFingers: 2 },
          painFlags: i <= 6 ? [{ region: "knee", severity: 2 }] : [],
        }),
      );
    }
    await localDb.rows("readiness_checkin").put(
      checkinRow(today, {
        sleep: 3,
        energy: 3,
        soreness: { legs: 2, upperPush: 2, upperPull: 2, forearmsFingers: 2 },
        painFlags: [{ region: "knee", severity: 2 }],
      }),
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Today />
      </MemoryRouter>,
    );

    const section = await screen.findByRole("region", {
      name: "Readiness check-in",
    });
    expect(await within(section).findByText("Yellow")).toBeTruthy();
    expect(
      within(section).getByText(/consider seeing a clinician/),
    ).toBeTruthy();

    await user.click(
      within(section).getByRole("button", { name: "Accept adjustments" }),
    );
    expect(
      await within(section).findByText("Adjustments accepted"),
    ).toBeTruthy();
  });

  it("converts saved bodyweight when editing under a different weight unit", async () => {
    await saveReadinessCheckin({
      date: today,
      sleep: 4,
      energy: 4,
      soreness: { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 },
      motivation: null,
      painFlags: [],
      restingHr: null,
      hrv: null,
      bodyweight: { value: 180, unit: "lb" },
    });
    const data = await readTodayReadiness(today);

    const user = userEvent.setup();
    render(<ReadinessCard date={today} data={data} weightUnit="kg" />);

    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Daily check-in",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Sleep 5 of 5" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save check-in" }),
    );

    const updated = await readTodayReadiness(today);
    expect(updated.checkin?.sleep).toBe(5);
    expect(updated.checkin?.bodyweight).toEqual({ value: 81.6, unit: "kg" });
  });

  it("saves an open check-in draft under the date it was opened for across midnight", async () => {
    const yesterday = addDays(today, -1);
    const yesterdayData = await readTodayReadiness(yesterday);
    const todayData = await readTodayReadiness(today);

    const user = userEvent.setup();
    const { rerender } = render(
      <ReadinessCard date={yesterday} data={yesterdayData} weightUnit="lb" />,
    );

    await user.click(screen.getByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Daily check-in",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Sleep 2 of 5" }),
    );

    rerender(<ReadinessCard date={today} data={todayData} weightUnit="lb" />);

    await user.click(
      within(dialog).getByRole("button", { name: "Save check-in" }),
    );

    expect((await readTodayReadiness(yesterday)).checkin?.sleep).toBe(2);
    expect((await readTodayReadiness(today)).checkin).toBeNull();
  });

  it("updates today's planned climb locally when accepting red pain and reverts on override", async () => {
    const monday = weekStartOf(today);
    const mondayMs = Date.parse(`${monday}T15:00:00Z`);
    await localDb.rows("week").clear();
    await localDb.rows("planned_session").clear();
    await localDb.rows("planned_item").clear();
    await planProvisionalWeek(localDb, mondayMs);

    const climbId = plannedSessionId(monday, "limit");
    const climbSession = await localDb.rows("planned_session").get(climbId);
    expect(climbSession?.workoutType).toBe("limit");
    const climbDate = climbSession!.date;
    const climbMs = Date.parse(`${climbDate}T15:00:00Z`);

    await saveReadinessCheckin(
      {
        date: climbDate,
        sleep: 3,
        energy: 3,
        soreness: { legs: 0, upperPush: 0, upperPull: 0, forearmsFingers: 0 },
        motivation: null,
        painFlags: [{ region: "fingers", severity: 5 }],
        restingHr: null,
        hrv: null,
        bodyweight: null,
      },
      localDb,
      climbMs,
    );
    // Advisory only until accepted.
    expect(
      (await localDb.rows("planned_session").get(climbId))?.workoutType,
    ).toBe("limit");

    await recordSuggestionAction(climbDate, "accepted", localDb, climbMs + 1);
    expect(
      (await localDb.rows("planned_session").get(climbId))?.workoutType,
    ).toBe("volume");
    expect((await localDb.rows("planned_session").get(climbId))?.intent).toBe(
      "recovery",
    );

    await recordSuggestionAction(climbDate, "overridden", localDb, climbMs + 2);
    expect(
      (await localDb.rows("planned_session").get(climbId))?.workoutType,
    ).toBe("limit");
  });
});
