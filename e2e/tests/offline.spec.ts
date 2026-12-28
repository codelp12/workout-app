import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "../credentials";

type PullPage = {
  changes: {
    entity: string;
    row: { id: string; name?: string; notes?: string | null };
  }[];
  cursor: number;
  hasMore: boolean;
};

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

async function signIn(page: Page) {
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
}

const exerciseNames: Record<string, string[]> = {
  chromium: ["Dumbbell Shrug", "Side Wrist Pull", "Zottman Curl"],
  webkit: [
    "Band Good Morning",
    "Incline Dumbbell Curl",
    "Push-Ups With Feet Elevated",
  ],
};

function exerciseFor(browser: string, testIndex: number) {
  return exerciseNames[browser]![testIndex]!;
}

async function syncLibrary(page: Page) {
  await waitForServiceWorker(page);
  await signIn(page);
  await page.goto("/library");
  await expect
    .poll(async () =>
      (await page.getByText(/^\d+ exercises?$/).count())
        ? parseInt((await page.getByText(/^\d+ exercises?$/).textContent())!)
        : 0,
    )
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

async function syncFromPeer(page: Page) {
  const pull = page.waitForResponse(
    (response) => response.url().includes("/api/sync/pull?") && response.ok(),
  );
  await page.getByTestId("sync-chip").click();
  await pull;
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");
}

/** Rows for `id` from the full sync pull, sharing the browser's session cookie. */
async function serverExerciseRows(page: Page, id: string) {
  const rows: PullPage["changes"] = [];
  for (let since = 0, more = true; more;) {
    const res = await page.request.get(`/api/sync/pull?since=${since}`);
    expect(res.ok()).toBe(true);
    const page_ = (await res.json()) as PullPage;
    rows.push(...page_.changes);
    since = page_.cursor;
    more = page_.hasMore;
  }
  return rows
    .filter((change) => change.entity === "exercise" && change.row.id === id)
    .map(({ row }) => row);
}

test("exercise notes saved offline sync exactly once after reconnecting", async ({
  page,
  context,
}, testInfo) => {
  const name = exerciseFor(testInfo.project.name, 0);
  const notes = `Offline notes ${testInfo.project.name} ${Date.now()}`;
  const chip = page.getByTestId("sync-chip");

  await syncLibrary(page);
  await expect(chip).toHaveText("Synced");

  await page.goto("/library");
  await context.setOffline(true);
  await page.reload();
  await openExercise(page, name);
  const exerciseId = new URL(page.url()).pathname.split("/").pop()!;
  await page.getByLabel("Personal notes").fill(notes);
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByText("Notes saved", { exact: true })).toBeVisible();
  await expect(chip).toHaveText("Offline · 1 pending");

  await page.reload();
  await expect(chip).toHaveText("Offline · 1 pending");
  await expect(page.getByLabel("Personal notes")).toHaveValue(notes);

  await page.screenshot({ path: testInfo.outputPath("offline-390x844.png") });

  await context.setOffline(false);
  await expect(chip).toHaveText("Synced");
  const rows = await serverExerciseRows(page, exerciseId);
  expect(rows.filter((row) => row.notes === notes)).toHaveLength(1);

  await page.screenshot({ path: testInfo.outputPath("synced-390x844.png") });
});

test("exercise notes saved while signed out queue until sign-in", async ({
  page,
}, testInfo) => {
  const name = exerciseFor(testInfo.project.name, 1);
  const notes = `Signed-out notes ${testInfo.project.name} ${Date.now()}`;
  const chip = page.getByTestId("sync-chip");

  await syncLibrary(page);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await openExercise(page, name);
  const exerciseId = new URL(page.url()).pathname.split("/").pop()!;
  await page.getByLabel("Personal notes").fill(notes);
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(chip).toHaveText("Sign in to sync · 1 pending");

  await page.reload();
  await expect(chip).toHaveText("Sign in to sync · 1 pending");
  await expect(page.getByLabel("Personal notes")).toHaveValue(notes);

  await signIn(page);
  await expect(chip).toHaveText("Synced");
  const rows = await serverExerciseRows(page, exerciseId);
  expect(rows.filter((row) => row.notes === notes)).toHaveLength(1);
});

test("another device pulls and clears exercise notes", async ({
  page,
  browser,
}, testInfo) => {
  const name = exerciseFor(testInfo.project.name, 2);
  const notes = `Shared notes ${testInfo.project.name} ${Date.now()}`;
  await syncLibrary(page);

  const laptopContext = await browser.newContext();
  const laptop = await laptopContext.newPage();
  await syncLibrary(laptop);

  await openExercise(page, name);
  await page.getByLabel("Personal notes").fill(notes);
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByTestId("sync-chip")).toHaveText("Synced");

  await syncFromPeer(laptop);
  await laptop.getByLabel("Search exercises").fill(name);
  await laptop
    .getByRole("list", { name: "Exercises" })
    .getByRole("link")
    .filter({ has: laptop.getByText(name, { exact: true }) })
    .click();
  await expect(laptop.getByLabel("Personal notes")).toHaveValue(notes);

  await laptop.getByLabel("Personal notes").fill("");
  await laptop.getByRole("button", { name: "Save notes" }).click();
  await expect(laptop.getByTestId("sync-chip")).toHaveText("Synced");
  await syncFromPeer(page);
  await page.reload();
  await expect(page.getByLabel("Personal notes")).toHaveValue("");
  await laptopContext.close();
});
