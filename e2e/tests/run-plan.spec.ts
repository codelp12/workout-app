import { expect, test } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

const paces = /\d+:\d\d–\d+:\d\d\/mi/;

// Only Chromium changes setup; both browser projects share one server.
test("a setup run programs the week's runs with paces", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "changes shared settings");
  await page.goto("/week?show=run");
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");

  // On Sunday the default schedule places all runs on Tue/Wed/Sat, leaving no
  // upcoming run in the current week to replan unless one is moved onto today.
  const sunday = page.getByRole("listitem", { name: /^Sunday,/ });
  if ((await sunday.getAttribute("aria-current")) === "date") {
    await page.getByRole("button", { name: /^Long run, / }).click();
    const sheet = page.getByRole("dialog", { name: "Long run" });
    await sheet
      .getByRole("radiogroup", { name: "Day" })
      .getByRole("radio", { name: /^Sun / })
      .click();
    await sheet.getByRole("button", { name: /^Move/ }).click();
    await expect(
      sunday.getByRole("button", { name: /^Long run, / }),
    ).toBeVisible();
    await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  }

  await page.goto("/onboarding");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Add a recent run" }).click();
  await expect(page.getByText(/^VDOT \d+\.\d$/)).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Today" }),
  ).toBeVisible();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");

  // The server replans this week's upcoming runs from the new VDOT.
  await page.goto("/week?show=run");
  const run = page
    .getByRole("button", {
      name: /^(Easy run|Threshold run|Intervals|Long run), /,
    })
    .filter({ hasText: paces })
    .first();
  await expect(async () => {
    await page.reload();
    await expect(run).toBeVisible({ timeout: 2000 });
  }).toPass();
  await expect(run).toContainText(/RPE \d/);
  const title = (await run.getAttribute("aria-label"))!.split(", ")[0]!;
  await run.click();
  await page
    .getByRole("dialog", { name: title })
    .getByRole("button", { name: /^(Open|Resume) session$/ })
    .click();
  await expect(
    page.getByRole("list", { name: "Planned workout" }),
  ).toContainText(paces);
});
