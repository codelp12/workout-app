import "fake-indexeddb/auto";
import {
  DEFAULT_EQUIPMENT,
  defaultSettings,
  type EntityRow,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../sync";
import { readWeeklyLiftReview } from "./lift-review";

const legacySettings = (): EntityRow<"settings"> =>
  ({
    ...defaultSettings("UTC", 0),
    userId: 1,
    serverSeq: 1,
    equipment: {
      ...DEFAULT_EQUIPMENT,
      barbells: [20, 30, 40],
    },
  }) as unknown as EntityRow<"settings">;

describe("readWeeklyLiftReview", () => {
  beforeEach(async () => {
    await Promise.all(
      (
        [
          "session_log",
          "set_log",
          "planned_item",
          "planned_session",
          "exercise",
          "settings",
        ] as const
      ).map((table) => localDb.rows(table).clear()),
    );
  });

  it("reads settings with a legacy barbell list", async () => {
    await localDb.rows("settings").put(legacySettings());
    const review = await readWeeklyLiftReview("2026-11-09");
    expect(review.exercises).toEqual([]);
  });
});
