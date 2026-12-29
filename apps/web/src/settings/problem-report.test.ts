// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { rememberScreen, reportDetails } from "./problem-report";

describe("rememberScreen", () => {
  it("remembers the last screen that wasn't Settings", async () => {
    rememberScreen("/week");
    rememberScreen("/settings");
    expect((await reportDetails()).screen).toBe("/week");
  });

  it("ignores the diagnostics pages but remembers other settings pages", async () => {
    rememberScreen("/log");
    rememberScreen("/settings/engine");
    expect((await reportDetails()).screen).toBe("/log");
    rememberScreen("/settings/sync");
    expect((await reportDetails()).screen).toBe("/log");
    rememberScreen("/settings/templates/abc");
    expect((await reportDetails()).screen).toBe("/settings/templates/abc");
  });
});
