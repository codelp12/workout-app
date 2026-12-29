// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ToastProvider } from "../components/Toast";
import { Navigation } from "../Navigation";
import { localDb } from "../sync";
import type { OutboxEntry, RejectedEntry } from "../sync/local-db";

beforeAll(() => {
  window.scrollTo = () => {};
});

beforeEach(async () => {
  await Promise.all([
    ...localDb.tables.map((t) => t.clear()),
    localDb.outbox.clear(),
  ]);
  localStorage.clear();
});
afterEach(cleanup);

const renderAt = (path: string) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Navigation />
      </MemoryRouter>
    </ToastProvider>,
  );

const pendingOp = (n: number): OutboxEntry =>
  ({
    opId: `op-${n}`,
    entity: "exercise",
    action: "upsert",
    seq: n,
    rowId: `row-${n}`.padEnd(36, "x"),
    queuedAt: Date.UTC(2026, 11, 28, 15, n),
    data: { id: `row-${n}`.padEnd(36, "x"), name: "private notes" },
  }) as OutboxEntry;

const rejectedOp = (n: number, error: string): RejectedEntry =>
  ({
    opId: `rop-${n}`,
    rejectedAt: Date.UTC(2026, 11, 28, 16, n),
    error,
    op: {
      opId: `rop-${n}`,
      entity: "session_log",
      action: "upsert",
      data: { id: `rej-${n}`.padEnd(36, "x") },
    },
  }) as RejectedEntry;

describe("SyncDebug", () => {
  it("shows the state and recorded sync info", async () => {
    renderAt("/settings/sync");
    const state = await screen.findByRole("region", { name: "State" });
    within(state).getByText(/Synced/);
    within(state).getByText("(idle)");
    within(state).getByText("Never on this device");
    within(state).getByText("None recorded");

    await localDb.meta.put({
      key: "lastSyncAt",
      value: +new Date(2024, 11, 24, 12),
    });
    await localDb.meta.put({
      key: "lastError",
      value: {
        at: +new Date(2024, 11, 26, 12),
        message: "/api/sync/pull returned HTTP 500",
      },
    });
    await localDb.meta.put({ key: "cursor", value: 42 });

    await within(state).findByText(/2024-12-24/);
    await within(state).findByText(/2024-12-26/);
    await within(state).findByText(/returned HTTP 500/);
    await within(state).findByText("42");
  });

  it("lists pending and rejected ops, updating live", async () => {
    await localDb.outbox.put(pendingOp(1));
    await localDb.rejected.put(rejectedOp(1, "Too large to sync"));
    renderAt("/settings/sync");

    const pending = await screen.findByRole("region", {
      name: "Pending ops (1)",
    });
    within(pending).getByText(/exercise upsert row-1/);
    const rejected = await screen.findByRole("region", {
      name: "Rejected ops (1)",
    });
    within(rejected).getByText(/session_log upsert rej-1/);
    within(rejected).getByText("Too large to sync");

    await localDb.outbox.put(pendingOp(2));
    await screen.findByRole("region", { name: "Pending ops (2)" });
  });

  it("caps the rendered lists at 50", async () => {
    await localDb.outbox.bulkPut(
      Array.from({ length: 52 }, (_, i) => pendingOp(i + 1)),
    );
    renderAt("/settings/sync");

    const pending = await screen.findByRole("region", {
      name: "Pending ops (52)",
    });
    await within(pending).findByText("…and 2 more");
  });

  it("copies a report that carries no op payloads", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await localDb.outbox.put(pendingOp(1));
    renderAt("/settings/sync");
    await screen.findByRole("region", { name: "Pending ops (1)" });

    // fireEvent, not userEvent: userEvent.setup() stubs navigator.clipboard.
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy for a problem report" }),
    );
    await screen.findByText("Copied");
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toContain("Sync debug");
    expect(text).toContain("Pending ops: 1");
    expect(text).not.toContain("private notes");
  });

  it("shows the text in a textarea when copying fails", async () => {
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    renderAt("/settings/sync");

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy for a problem report" }),
    );
    await screen.findByText("Couldn't copy. Select the text below.");
    const box = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(box.value).toContain("Sync debug");
  });
});
