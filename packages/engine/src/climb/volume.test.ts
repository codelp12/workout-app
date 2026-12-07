import type { Onboarding } from "@workout-app/shared";
import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG } from "../config.js";
import {
  initClimbState,
  updateClimbState,
  type ClimbSessionLog,
} from "./state.js";
import { volumeFormat, volumeLayout, volumeStep } from "./volume.js";

const config = ENGINE_CONFIG.climb;
const onboarding: Onboarding = {
  completedAt: 0,
  lifts: [],
  run: null,
  climb: { discipline: "boulder", limitGrade: "V6", volumeGrade: "V4" },
};

const log = (
  localDate: string,
  grades: string[],
  rpe: number | null = 7,
  workoutType: ClimbSessionLog["workoutType"] = "volume",
): ClimbSessionLog => ({
  session: { localDate, rpe },
  workoutType,
  ascents: grades.map((grade) => ({
    grade,
    style: "send",
    attempts: 1,
  })),
});

const full = (date: string, problems: number, rpe: number | null = 7) => {
  return log(
    date,
    Array.from({ length: problems }, () => "V4"),
    rpe,
  );
};

const v5Pyramid = (date: string, problems: number, rpe = 7) => {
  const harder = Math.round(problems / 3);
  return log(
    date,
    [
      ...Array.from({ length: problems - harder }, () => "V3"),
      ...Array.from({ length: harder - 3 }, () => "V4"),
      ...Array.from({ length: 3 }, () => "V5"),
    ],
    rpe,
  );
};

const v5FourByFour = (date: string, harder: number, rpe = 7) =>
  log(
    date,
    [
      ...Array.from({ length: 16 - harder }, () => "V3"),
      ...Array.from({ length: harder - 3 }, () => "V4"),
      ...Array.from({ length: 3 }, () => "V5"),
    ],
    rpe,
  );

const stateFor = (logs: ClimbSessionLog[] = [], volumeGrade = "V4") =>
  logs.reduce(
    updateClimbState,
    initClimbState(
      {
        ...onboarding,
        climb: { ...onboarding.climb!, volumeGrade },
      },
      "2023-12-18",
    ),
  );

describe("volume format", () => {
  it("alternates each week from the 2024-01-01 anchor", () => {
    expect(volumeFormat("2024-01-01")).toBe("pyramid");
    expect(volumeFormat("2024-01-08")).toBe("4x4");
    expect(volumeFormat("2024-01-15")).toBe("pyramid");
  });

  it("uses the same format Monday and Sunday of a week", () => {
    expect(volumeFormat("2024-01-01")).toBe(volumeFormat("2024-01-07"));
    expect(volumeFormat("2024-01-08")).toBe(volumeFormat("2024-01-14"));
  });
});

