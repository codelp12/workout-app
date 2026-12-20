import { assessReadiness, type ReadinessAssessment } from "@workout-app/engine";
import {
  readinessCheckinId,
  type PainFlagEntry,
  type ReadinessCheckin,
  type ReadinessSoreness,
  type SuggestionAction,
  type Weight,
} from "@workout-app/shared";
import { replanLocalDay } from "../plan/provisional";
import { localDb } from "../sync";
import type { LocalDb } from "../sync/local-db";
import { saveRow } from "../sync/writes";

export type TodayReadiness = {
  checkin: ReadinessCheckin | null;
  assessment: ReadinessAssessment | null;
};

export type ReadinessDraft = {
  date: string;
  sleep: number;
  energy: number;
  soreness: ReadinessSoreness;
  motivation: number | null;
  painFlags: PainFlagEntry[];
  restingHr: number | null;
  hrv: number | null;
  bodyweight: Weight | null;
};

/** Reads today's readiness check-in and scores it against local 28-day history. */
export async function readTodayReadiness(
  date: string,
  db: LocalDb = localDb,
): Promise<TodayReadiness> {
  const all = (await db.rows("readiness_checkin").toArray()).filter(
    (row) => row.deletedAt === null,
  );
  const checkin = all.find((row) => row.date === date) ?? null;
  if (!checkin) return { checkin: null, assessment: null };
  const assessment = assessReadiness(checkin, all);
  return { checkin, assessment };
}

/** Saves (or updates) a day's readiness check-in locally and queues it for sync. */
export async function saveReadinessCheckin(
  draft: ReadinessDraft,
  db: LocalDb = localDb,
  now = Date.now(),
): Promise<ReadinessCheckin> {
  const id = readinessCheckinId(draft.date);
  const existing = await db.rows("readiness_checkin").get(id);
  const data = {
    id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    date: draft.date,
    sleep: draft.sleep,
    energy: draft.energy,
    soreness: draft.soreness,
    motivation: draft.motivation,
    painFlags: draft.painFlags.filter((f) => f.severity > 0),
    restingHr: draft.restingHr,
    hrv: draft.hrv,
    bodyweight: draft.bodyweight,
    suggestionAction: null,
  };
  await saveRow(db, "readiness_checkin", data, now);
  await replanLocalDay(draft.date, db, now);
  return (await db.rows("readiness_checkin").get(id))!;
}

/** Records whether the owner accepted or overrode today's advisory suggestion. */
export async function recordSuggestionAction(
  date: string,
  action: SuggestionAction,
  db: LocalDb = localDb,
  now = Date.now(),
): Promise<void> {
  const id = readinessCheckinId(date);
  const existing = await db.rows("readiness_checkin").get(id);
  if (!existing || existing.deletedAt !== null) return;
  await saveRow(
    db,
    "readiness_checkin",
    {
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now,
      deletedAt: existing.deletedAt,
      date: existing.date,
      sleep: existing.sleep,
      energy: existing.energy,
      soreness: existing.soreness,
      motivation: existing.motivation,
      painFlags: existing.painFlags,
      restingHr: existing.restingHr,
      hrv: existing.hrv,
      bodyweight: existing.bodyweight,
      suggestionAction: action,
    },
    now,
  );
  await replanLocalDay(date, db, now);
}
