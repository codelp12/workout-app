import {
  defaultTemplates,
  loadFreeExerciseDb,
} from "@workout-app/exercise-data";
import {
  DEFAULT_AVAILABILITY,
  DEFAULT_EQUIPMENT,
  addDays,
  daysBetween,
  isTemplateModality,
  libraryExerciseId,
  type ClimbDiscipline,
  type Onboarding,
  type Template,
  type WeekType,
} from "@workout-app/shared";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CLIMB_ENGINE_VERSION,
  DEFAULT_WEEK,
  ENGINE_CONFIG,
  gradeAt,
  gradeIndex,
  groupLogs,
  planWeek,
  raceTime,
  type ClimbPrescription,
  type PainFlag,
  type PlanExercise,
  type RaceGoal,
  type WeekPlan,
  type WeekPlanInput,
} from "@workout-app/engine";

const START = "2026-01-05";
const config = ENGINE_CONFIG.climb;
const exercises: PlanExercise[] = loadFreeExerciseDb()
  .filter((exercise) => isTemplateModality(exercise.modality))
  .map((exercise) => ({
    ...exercise,
    id: libraryExerciseId("free-exercise-db", exercise.sourceId!),
  }));
const templates: Template[] = defaultTemplates().map((template) => ({
  ...template,
  userId: 1,
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
  serverSeq: 1,
}));

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Climber = {
  seed: number;
  discipline: ClimbDiscipline;
  level: number;
  growth: number;
  missed: readonly number[];
  noise: number;
  pain?: Record<number, PainFlag[]>;
  race?: RaceGoal;
};

type LoggedAscent = {
  grade: string;
  style: "flash" | "send" | "attempt";
  attempts: number;
};

type SimClimbItem = {
  week: number;
  weekType: WeekType;
  date: string;
  workoutType: string;
  intent: string;
  targets: ClimbPrescription;
  reasons: string[];
  logged: LoggedAscent[] | null;
};

type SimWeek = { week: number; type: WeekType; plan: WeekPlan };
type Sim = { weeks: SimWeek[]; climbs: SimClimbItem[]; input: WeekPlanInput };

const idx = (discipline: ClimbDiscipline, grade: string) =>
  gradeIndex(discipline, grade)!;

const weekStart = (week: number) => addDays(START, 7 * week);
const climbSpecs = DEFAULT_WEEK.filter((spec) => spec.modality === "climb");
const dateFor = (week: number, key: "limit" | "volume") =>
  addDays(
    weekStart(week),
    climbSpecs.find((spec) => spec.key === key)!.weekday - 1,
  );

const sendProbability = (
  level: number,
  grade: number,
  noise: number,
  random: () => number,
) => 1 / (1 + Math.exp(-(level - grade) * 1.5 + noise * (random() - 0.5)));

function evenlySpacedGrades(
  discipline: ClimbDiscipline,
  grades: { min: string; max: string },
  count: number,
) {
  const min = idx(discipline, grades.min);
  const max = idx(discipline, grades.max);
  if (count <= 1) return [gradeAt(discipline, max)];
  return Array.from({ length: count }, (_, i) =>
    gradeAt(discipline, min + ((max - min) * i) / (count - 1)),
  );
}

