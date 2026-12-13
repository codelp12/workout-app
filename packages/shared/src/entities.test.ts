import { describe, expect, it } from "vitest";
import { DEFAULT_EQUIPMENT } from "./defaults.js";
import { equipmentSchema } from "./entities.js";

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
