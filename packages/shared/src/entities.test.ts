import { describe, expect, it } from "vitest";
import { DEFAULT_EQUIPMENT, defaultSettings } from "./defaults.js";
import { equipmentSchema, settingsSchema } from "./entities.js";

describe("equipmentSchema barbells", () => {
  const parseBarbells = (barbells: unknown) =>
    equipmentSchema.parse({ ...DEFAULT_EQUIPMENT, barbells }).barbells;

  it("normalizes non-empty legacy lists to the default range", () => {
    expect(parseBarbells([20, 30, 40])).toEqual({
      min: 20,
      max: 1200,
      step: 2.5,
    });
  });

  it("normalizes an empty legacy list to no fixed barbells", () => {
    expect(parseBarbells([])).toBeNull();
  });

  it("round-trips the range shape", () => {
    const range = { min: 20, max: 1200, step: 2.5 };
    expect(parseBarbells(range)).toEqual(range);
  });
});

describe("settings schema", () => {
  it("defaults a missing diet phase to maintain", () => {
    const settings = {
      ...defaultSettings("UTC", 0),
      userId: 1,
      serverSeq: 1,
    };
    Reflect.deleteProperty(settings, "dietPhase");

    expect(settingsSchema.parse(settings).dietPhase).toBe("maintain");
  });
});