function loggedAscents(
  targets: ClimbPrescription,
  workoutType: string,
  level: number,
  climber: Climber,
  random: () => number,
): LoggedAscent[] {
  const ascents: LoggedAscent[] = [];
  if (workoutType === "limit") {
    if (targets.warmup) {
      for (const grade of evenlySpacedGrades(
        targets.discipline,
        targets.warmup.grades,
        targets.warmup.problems.max,
      )) {
        ascents.push({ grade, style: "send", attempts: 1 });
      }
    }
    if (!targets.grades) return ascents;
    const hardFrom =
      targets.hardFrom === null
        ? null
        : idx(targets.discipline, targets.hardFrom);
    let hardAttempts = 0;
    for (const grade of evenlySpacedGrades(
      targets.discipline,
      targets.grades,
      targets.problems.max,
    )) {
      const gradeIndex = idx(targets.discipline, grade);
      const hard = hardFrom !== null && gradeIndex >= hardFrom;
      if (
        hard &&
        targets.maxHardAttempts !== null &&
        hardAttempts >= targets.maxHardAttempts
      ) {
        break;
      }
      const maxAttempts =
        hard && targets.maxHardAttempts !== null
          ? Math.min(5, targets.maxHardAttempts - hardAttempts)
          : 5;
      let attempts = 0;
      let sent = false;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts++;
        if (hard) hardAttempts++;
        if (
          random() < sendProbability(level, gradeIndex, climber.noise, random)
        ) {
          sent = true;
          break;
        }
      }
      if (attempts > 0) {
        ascents.push({
          grade,
          style: sent ? (attempts === 1 ? "flash" : "send") : "attempt",
          attempts,
        });
      }
      if (
        hard &&
        targets.maxHardAttempts !== null &&
        hardAttempts >= targets.maxHardAttempts
      ) {
        break;
      }
    }
    return ascents;
  }

  const layout = targets.layout ?? [
    {
      grade: gradeAt(targets.discipline, Math.round(level) - 2),
      problems: targets.problems.max,
    },
  ];
  for (const item of layout) {
    const count = item.problems * (targets.rounds ?? 1);
    const grade = idx(targets.discipline, item.grade);
    for (let i = 0; i < count; i++) {
      const attempts = 1 + Math.floor(random() * 2);
      const sent =
        random() < sendProbability(level, grade, climber.noise, random);
      ascents.push({
        grade: item.grade,
        style: sent ? "send" : "attempt",
        attempts,
      });
    }
  }
  return ascents;
}

const onboardingFor = (climber: Climber): Onboarding => ({
  completedAt: 0,
  lifts: [],
  run: climber.race
    ? {
        distanceValue: 3.11,
        distanceUnit: "mi",
        durationSec: Math.round(raceTime(45, 5000)),
        rpe: 9,
        weeklyDistance: 20,
        date: addDays(START, -14),
      }
    : null,
  climb: {
    discipline: climber.discipline,
    limitGrade: gradeAt(climber.discipline, Math.round(climber.level)),
    volumeGrade: gradeAt(climber.discipline, Math.round(climber.level) - 1),
  },
});

function simulate(climber: Climber, weeks: number): Sim {
  const random = rng(climber.seed);
  const blocks: WeekPlanInput["blocks"][number][] = [];
  const sessions: Parameters<typeof groupLogs>[0]["sessions"][number][] = [];
  const ascents: (Parameters<typeof groupLogs>[0]["ascents"][number] & {
    tags: string[];
  })[] = [];
  const planned = new Map<string, WeekPlan["items"][number]>();
  const climbs: SimClimbItem[] = [];
  const result: Sim = { weeks: [], climbs, input: undefined! };
  const onboarding = onboardingFor(climber);
  let startedAt = 0;
  let level = climber.level;
  const inputFor = (startDate: string, now: number): WeekPlanInput => ({
    weekStart: startDate,
    now,
    blocks: [...blocks],
    pain: climber.pain?.[now] ?? [],
    onboardingDate: addDays(START, -1),
    settings: {
      weightUnit: "lb",
      distanceUnit: "mi",
      equipment: DEFAULT_EQUIPMENT,
      availability: DEFAULT_AVAILABILITY,
      onboarding,
      goals: { race: climber.race ?? null, targetLifts: [] },
    },
    templates,
    exercises,
    logs: groupLogs({
      sessions,
      sets: [],
      runs: [],
      ascents,
      items: [...planned.values()],
    }),
  });

  for (let week = 0; week < weeks; week++) {
    const plan = planWeek(inputFor(weekStart(week), week));
    if (plan.block) {
      const row = { ...plan.block, userId: 1, serverSeq: 1 };
      const at = blocks.findIndex((block) => block.id === row.id);
      if (at < 0) blocks.push(row);
      else blocks[at] = row;
    }
    for (const item of plan.items) planned.set(item.id, item);
    const trained = !climber.missed.includes(week);
    const climbSessions = plan.sessions
      .filter((session) => session.modality === "climb")
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const session of climbSessions) {
      const item = plan.items.find(
        (candidate) => candidate.plannedSessionId === session.id,
      )!;
      const targets = item.targets as unknown as ClimbPrescription;
      const shouldLog =
        trained &&
        !(session.workoutType === "limit" && targets.grades === null);
      const logged = shouldLog
        ? loggedAscents(targets, session.workoutType, level, climber, random)
        : null;
      if (logged !== null) {
        const rpe =
          session.workoutType === "limit"
            ? 8 + Math.floor(random() * 2)
            : 6 + Math.floor(random() * 3);
        sessions.push({
          id: session.id,
          modality: "climb",
          localDate: session.date,
          startedAt: startedAt++,
          plannedSessionId: session.id,
          rpe,
          deletedAt: null,
        });
        for (const ascent of logged) {
          ascents.push({
            sessionLogId: session.id,
            projectId: null,
            grade: ascent.grade,
            style: ascent.style,
            attempts: ascent.attempts,
            tags: [],
            deletedAt: null,
          });
        }
      }
      climbs.push({
        week,
        weekType: plan.week.type,
        date: session.date,
        workoutType: session.workoutType,
        intent: session.intent,
        targets,
        reasons: item.reasons,
        logged,
      });
    }
    level += trained ? climber.growth : -0.15;
    result.weeks.push({ week, type: plan.week.type, plan });
  }
  result.input = inputFor(weekStart(weeks), weeks);
  return result;
}

