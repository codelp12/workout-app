import "fake-indexeddb/auto";
import {
  DEFAULT_BARBELL_RANGE,
  DEFAULT_EQUIPMENT,
  defaultSettings,
  SETTINGS_ID,
  type EntityRow,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { localDb } from "../sync";
import { readSettings } from "./settings";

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

describe("readSettings", () => {
  beforeEach(async () => {
    await localDb.rows("settings").clear();
  });

  it("normalizes a legacy barbell list before returning settings", async () => {
    await localDb.rows("settings").put(legacySettings());
    expect((await readSettings()).equipment.barbells).toEqual(
      DEFAULT_BARBELL_RANGE,
    );
  });

  it("uses defaults when the settings row is missing", async () => {
    const settings = await readSettings();
    expect(settings.id).toBe(SETTINGS_ID);
    expect(settings.equipment.barbells).toEqual(DEFAULT_BARBELL_RANGE);
  });
});
