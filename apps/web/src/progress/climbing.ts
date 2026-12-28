import { ENGINE_CONFIG, gradeIndex } from "@workout-app/engine";
import {
  daysBetween,
  type Ascent,
  type AscentStyle,
  type ClimbDiscipline,
} from "@workout-app/shared";
import { disciplineOf, isSend } from "../players/climb-log";
import type { LocalDb } from "../sync/local-db";

/** How far back the default pyramid looks, in days (§5.3 pyramid horizon). */
export const PYRAMID_DAYS = ENGINE_CONFIG.climb.level.pyramidDays;

/** The first send of a grade, for the Hardest list. */
export type HardestSend = {
  grade: string;
  style: AscentStyle;
  date: string;
  logId: string;
};

export type ClimbScaleProgress = {
  discipline: ClimbDiscipline;
  /** Live sends and attempts of this scale, with their session's date. */
  ascents: (Ascent & { date: string })[];
  /** First send per grade, hardest first, at most 5. */
  hardest: HardestSend[];
};

export type ClimbingProgress = {
  /** Days the default pyramid looks back. */
  days: number;
  /** One entry per scale with sends ever; scales never mix. */
  scales: ClimbScaleProgress[];
};

const live = <T extends { deletedAt: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deletedAt === null);

/** Ascents in the default pyramid window: fewer than `days` days ago. */
export function inPyramidRange<T extends { date: string }>(
  ascents: readonly T[],
  days: number,
  today: string,
): T[] {
  return ascents.filter((a) => daysBetween(a.date, today) < days);
}

/** Onsight beats flash beats a plain send for the same grade on the same day. */
const STYLE_RANK: Partial<Record<AscentStyle, number>> = {
  onsight: 0,
  flash: 1,
  send: 2,
};

function firstSends(
  ascents: readonly (Ascent & { date: string })[],
  discipline: ClimbDiscipline,
): HardestSend[] {
  const first = new Map<number, HardestSend>();
  for (const a of ascents) {
    if (!isSend(a.style)) continue;
    const index = gradeIndex(discipline, a.grade);
    if (index === null) continue;
    const rank = STYLE_RANK[a.style] ?? 3;
    const found = first.get(index);
    if (
      !found ||
      a.date < found.date ||
      (a.date === found.date && rank < (STYLE_RANK[found.style] ?? 3))
    ) {
      first.set(index, {
        grade: a.grade,
        style: a.style,
        date: a.date,
        logId: a.sessionLogId,
      });
    }
  }
  return [...first.entries()]
    .sort((a, b) => b[0] - a[0])
    .slice(0, 5)
    .map(([, send]) => send);
}

/** Climbing progress from the device's copy, unsynced sends included (§6.6). */
export async function readClimbingProgress(
  db: LocalDb,
  today: string,
): Promise<ClimbingProgress> {
  const tables = (["session_log", "ascent"] as const).map((name) =>
    db.rows(name),
  );
  const [sessions, ascents] = await db.transaction("r", tables, () =>
    Promise.all([
      db.rows("session_log").toArray(),
      db.rows("ascent").toArray(),
    ]),
  );
  const dates = new Map(
    sessions
      .filter(
        (s) =>
          s.modality === "climb" &&
          s.deletedAt === null &&
          s.localDate <= today,
      )
      .map((s) => [s.id, s.localDate]),
  );
  const mine = live(ascents).flatMap((a) => {
    const date = dates.get(a.sessionLogId);
    return date === undefined ? [] : [{ ...a, date }];
  });

  const scales = (["boulder", "route"] as const)
    .map((discipline): ClimbScaleProgress => {
      const own = mine.filter((a) => disciplineOf(a.grade) === discipline);
      return {
        discipline,
        ascents: own,
        hardest: firstSends(own, discipline),
      };
    })
    .filter((scale) => scale.ascents.some((a) => isSend(a.style)));

  return { days: PYRAMID_DAYS, scales };
}
