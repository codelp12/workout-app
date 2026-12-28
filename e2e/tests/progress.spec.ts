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
      ["exercise", "session_log", "set_log"],
      "readwrite",
    );
    const all = tx.objectStore("exercise").getAll();
    all.onsuccess = () => {
      const bench = (all.result as { id: string; name: string }[]).find(
        (e) => e.name === "Dumbbell Bench Press",
      )!;
      const now = Date.now();
      const row = () => ({
        id: crypto.randomUUID(),
        userId: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        serverSeq: 0,
      });
      const log = {
        ...row(),
        plannedSessionId: null,
        modality: "lift",
        startedAt: now,
        endedAt: now,
        localDate: new Date().toLocaleDateString("en-CA"),
        timezone: "UTC",
        rpe: null,
        notes: null,
        checked: [],
      };
      tx.objectStore("session_log").put(log);
      tx.objectStore("set_log").put({
        ...row(),
        sessionLogId: log.id,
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
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new Error("Seeding was aborted"));
    });
    db.close();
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
  await seedSession(page);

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
  await page.screenshot({
    path: testInfo.outputPath("progress-lifting-390x844.png"),
    fullPage: true,
  });
  await context.setOffline(false);
});
