import {
  blockOutline,
  deloadCountdown,
  ENGINE_CONFIG,
  type BlockOutline,
} from "@workout-app/engine";
import { weekId, type Modality, type Week } from "@workout-app/shared";
import { readSettings, type SettingsData } from "../settings/settings";
import { localDb } from "../sync";
import { sessionSummary, weekPlan, weekSessionEntries } from "./sessions";

/** A session on this week's plan, as the Plan screen lists it. */
export type PlanSession = {
  sessionId: string;
  modality: Modality;
  date: string;
  title: string;
  summary: string;
  /** A finished log covers it, or the session itself is marked done. */
  done: boolean;
  skipped: boolean;
};

/** Everything the Plan screen shows (SPEC §6.9), read from IndexedDB only. */
export type PlanData = {
  settings: SettingsData;
  /** This week's row, or null when the engine hasn't planned it yet. */
  week: Week | null;
  outline: BlockOutline | null;
  /** Weeks until the next deload; 0 when this week is one. */
  deloadIn: number | null;
  /** This week's sessions in plan order (day, then slot). */
  sessions: PlanSession[];
};

/**
 * The current block, this week's sessions, and the settings the Plan
 * screen's goal and availability sections edit — offline like the rest.
 */
export async function readPlan(weekStart: string): Promise<PlanData> {
  const [settings, weekRow, weekRows, plan, entries] = await Promise.all([
    readSettings(),
    localDb.rows("week").get(weekId(weekStart)),
    localDb.rows("week").toArray(),
    weekPlan(weekStart),
    weekSessionEntries(weekStart),
  ]);
  const week = weekRow && weekRow.deletedAt === null ? weekRow : null;
  const blockRow = week ? await localDb.rows("block").get(week.blockId) : null;
  const block =
    blockRow && blockRow.deletedAt === null
      ? {
          startDate: blockRow.startDate,
          weekCount: blockRow.weekCount,
          name: blockRow.name,
        }
      : null;
  const outline = blockOutline({
    weekStart,
    block,
    race: settings.goals.race,
    stored: weekRows,
    config: ENGINE_CONFIG,
  });
  const deloadIn = deloadCountdown({
    weekStart,
    week: week ? { type: week.type, index: week.index } : null,
    blockWeekCount: block?.weekCount ?? null,
    race: settings.goals.race,
    config: ENGINE_CONFIG,
  });

  const entryById = new Map(entries.map((e) => [e.sessionId, e]));
  const sessions = plan.days.flatMap(({ date, slots }) =>
    [...slots.am, ...slots.pm].map((view) => {
      const entry = entryById.get(view.session.id);
      return {
        sessionId: view.session.id,
        modality: view.session.modality,
        date,
        title: view.title,
        summary: sessionSummary(view),
        done: entry?.doneOn != null,
        skipped: entry?.skipped ?? view.session.status === "skipped",
      };
    }),
  );
  return {
    settings,
    week,
    outline,
    deloadIn,
    sessions,
  };
}
