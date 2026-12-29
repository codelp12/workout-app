import { describe, expect, it } from "vitest";
import { buildSyncReport, type DebugOp } from "./sync-report";

const base: Parameters<typeof buildSyncReport>[0] = {
  appBuild: "abc1234",
  stateLabel: "Synced",
  state: "idle",
  lastSyncAt: +new Date(2026, 11, 28, 15, 30),
  lastError: {
    at: +new Date(2026, 11, 28, 15, 31),
    message: "/api/sync/pull returned HTTP 500",
  },
  cursor: 42,
  pending: [],
  rejected: [],
};

const op = (i: number, error?: string): DebugOp => ({
  entity: "exercise",
  action: "upsert",
  rowId: `row-${i}-`.padEnd(36, "x"),
  at: +new Date(2026, 11, 28, 15, 32),
  error,
});

describe("buildSyncReport", () => {
  it("covers build, state, sync, error, cursor and counts", () => {
    const text = buildSyncReport(base);
    expect(text).toContain("Build: abc1234");
    expect(text).toContain("State: Synced (idle)");
    expect(text).toContain("Last sync: 2026-12-28 15:30");
    expect(text).toMatch(/Times: local \(UTC[+-]\d\d:\d\d\)/);
    expect(text).toContain("/api/sync/pull returned HTTP 500");
    expect(text).toContain("Pull cursor: 42");
    expect(text).toContain("Pending ops: 0");
    expect(text).toContain("Rejected ops: 0");
  });

  it("says Never/None when nothing is recorded", () => {
    const text = buildSyncReport({
      ...base,
      lastSyncAt: null,
      lastError: null,
      cursor: null,
    });
    expect(text).toContain("Never on this device");
    expect(text).toContain("None recorded");
    expect(text).toContain("Pull cursor: none");
  });

  it("lists ops without their data payloads", () => {
    const withNotes = {
      entity: "exercise_notes",
      action: "upsert",
      rowId: "abcd1234-0000-0000-0000-000000000000",
      at: 1000,
      data: { notes: "seat height 4 — secret payload text" },
    } as unknown as DebugOp;
    const text = buildSyncReport({
      ...base,
      pending: [withNotes],
      rejected: [{ ...withNotes, rowId: "ffff0000", error: "bad name" }],
    });
    expect(text).toContain("exercise_notes upsert abcd1234");
    expect(text).toContain("ffff0000");
    expect(text).toContain("bad name");
    expect(text).not.toContain("seat height");
    expect(text).not.toContain("payload");
  });

  it("caps each list at 10 with a more-line and errors at 200 chars", () => {
    const text = buildSyncReport({
      ...base,
      pending: Array.from({ length: 25 }, (_, i) => op(i)),
      rejected: [{ ...op(0, "x".repeat(500)), entity: "session_log" }],
    });
    expect(text).toContain("Pending ops: 25");
    expect(text).toContain("…and 15 more");
    expect((text.match(/- exercise upsert/g) ?? []).length).toBe(10);
    expect(text).not.toContain("x".repeat(201));
  });

  it("never exceeds 3500 chars, however many long entries", () => {
    const text = buildSyncReport({
      ...base,
      lastError: { at: 1, message: "e".repeat(300) },
      pending: Array.from({ length: 50 }, (_, i) => ({
        ...op(i),
        entity: "a-very-long-entity-name",
        error: undefined,
      })),
      rejected: Array.from({ length: 50 }, (_, i) =>
        op(i, "a fairly long rejection message ".repeat(10)),
      ),
    });
    expect(text.length).toBeLessThanOrEqual(3500);
    expect(text).toContain("Rejected ops: 50");
  });
});