const steady: Climber = {
  seed: 1,
  discipline: "boulder",
  level: idx("boulder", "V4"),
  growth: 0.08,
  missed: [],
  noise: 0.5,
};

const noisy = Array.from({ length: 6 }, (_, index) => {
  const seed = index + 2;
  const discipline: ClimbDiscipline = seed % 2 === 0 ? "boulder" : "route";
  return {
    name: `noisy-${seed}`,
    climber: {
      seed,
      discipline,
      level: steady.level,
      growth: 0.05,
      missed: seed % 2 === 0 ? [5] : [9, 10],
      noise: 2,
    } satisfies Climber,
  };
});

const missedClimber: Climber = { ...steady, seed: 8, missed: [8, 9] };
const pained: Climber = {
  ...steady,
  seed: 9,
  pain: {
    6: [{ region: "fingers", severity: 2 }],
    10: [{ region: "fingers", severity: 5 }],
  },
};
const racer: Climber = {
  ...steady,
  seed: 10,
  race: {
    name: "Spring Half",
    date: addDays(START, 7 * 13 + 6),
    distanceValue: 21.0975,
    distanceUnit: "km",
    startDate: START,
  },
};

const climbers: { name: string; climber: Climber }[] = [
  { name: "steady", climber: steady },
  ...noisy,
  { name: "missedClimber", climber: missedClimber },
  { name: "pained", climber: pained },
  { name: "racer", climber: racer },
];
const simulations = climbers.map(({ name, climber }) => ({
  name,
  climber,
  sim: simulate(climber, climber.race ? 16 : 24),
}));

const limitSession = (sim: Sim, week: number) =>
  sim.climbs.find(
    (session) =>
      session.week === week && session.date === dateFor(week, "limit"),
  )!;
const volumeSession = (sim: Sim, week: number) =>
  sim.climbs.find(
    (session) =>
      session.week === week && session.date === dateFor(week, "volume"),
  )!;
const isLimitSession = (session: SimClimbItem) =>
  session.date === dateFor(session.week, "limit");
const isVolumeSession = (session: SimClimbItem) =>
  session.date === dateFor(session.week, "volume");
const isRestricted = (session: SimClimbItem) =>
  session.weekType === "deload" ||
  session.weekType === "taper" ||
  session.targets.pain !== null;
const volumeTotal = (session: SimClimbItem) =>
  (session.targets.layout ?? []).reduce(
    (sum, item) => sum + item.problems * (session.targets.rounds ?? 1),
    0,
  );
