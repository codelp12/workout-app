import {
  addDays,
  MODALITIES,
  type Modality,
  type SessionLog,
} from "@workout-app/shared";
import type { LocalDb } from "../sync/local-db";
import { recentWeeks } from "./weeks";

/** How many weeks the calendar shows, the current one included. */
export const CALENDAR_WEEKS = 12;

/** One letter per modality, so cells aren't colour-only. */
export const MODALITY_LETTERS: Record<Modality, string> = {
  lift: "L",
  run: "R",
  climb: "C",
  mobility: "M",
};

export type ConsistencyDay = {
  date: string;
  /** After `today` — rendered dimmed and never counted. */
  future: boolean;
  /** Each modality finished that day once, in MODALITIES order. */
  modalities: Modality[];
  /** Finished sessions that day, in all and per modality. */
  sessions: number;
  counts: Partial<Record<Modality, number>>;
};

export type ConsistencyProgress = {
  /** Week rows, oldest first; each row is Monday through Sunday. */
  weeks: ConsistencyDay[][];
  /** In-range finished sessions and the number of days holding them. */
  sessions: number;
  days: number;
};

const live = (rows: SessionLog[]) => rows.filter((r) => r.deletedAt === null);

const total = (counts: ConsistencyDay["counts"]) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/**
 * Finished sessions per day for the calendar (§6.6). With `modality` set,
 * only that modality is counted.
 */
export async function readConsistency(
  db: LocalDb,
  today: string,
  modality: Modality | null,
): Promise<ConsistencyProgress | null> {
  const sessions = live(await db.rows("session_log").toArray()).filter(
    (s) =>
      s.endedAt !== null &&
      s.localDate <= today &&
      (modality === null || s.modality === modality),
  );
  const first = sessions.map((s) => s.localDate).sort()[0];
  if (first === undefined) return null;
  const weeks = recentWeeks(today, first, CALENDAR_WEEKS);

  const byDay = new Map<string, Partial<Record<Modality, number>>>();
  for (const s of sessions) {
    const counts = byDay.get(s.localDate) ?? {};
    counts[s.modality] = (counts[s.modality] ?? 0) + 1;
    byDay.set(s.localDate, counts);
  }

  const rows = weeks.map((week) =>
    Array.from({ length: 7 }, (_, i): ConsistencyDay => {
      const date = addDays(week, i);
      const counts = byDay.get(date) ?? {};
      return {
        date,
        future: date > today,
        modalities: MODALITIES.filter((m) => counts[m]),
        sessions: total(counts),
        counts,
      };
    }),
  );

  const shown = rows.flat().filter((day) => day.sessions > 0);
  return {
    weeks: rows,
    sessions: shown.reduce((sum, day) => sum + day.sessions, 0),
    days: shown.length,
  };
}
