import { expect, test } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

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

  // The server plans the current week on the first sync.
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Plan" })).toBeVisible();
  const currentBlock = page.getByRole("region", { name: "Current block" });
  await expect(currentBlock).toContainText(/Week \d+ of \d+/, {
    timeout: 15_000,
  });
  await expect(page.getByRole("region", { name: "Goals" })).toBeVisible();

  // Everything reads IndexedDB only, so a reload offline shows the same.
  await context.setOffline(true);
  await page.reload();
  await expect(currentBlock).toContainText(/Week \d+ of \d+/);
  await expect(page.getByRole("region", { name: "Goals" })).toBeVisible();
});
