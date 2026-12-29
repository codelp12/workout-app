import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

/**
 * Puts one finished bench session straight into IndexedDB, outside the outbox.
 * Every planned lift belongs to another spec on the shared server, so logging
 * through the player would collide with them.
 */
const seedSession = (page: Page) =>
  page.evaluate(async () => {
    const open = indexedDB.open("workout-app");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(new Error("Couldn't open the database"));
    });
    const tx = db.transaction(
      ["exercise", "session_log", "set_log", "run_log", "ascent"],
      "readwrite",
    );
    let benchId = "";
    const all = tx.objectStore("exercise").getAll();
    all.onsuccess = () => {
      const bench = (all.result as { id: string; name: string }[]).find(
        (e) => e.name === "Dumbbell Bench Press",
      )!;
      benchId = bench.id;
      const now = Date.now();
      const today = new Date().toLocaleDateString("en-CA");
      const row = () => ({
        id: crypto.randomUUID(),
        userId: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        serverSeq: 0,
      });
      const log = (modality: string) => ({
        ...row(),
        plannedSessionId: null,
        modality,
        startedAt: now,
        endedAt: now,
        localDate: today,
        timezone: "UTC",
        rpe: null,
        notes: null,
        checked: [],
      });
      const lift = log("lift");
      tx.objectStore("session_log").put(lift);
      tx.objectStore("set_log").put({
        ...row(),
        sessionLogId: lift.id,
        exerciseId: bench.id,
        index: 0,
        loadValue: 115,
        loadUnit: "lb",
        band: null,
        reps: 7,
        rir: 0,
        isWarmup: false,
        completedAt: now,
      });
      const run = log("run");
      tx.objectStore("session_log").put(run);
      tx.objectStore("run_log").put({
        ...row(),
        sessionLogId: run.id,
        workoutType: "easy",
        distanceValue: 3.1,
        distanceUnit: "mi",
        durationSec: 1581,
        avgHr: null,
        elevationValue: null,
        elevationUnit: null,
        rpe: 4,
        splits: [],
        completed: true,
      });
      const climb = log("climb");
      tx.objectStore("session_log").put(climb);
      for (const ascent of [
        { grade: "V3", style: "send" },
        { grade: "V5", style: "flash" },
      ]) {
        tx.objectStore("ascent").put({
          ...row(),
          sessionLogId: climb.id,
          projectId: null,
          attempts: 1,
          tags: [],
          ...ascent,
        });
      }
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new Error("Seeding was aborted"));
    });
    db.close();
    return benchId;
  });

test("lifting progress renders from local data, offline too", async ({
  page,
  context,
}, testInfo) => {
  await page.goto("/log");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  // "Synced" shows mid-pull, so wait for the library to arrive.
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(
    page.getByRole("link", { name: /Dumbbell Bench Press/ }).first(),
  ).toBeVisible();
  const benchId = await seedSession(page);

  // Progress reads IndexedDB only, so it loads with no network.
  await context.setOffline(true);
  await page.goto("/log?view=progress");
  const estimate = page.getByRole("region", { name: "Estimated 1RM" });
  await page
    .getByRole("combobox", { name: "Exercise" })
    .selectOption({ label: "Dumbbell Bench Press" });
  await expect(
    estimate.getByRole("img", {
      name: /Estimated 1RM, Dumbbell Bench Press/,
    }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Records" })
      .getByRole("link", { name: /115 lb × 7/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Weekly hard sets" }),
  ).toBeVisible();
  // Consistency calendar plus the seeded run and climb, all read offline.
  const consistency = page.getByRole("region", { name: "Consistency" });
  await expect(
    consistency.getByRole("table", { name: "Consistency calendar" }),
  ).toBeVisible();
  await expect(consistency).toContainText("sessions on");
  await expect(
    page.getByRole("region", { name: "Running volume" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Running pace" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Boulder pyramid (V-scale)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Hardest boulders" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("progress-lifting-390x844.png"),
    fullPage: true,
  });

  // The same local data feeds the exercise's History on its detail page.
  await page.goto(`/library/${benchId}`);
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText("session");
  await expect(history.getByText("115 lb × 7 · to failure")).toBeVisible();
  await context.setOffline(false);
});
