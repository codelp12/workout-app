import { expect, test, type Page } from "@playwright/test";
import {
  blockId,
  localDateAt,
  weekId,
  weekStartOf,
} from "../../packages/shared/dist/index.js";
import { E2E_PASSWORD } from "../credentials";

/**
 * Puts the current week and its block straight into IndexedDB, outside the
 * outbox. Every planned week on the shared server belongs to another spec,
 * so generating through the app could collide with them.
 */
const seedBlock = (page: Page) =>
  page.evaluate(
    async ({ block, week }) => {
      const open = indexedDB.open("workout-app");
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(new Error("Couldn't open the database"));
      });
      const tx = db.transaction(["block", "week"], "readwrite");
      tx.objectStore("block").put(block);
      tx.objectStore("week").put(week);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(new Error("Seeding was aborted"));
      });
      db.close();
    },
    (() => {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const monday = weekStartOf(localDateAt(timezone, Date.now()));
      const blockStart = weekStartOf(
        localDateAt(timezone, Date.now() - 14 * 24 * 60 * 60 * 1000),
      );
      const now = Date.now();
      const row = () => ({
        userId: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        serverSeq: 0,
      });
      return {
        block: {
          id: blockId(blockStart),
          ...row(),
          name: "Block A",
          startDate: blockStart,
          weekCount: 4,
          engineVersion: "e2e",
        },
        week: {
          id: weekId(monday),
          ...row(),
          blockId: blockId(blockStart),
          index: 2,
          startDate: monday,
          type: "loading",
          engineVersion: "e2e",
        },
      };
    })(),
  );

test("the Plan screen reads local data, offline too", async ({
  page,
  context,
}) => {
  await page.goto("/week");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  // "Synced" shows mid-pull, so wait for the library to arrive before
  // seeding — a still-running pull would overwrite the seeded week.
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(
    page.getByRole("link", { name: /Dumbbell Bench Press/ }).first(),
  ).toBeVisible();

  await seedBlock(page);
  await page.goto("/week");
  await page.getByRole("link", { name: "Plan" }).click();
  await expect(page.getByRole("heading", { name: "Plan" })).toBeVisible();
  const currentBlock = page.getByRole("region", { name: "Current block" });
  await expect(currentBlock).toContainText("Block A");
  await expect(page.getByRole("region", { name: "Goals" })).toBeVisible();

  // Everything reads IndexedDB only, so a reload offline shows the same.
  await context.setOffline(true);
  await page.reload();
  await expect(currentBlock).toContainText("Block A");
  await expect(currentBlock).toContainText("Week 3 of 4");
  await expect(page.getByRole("region", { name: "Goals" })).toBeVisible();
});
