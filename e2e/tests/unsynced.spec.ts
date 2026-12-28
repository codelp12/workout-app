import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

type PushResult = { opId: string; status: string };
type PullPage = {
  changes: {
    entity: string;
    row: { id: string; name?: string; notes?: string | null };
  }[];
  cursor: number;
  hasMore: boolean;
};
type ExportFile = { format: string; ops: { opId: string }[] };

const exercises: Record<string, string> = {
  chromium: "Barbell Curl",
  webkit: "Incline Push-Up",
};

async function signIn(page: Page) {
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
}

const warning = (page: Page) =>
  page.getByRole("status", { name: "Unsynced data" });

async function syncLibrary(page: Page) {
  await page.goto("/");
  await signIn(page);
  await page.goto("/library");
  await expect
    .poll(async () => {
      const status = page.getByText(/^\d+ exercises?$/);
      return (await status.count())
        ? parseInt((await status.textContent())!)
        : 0;
    })
    .toBeGreaterThan(800);
}

async function openExercise(page: Page, name: string) {
  if (new URL(page.url()).pathname !== "/library") {
    await page.goto("/library");
  }
  await page.getByLabel("Search exercises").fill(name);
  await page
    .getByRole("list", { name: "Exercises" })
    .getByRole("link")
    .filter({ has: page.getByText(name, { exact: true }) })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name, exact: true }),
  ).toBeVisible();
}

async function serverRows(page: Page, id: string) {
  const rows: PullPage["changes"] = [];
  for (let since = 0, more = true; more;) {
    const res = await page.request.get(`/api/sync/pull?since=${since}`);
    expect(res.ok()).toBe(true);
    const body = (await res.json()) as PullPage;
    rows.push(...body.changes);
    since = body.cursor;
    more = body.hasMore;
  }
  return rows
    .filter((change) => change.entity === "exercise" && change.row.id === id)
    .map(({ row }) => row);
}

test("unsynced data exports to a file that another device and the server can import", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const name = exercises[testInfo.project.name]!;
  const notes = `Exported notes ${testInfo.project.name} ${Date.now()}`;
  await syncLibrary(page);
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  await expect(warning(page)).toBeHidden();

  await context.setOffline(true);
  await openExercise(page, name);
  const exerciseId = new URL(page.url()).pathname.split("/").pop()!;
  await page.getByLabel("Personal notes").fill(notes);
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(warning(page)).toContainText("1 unsynced change");
  await page.screenshot({ path: testInfo.outputPath("unsynced-390x844.png") });

  const downloading = page.waitForEvent("download");
  await warning(page)
    .getByRole("button", { name: "Export unsynced data" })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^workout-app-unsynced-.*\.json$/,
  );
  const path = await download.path();
  const file = JSON.parse(await readFile(path, "utf8")) as ExportFile;
  expect(file.format).toBe("workout-app/unsynced");
  expect(file.ops).toHaveLength(1);

  const laptopContext = await browser.newContext();
  const laptop = await laptopContext.newPage();
  await syncLibrary(laptop);
  await laptop.getByRole("link", { name: "Settings" }).click();
  await laptop.getByLabel("Import unsynced data").setInputFiles(path);
  await expect(laptop.getByText("Imported 1 change.")).toBeVisible();
  await expect(laptop.getByTestId("sync-chip")).toHaveText("Synced");
  await openExercise(laptop, name);
  await expect(laptop.getByLabel("Personal notes")).toHaveValue(notes);
  expect(
    (await serverRows(laptop, exerciseId)).filter((row) => row.notes === notes),
  ).toHaveLength(1);

  // The file's ops are a valid push body; the server has them all already.
  const res = await laptop.request.post("/api/sync/push", {
    data: { ops: file.ops },
  });
  expect(res.ok()).toBe(true);
  const { results } = (await res.json()) as { results: PushResult[] };
  expect(results.map((r) => r.status)).toEqual(["duplicate"]);
  await laptopContext.close();

  // The phone's own queued op then lands as a duplicate too.
  await context.setOffline(false);
  await page.getByTestId("sync-chip").click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
  await expect(warning(page)).toBeHidden();
  expect(
    (await serverRows(page, exerciseId)).filter((row) => row.notes === notes),
  ).toHaveLength(1);
});