describe("volume progression", () => {
  it("adds two problems after a full pyramid", () => {
    const state = stateFor([full("2024-01-01", 12)]);
    expect(volumeStep(state, "boulder", "2024-01-02", config)).toEqual({
      volume: 4,
      problems: 14,
      shifts: 0,
      streak: 0,
      steppedOn: "2024-01-01",
    });
  });

  it("caps pyramid progression at 16", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
    ]);
    expect(volumeStep(state, "boulder", "2024-01-16", config)?.problems).toBe(
      16,
    );
  });

  it("does not add problems after a non-full pyramid", () => {
    const state = stateFor([full("2024-01-01", 11)]);
    expect(volumeStep(state, "boulder", "2024-01-02", config)?.problems).toBe(
      12,
    );
  });

  it("does not add sends on a full 4×4 week", () => {
    const state = stateFor([full("2024-01-08", 16)]);
    expect(volumeStep(state, "boulder", "2024-01-09", config)?.problems).toBe(
      12,
    );
  });

  it("does not count sends below volume−2", () => {
    const state = stateFor([
      log(
        "2024-01-01",
        Array.from({ length: 16 }, () => "V1"),
      ),
    ]);
    expect(volumeStep(state, "boulder", "2024-01-02", config)?.problems).toBe(
      12,
    );
  });

  it("judges a session against the volume grade from its planned week", () => {
    const state = stateFor(
      [
        log("2024-01-02", ["V6", "V6", "V6"], 7, "limit"),
        log("2024-01-06", [
          ...Array.from({ length: 8 }, () => "V3"),
          ...Array.from({ length: 4 }, () => "V4"),
        ]),
      ],
      "V5",
    );
    expect(volumeStep(state, "boulder", "2024-01-07", config)).toMatchObject({
      volume: 6,
      problems: 14,
    });
  });

  it("requires the prescribed pyramid grade mix and accepts harder substitutions", () => {
    const easierOnly = stateFor(
      [
        log(
          "2024-01-01",
          Array.from({ length: 12 }, () => "V3"),
        ),
      ],
      "V5",
    );
    expect(
      volumeStep(easierOnly, "boulder", "2024-01-02", config)?.problems,
    ).toBe(12);

    const harderSubstitutions = stateFor(
      [
        log("2024-01-01", [
          ...Array.from({ length: 8 }, () => "V3"),
          ...Array.from({ length: 4 }, () => "V5"),
        ]),
      ],
      "V5",
    );
    expect(
      volumeStep(harderSubstitutions, "boulder", "2024-01-02", config)
        ?.problems,
    ).toBe(14);
  });

  it("requires the prescribed 4×4 grade mix across all four rounds", () => {
    const pyramids = [v5Pyramid("2024-01-01", 12), v5Pyramid("2024-01-15", 14)];
    const easierOnly = stateFor(
      [...pyramids, v5FourByFour("2024-01-22", 3)],
      "V5",
    );
    expect(
      volumeStep(easierOnly, "boulder", "2024-01-23", config),
    ).toMatchObject({ problems: 16, streak: 0 });

    const harderSubstitutions = stateFor(
      [...pyramids, v5FourByFour("2024-01-22", 4)],
      "V5",
    );
    expect(
      volumeStep(harderSubstitutions, "boulder", "2024-01-23", config),
    ).toMatchObject({ problems: 16, streak: 1 });
  });

  it("checks a shifted 4×4 against its higher grade mix", () => {
    const history = [
      v5Pyramid("2024-01-01", 12),
      v5Pyramid("2024-01-15", 14),
      v5FourByFour("2024-01-22", 4),
      v5Pyramid("2024-01-29", 16),
    ];
    const underMix = stateFor(
      [...history, v5FourByFour("2024-02-05", 11)],
      "V5",
    );
    expect(volumeStep(underMix, "boulder", "2024-02-06", config)).toMatchObject(
      { shifts: 1, streak: 0 },
    );

    const matchingMix = stateFor(
      [...history, v5FourByFour("2024-02-05", 12)],
      "V5",
    );
    expect(
      volumeStep(matchingMix, "boulder", "2024-02-06", config),
    ).toMatchObject({ shifts: 1, streak: 1 });
  });

  it("shifts thirds after two full sessions at RPE 7 or below", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
      full("2024-01-22", 16, 7),
      full("2024-01-29", 16, 6),
    ]);
    expect(volumeStep(state, "boulder", "2024-01-30", config)).toMatchObject({
      problems: 16,
      shifts: 1,
      streak: 0,
      steppedOn: "2024-01-29",
    });
  });

  it("resets the easy-session streak when RPE is over 7", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
      full("2024-01-22", 16, 7),
      full("2024-01-29", 16, 8),
      full("2024-02-05", 16, 7),
    ]);
    expect(volumeStep(state, "boulder", "2024-02-06", config)).toMatchObject({
      shifts: 0,
      streak: 1,
    });
  });

  it("does not count a full session with missing RPE toward a shift", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
      full("2024-01-22", 16, 7),
      full("2024-01-29", 16, null),
    ]);
    expect(volumeStep(state, "boulder", "2024-01-30", config)).toMatchObject({
      shifts: 0,
      streak: 0,
    });
  });

  it("caps grade shifts at two", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
      full("2024-01-22", 16),
      full("2024-01-29", 16),
      full("2024-02-05", 16),
      full("2024-02-12", 16),
      full("2024-02-19", 16),
      full("2024-02-26", 16),
    ]);
    expect(volumeStep(state, "boulder", "2024-02-27", config)).toMatchObject({
      shifts: 2,
      streak: 0,
      steppedOn: "2024-02-12",
    });
  });

  it("resets shifts when the volume grade changes and keeps problem count", () => {
    const state = stateFor([
      full("2024-01-01", 12),
      full("2024-01-08", 16),
      full("2024-01-15", 14),
      full("2024-01-22", 16),
      full("2024-01-29", 16),
      log(
        "2024-02-05",
        Array.from({ length: 3 }, () => "V5"),
      ),
    ]);
    expect(volumeStep(state, "boulder", "2024-02-06", config)).toMatchObject({
      volume: 5,
      problems: 16,
      shifts: 0,
      streak: 0,
    });
  });

  it("ignores entries not logged as volume sessions", () => {
    const state = stateFor([
      log(
        "2024-01-01",
        Array.from({ length: 12 }, () => "V2"),
        7,
        "limit",
      ),
    ]);
    expect(volumeStep(state, "boulder", "2024-01-02", config)?.problems).toBe(
      12,
    );
  });

  it("returns null without a volume grade", () => {
    const state = initClimbState(null);
    expect(volumeStep(state, "boulder", "2024-01-02", config)).toBeNull();
  });
});

describe("volume layout", () => {
  it.each([
    [
      12,
      0,
      [
        { grade: "V2", problems: 8 },
        { grade: "V3", problems: 4 },
      ],
    ],
    [
      12,
      1,
      [
        { grade: "V2", problems: 4 },
        { grade: "V3", problems: 8 },
      ],
    ],
    [12, 2, [{ grade: "V3", problems: 12 }]],
    [
      16,
      0,
      [
        { grade: "V2", problems: 11 },
        { grade: "V3", problems: 5 },
      ],
    ],
    [
      16,
      1,
      [
        { grade: "V2", problems: 5 },
        { grade: "V3", problems: 11 },
      ],
    ],
    [16, 2, [{ grade: "V3", problems: 16 }]],
    [
      4,
      0,
      [
        { grade: "V2", problems: 3 },
        { grade: "V3", problems: 1 },
      ],
    ],
    [
      4,
      1,
      [
        { grade: "V2", problems: 1 },
        { grade: "V3", problems: 3 },
      ],
    ],
    [4, 2, [{ grade: "V3", problems: 4 }]],
  ])(
    "splits %i problems with %i shifted thirds",
    (problems, shifts, layout) => {
      expect(volumeLayout(4, shifts, problems, "boulder")).toEqual(layout);
    },
  );

  it("floors grades at V0 and merges coincident groups", () => {
    expect(volumeLayout(1, 0, 12, "boulder")).toEqual([
      { grade: "V0", problems: 12 },
    ]);
    expect(volumeLayout(1, 0, 12, "route")).toEqual([
      { grade: "5.6", problems: 12 },
    ]);
  });
});