const limitGradeIndex = (session: SimClimbItem) =>
  session.targets.warmup
    ? idx(session.targets.discipline, session.targets.warmup.grades.max) +
      config.limit.warmupBelowLimit
    : null;

const qualifies = (session: SimClimbItem) => {
  const centre =
    idx(session.targets.discipline, session.targets.grades!.min) + 1;
  return (
    session.logged?.some((ascent) => {
      const grade = idx(session.targets.discipline, ascent.grade);
      return (
        ascent.style !== "attempt" &&
        (grade > centre ||
          (grade === centre && ascent.attempts <= config.limit.sendWithin))
      );
    }) ?? false
  );
};

const unrestrictedLimits = (sim: Sim) =>
  sim.climbs
    .filter((session) => isLimitSession(session) && !isRestricted(session))
    .sort((a, b) => a.week - b.week);

describe("climbing simulation (SPEC §5.6)", () => {
  it("plans two climb sessions on the default days and does not make up missed weeks", () => {
    const expectedDays = climbSpecs
      .map((spec) => spec.weekday)
      .sort((a, b) => a - b);
    for (const { name, sim } of simulations) {
      for (const { week } of sim.weeks) {
        const sessions = sim.climbs.filter((session) => session.week === week);
        expect(sessions, `${name} week ${week}`).toHaveLength(2);
        expect(
          sessions.map((session) => session.date),
          `${name} week ${week} dates`,
        ).toEqual(expectedDays.map((day) => addDays(weekStart(week), day - 1)));
      }
    }

    const missed = simulations.find(
      ({ climber }) => climber === missedClimber,
    )!.sim;
    expect(
      missed.climbs.filter((session) => session.week === 10),
      "missedClimber week 10",
    ).toHaveLength(2);
    const resumedVolume = volumeSession(missed, 10);
    const firstMissedWeek = Math.min(...missedClimber.missed);
    const previousSameFormat = missed.climbs
      .filter(
        (session) =>
          isVolumeSession(session) &&
          session.week < firstMissedWeek &&
          session.targets.format === resumedVolume.targets.format,
      )
      .at(-1)!;
    expect(
      volumeTotal(resumedVolume),
      `missedClimber week 10 volume ${resumedVolume.targets.format}`,
    ).toBeLessThanOrEqual(volumeTotal(previousSameFormat));
    const resumedLimit = limitSession(missed, 10);
    expect(resumedLimit.targets.problems.max).toBeLessThanOrEqual(
      config.problems.limit.max,
    );
    expect(
      resumedLimit.targets.maxHardAttempts === null ||
        resumedLimit.targets.maxHardAttempts <= config.maxHardAttempts,
      "missedClimber week 10 limit cap",
    ).toBe(true);
  });

  it("keeps every unrestricted limit plan and logged hard-attempt count within its cap", () => {
    for (const { name, sim } of simulations) {
      for (const session of sim.climbs.filter(isLimitSession)) {
        const targets = session.targets;
        if (!isRestricted(session)) {
          expect(
            [config.maxHardAttempts, config.hardAttemptsFrom],
            `${name} week ${session.week} cap`,
          ).toContain(targets.maxHardAttempts);
          expect(
            targets.maxHardAttempts,
            `${name} week ${session.week} cap ≤ 12`,
          ).toBeLessThanOrEqual(12);
        }
        if (
          targets.workoutType !== "limit" ||
          !session.logged ||
          targets.maxHardAttempts === null ||
          targets.hardFrom === null
        ) {
          continue;
        }
        const hardFrom = idx(targets.discipline, targets.hardFrom);
        const hardAttempts = session.logged
          .filter((ascent) => idx(targets.discipline, ascent.grade) >= hardFrom)
          .reduce((sum, ascent) => sum + ascent.attempts, 0);
        expect(
          hardAttempts,
          `${name} week ${session.week} logged hard attempts`,
        ).toBeLessThanOrEqual(targets.maxHardAttempts);
      }
    }
  });

  it("keeps deload and taper sessions within their climbing caps", () => {
    for (const { name, sim } of simulations) {
      for (const { week, type } of sim.weeks) {
        if (type !== "deload" && type !== "taper") continue;
        const limit = limitSession(sim, week);
        const limitGrade = limitGradeIndex(limit);
        expect(
          limit.targets.maxHardAttempts,
          `${name} week ${week} limit`,
        ).toBe(null);
        expect(
          limit.targets.problems.max,
          `${name} week ${week} problems`,
        ).toBeLessThanOrEqual(
          Math.round(config.problems.limit.max * config.deload.problemShare),
        );
        if (limit.targets.warmup) {
          expect(limit.targets.grades).not.toBeNull();
          expect(
            idx(limit.targets.discipline, limit.targets.grades!.max),
            `${name} week ${week} limit grade`,
          ).toBeLessThanOrEqual(limitGrade! - config.deload.belowLimit);
        }

        const volume = volumeSession(sim, week);
        expect(
          volume.targets.layout,
          `${name} week ${week} layout`,
        ).not.toBeNull();
        for (const item of volume.targets.layout ?? []) {
          expect(
            idx(volume.targets.discipline, item.grade),
            `${name} week ${week} volume grade ${item.grade}`,
          ).toBeLessThanOrEqual(limitGrade! - config.deload.belowLimit);
        }
        if (volume.targets.format === "pyramid") {
          expect(
            volumeTotal(volume),
            `${name} week ${week} pyramid problems`,
          ).toBeLessThanOrEqual(
            Math.round(config.problems.volume.max * config.deload.problemShare),
          );
        } else {
          expect(
            volume.targets.rounds,
            `${name} week ${week} 4x4 rounds`,
          ).toBeLessThanOrEqual(
            Math.round(
              config.volume.fourByFour.rounds * config.deload.problemShare,
            ),
          );
        }
      }
    }
    expect(
      simulations
        .find(({ climber }) => climber === racer)!
        .sim.weeks.some((week) => week.type === "taper"),
    ).toBe(true);
    expect(
      simulations
        .find(({ climber }) => climber === steady)!
        .sim.weeks.some((week) => week.type === "deload"),
    ).toBe(true);
  });

  it("raises the limit band only after qualifying unrestricted sessions", () => {
    for (const { name, sim } of simulations) {
      const limits = unrestrictedLimits(sim);
      for (const session of limits) {
        expect(
          session.targets.grades,
          `${name} week ${session.week} grades`,
        ).not.toBeNull();
        const centre =
          idx(session.targets.discipline, session.targets.grades!.min) + 1;
        const limit = limitGradeIndex(session);
        expect(
          limit,
          `${name} week ${session.week} limit grade`,
        ).not.toBeNull();
        if (
          session.reasons.some((reason) => reason.startsWith("Band up a grade"))
        ) {
          expect(
            centre,
            `${name} week ${session.week} raised centre`,
          ).toBeGreaterThan(limit!);
        }
      }

      for (let i = 1; i < limits.length; i++) {
        const previous = limits[i - 1]!;
        const current = limits[i]!;
        const previousLimit = limitGradeIndex(previous);
        const currentLimit = limitGradeIndex(current);
        const previousCentre =
          idx(previous.targets.discipline, previous.targets.grades!.min) + 1;
        const currentCentre =
          idx(current.targets.discipline, current.targets.grades!.min) + 1;
        if (currentCentre > previousCentre && currentLimit === previousLimit) {
          const priorLogged = limits
            .filter(
              (session) =>
                session.week < current.week && session.logged !== null,
            )
            .slice(-config.limit.sessionsToRaise);
          expect(
            priorLogged,
            `${name} week ${current.week} prior logged limit sessions`,
          ).toHaveLength(config.limit.sessionsToRaise);
          expect(
            priorLogged.every(qualifies),
            `${name} week ${current.week} prior qualification streak`,
          ).toBe(true);
        }
      }
    }
  });

  it("keeps the band offset in range without same-limit-grade oscillation", () => {
    for (const { name, sim } of simulations) {
      const offsets = unrestrictedLimits(sim).map((session) => {
        expect(
          session.targets.grades,
          `${name} week ${session.week} limit grades`,
        ).not.toBeNull();
        const centre =
          idx(session.targets.discipline, session.targets.grades!.min) + 1;
        const limit = limitGradeIndex(session);
        expect(
          limit,
          `${name} week ${session.week} limit grade`,
        ).not.toBeNull();
        const offset = centre - limit!;
        expect(
          offset === 0 || offset === 1,
          `${name} seed ${simulations.find((entry) => entry.name === name)!.climber.seed} week ${session.week} centre ${centre}, limit ${limit}`,
        ).toBe(true);
        return { week: session.week, limit: limit!, offset };
      });
      for (let i = 0; i < offsets.length - 2; i++) {
        const [a, b, c] = offsets.slice(i, i + 3);
        if (a!.limit !== b!.limit || b!.limit !== c!.limit) continue;
        expect(
          (a!.offset === 1 && b!.offset === 0 && c!.offset === 1) ||
            (a!.offset === 0 && b!.offset === 1 && c!.offset === 0),
          `${name} weeks ${a!.week}–${c!.week} offsets ${a!.offset}, ${b!.offset}, ${c!.offset} at limit ${a!.limit}`,
        ).toBe(false);
      }
    }
  });

  it("drops the limit grade only after old-grade sends expire from the window", () => {
    for (const { name, climber, sim } of simulations) {
      const limits = unrestrictedLimits(sim);
      for (let i = 1; i < limits.length; i++) {
        const previous = limits[i - 1]!;
        const current = limits[i]!;
        const oldLimit = limitGradeIndex(previous);
        const currentLimit = limitGradeIndex(current);
        expect(
          oldLimit,
          `${name} week ${previous.week} limit grade`,
        ).not.toBeNull();
        expect(
          currentLimit,
          `${name} week ${current.week} limit grade`,
        ).not.toBeNull();
        if (currentLimit! >= oldLimit!) continue;
        const liveOldSends = sim.climbs.flatMap((source) =>
          source.date < current.date &&
          daysBetween(source.date, current.date) < config.level.limitDays
            ? (source.logged ?? [])
                .filter(
                  (ascent) =>
                    ascent.style !== "attempt" &&
                    idx(climber.discipline, ascent.grade) >= oldLimit!,
                )
                .map((ascent) => ({ date: source.date, grade: ascent.grade }))
            : [],
        );
        expect(
          liveOldSends,
          `${name} seed ${climber.seed} week ${current.week} limit drop ${oldLimit}→${currentLimit}`,
        ).toEqual([]);
      }
    }
  });

  it("keeps steady's limit centre rising and reaches the pyramid maximum", () => {
    const steadySim = simulations.find(
      ({ climber }) => climber === steady,
    )!.sim;
    const steadyLimits = unrestrictedLimits(steadySim);
    const steadyCentres = steadyLimits.map(
      (session) =>
        idx(session.targets.discipline, session.targets.grades!.min) + 1,
    );
    for (let i = 1; i < steadyCentres.length; i++) {
      expect(
        steadyCentres[i],
        `steady week ${steadyLimits[i]!.week} centre`,
      ).toBeGreaterThanOrEqual(steadyCentres[i - 1]!);
    }
    expect(steadyCentres.at(-1)).toBeGreaterThan(steadyCentres[0]!);
    const pyramids = steadySim.climbs.filter(
      (session) =>
        isVolumeSession(session) &&
        session.targets.format === "pyramid" &&
        session.week <= 23,
    );
    expect(
      pyramids.some(
        (session) => volumeTotal(session) === config.problems.volume.max,
      ),
      "steady pyramid reaches the configured maximum by week 23",
    ).toBe(true);
  });

  it("holds progression for pain and swaps severe pain to easy recovery volume", () => {
    const painedSim = simulations.find(
      ({ climber }) => climber === pained,
    )!.sim;
    const heldLimit = limitSession(painedSim, 6);
    expect(heldLimit.targets.pain).toEqual(pained.pain![6]![0]);
    expect(heldLimit.targets.grades).not.toBeNull();
    const heldLimitGrade = limitGradeIndex(heldLimit)!;
    expect(
      idx(heldLimit.targets.discipline, heldLimit.targets.grades!.max),
      "pained week 6 limit ceiling",
    ).toBeLessThanOrEqual(heldLimitGrade - config.pain.belowLimit);
    expect(
      heldLimit.reasons.some((reason) => reason.startsWith("Band up a grade")),
    ).toBe(false);

    const nextLimit = unrestrictedLimits(painedSim).find(
      (session) => session.week > 6,
    )!;
    const priorLogged = unrestrictedLimits(painedSim).filter(
      (session) => session.week < nextLimit.week && session.logged !== null,
    );
    expect(
      priorLogged.some((session) => session.week === 6),
      "pain-held week 6 is excluded from limit qualifications",
    ).toBe(false);
    const qualifyingTail = priorLogged.slice(-config.limit.sessionsToRaise);
    if (
      qualifyingTail.length < config.limit.sessionsToRaise ||
      !qualifyingTail.every(qualifies)
    ) {
      expect(
        idx(nextLimit.targets.discipline, nextLimit.targets.grades!.min) + 1,
        `pained week ${nextLimit.week} centre`,
      ).toBeLessThanOrEqual(limitGradeIndex(nextLimit)!);
    }

    const swapped = limitSession(painedSim, 10);
    const easyVolume = volumeSession(painedSim, 10);
    expect(swapped.workoutType).toBe("volume");
    expect(easyVolume.workoutType).toBe("volume");
    expect(swapped.intent).toBe("recovery");
    expect(swapped.reasons.some((reason) => reason.includes("or rest"))).toBe(
      true,
    );
  });

  it("is deterministic and does not mutate plan inputs", () => {
    expect(simulate(steady, 6)).toEqual(simulate(steady, 6));
    const input = simulate(steady, 6).input;
    const before = structuredClone(input);
    const first = planWeek(input);
    expect(input).toEqual(before);
    expect(planWeek(input)).toEqual(first);
  });
});

