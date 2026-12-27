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

  // replanUpcoming only touches sessions dated today or later, and no run is
  // ever planned on a Sunday — so on Sundays the replan has nothing to
  // prescribe. Move the week's last run to today at the protocol level
  // (client move overrides don't change the server-side date) so the
  // assertion holds on any weekday.
  const today = await page.evaluate(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
  await page.evaluate(async (date) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("workout-app");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("open failed"));
    });
    const sessions = await new Promise<Record<string, unknown>[]>(
      (resolve, reject) => {
        const req = db
          .transaction("planned_session")
          .objectStore("planned_session")
          .getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("read failed"));
      },
    );
    db.close();
    const run = sessions
      .filter((s) => s.modality === "run" && s.deletedAt === null)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .pop();
    if (!run) throw new Error("no run in the pulled plan");
    const data: Record<string, unknown> = {
      ...run,
      date,
      updatedAt: Date.now(),
    };
    delete data.userId;
    delete data.serverSeq;
    const res = await fetch("/api/sync/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ops: [
          {
            opId: crypto.randomUUID(),
            entity: "planned_session",
            action: "upsert",
            data,
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`move-to-today push failed: ${res.status}`);
  }, today);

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
