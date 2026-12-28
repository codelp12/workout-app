import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

async function signIn(page: Page) {
  await page.goto("/week");
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  // "Synced" shows mid-pull; the server's plan items arrive after the library.
  await expect(page.getByText("No exercises yet")).toHaveCount(0);
}

async function waitForServiceWorker(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // The first load isn't controlled yet; a reload hands it to the worker.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
}

// The review only reads this device's IndexedDB, so opening it writes
// nothing the other specs on the shared server can trip over.
test("the weekly review opens from Week and still renders offline", async ({
  page,
  context,
}, testInfo) => {
  await signIn(page);
  await waitForServiceWorker(page);

  await page.goto("/week");
  await page.getByRole("link", { name: "Weekly review" }).click();
  await expect(page).toHaveURL(/\/week\/review$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Weekly review" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "This week", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Done vs planned" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Training load" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Running" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("weekly-review-390x844.png"),
    fullPage: true,
  });

  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "Weekly review" }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Done vs planned" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("weekly-review-offline-390x844.png"),
    fullPage: true,
  });
});