const GOLDEN_DIR = new URL("./__climb_golden__/", import.meta.url);

function golden(): string {
  const sim = simulate({ ...steady, missed: [8] }, 12);
  const lines: string[] = [];
  for (const { week, type } of sim.weeks) {
    lines.push(`# week ${week} ${weekStart(week)} ${type}`);
    for (const session of sim.climbs.filter((item) => item.week === week)) {
      const targets = session.targets;
      const parts = [
        targets.grades ? `${targets.grades.min}–${targets.grades.max}` : "-",
        `${targets.problems.min}–${targets.problems.max}`,
        targets.warmup
          ? `W ${targets.warmup.grades.min}–${targets.warmup.grades.max} ×${targets.warmup.problems.max}`
          : "-",
        targets.format ?? "-",
        targets.layout?.length
          ? targets.layout
              .map((item) => `${item.grade}×${item.problems}`)
              .join(" ")
          : "-",
        targets.rounds === null ? "-" : `×${targets.rounds}`,
        targets.maxHardAttempts === null || targets.hardFrom === null
          ? "-"
          : `≤${targets.maxHardAttempts} from ${targets.hardFrom}`,
        targets.backoff
          ? `B ${targets.backoff.grades.min}–${targets.backoff.grades.max} ×${targets.backoff.problems.max}`
          : "-",
        targets.pain ? `pain ${targets.pain.severity}/10` : "-",
      ];
      lines.push(
        `## ${session.date} ${session.workoutType}: ${parts.join(" · ")}`,
      );
      lines.push(`- ${session.reasons.join(" ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

describe("climb golden plans (SPEC §5.6)", () => {
  it("matches the snapshot for this climb engine version", async () => {
    await expect(golden()).toMatchFileSnapshot(
      new URL(`${CLIMB_ENGINE_VERSION}.txt`, GOLDEN_DIR).pathname,
    );
  });

  it("keeps only the current climb engine version's snapshot", () => {
    expect(readdirSync(GOLDEN_DIR)).toEqual([`${CLIMB_ENGINE_VERSION}.txt`]);
  });
});
