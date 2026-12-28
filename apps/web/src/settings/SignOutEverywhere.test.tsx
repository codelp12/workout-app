// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localDb, syncEngine } from "../sync";
import { project } from "../sync/test-helpers";
import { saveRow } from "../sync/writes";
import { SignOutEverywhere } from "./SignOutEverywhere";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await Promise.all(localDb.tables.map((table) => table.clear()));
});

const stubFetch = (logoutAll: () => Response) => {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.endsWith("/api/auth/logout-all"))
      return Promise.resolve(logoutAll());
    // The next push after signing out everywhere gets a 401.
    return Promise.resolve(new Response("{}", { status: 401 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

async function confirmDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: "Sign out all devices" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Sign out all devices?" });
  await user.click(
    within(dialog).getByRole("button", { name: "Sign out all devices" }),
  );
}

describe("SignOutEverywhere", () => {
  it("asks for confirmation before calling logout-all", async () => {
    const fetchMock = stubFetch(() => Response.json({ ok: true }));
    const user = userEvent.setup();
    render(<SignOutEverywhere />);

    await user.click(
      screen.getByRole("button", { name: "Sign out all devices" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Sign out all devices?",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls logout-all, leaves queued writes and shows the status line", async () => {
    const fetchMock = stubFetch(() => Response.json({ ok: true }));
    await saveRow(localDb, "project", project("Queued"));
    const user = userEvent.setup();
    render(<SignOutEverywhere />);

    await confirmDialog(user);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout-all", {
        method: "POST",
      }),
    );
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Signed out everywhere. Sign in again to sync.",
    );
    await syncEngine.sync();
    expect(await localDb.outbox.count()).toBe(1);
  });

  it("alerts when signing out everywhere fails", async () => {
    stubFetch(() => new Response("{}", { status: 500 }));
    await saveRow(localDb, "project", project("Queued"));
    const user = userEvent.setup();
    render(<SignOutEverywhere />);

    await confirmDialog(user);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't sign out. Try again when you're online.",
    );
    await syncEngine.sync();
    expect(await localDb.outbox.count()).toBe(1);
  });
});
