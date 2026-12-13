import {
  combineOverrideDataSchema,
  combineOverrideId,
  combineOverrideOtherSessionIds,
  liftCombinations,
  newId,
  sessionLogId,
} from "@workout-app/shared";
import type { LocalDb } from "../sync/local-db";
import { saveRow } from "../sync/writes";
import { latestMoves, placeSession, samePlacement } from "./moves";

/** Adds the selected lifts to a shared plan if they are still eligible. */
export async function combineLifts(
  db: LocalDb,
  primaryId: string,
  otherIds: string[],
  now = Date.now(),
): Promise<boolean> {
  const plans = db.rows("planned_session");
  const logs = db.rows("session_log");
  const sets = db.rows("set_log");
  const overrides = db.rows("plan_override");
  return db.transaction(
    "rw",
    plans,
    logs,
    sets,
    overrides,
    db.outbox,
    async () => {
      const rows = await plans.toArray();
      const current = await logs.toArray();
      const changes = await overrides.toArray();
      const combinations = liftCombinations(
        changes,
        rows,
        current,
        await sets.toArray(),
      );
      const absorbed = new Set([...combinations.values()].flat());
      const paired = new Set([...combinations.keys(), ...absorbed]);
      const started = new Set(
        current.filter((l) => l.deletedAt === null).map((l) => l.id),
      );
      const primary = rows.find(
        (p) =>
          p.id === primaryId &&
          p.deletedAt === null &&
          p.modality === "lift" &&
          p.status === "planned" &&
          !absorbed.has(p.id) &&
          !started.has(sessionLogId(p.id)),
      );
      if (
        !primary ||
        otherIds.length === 0 ||
        new Set(otherIds).size !== otherIds.length
      )
        return false;
      const available = rows.filter(
        (p) =>
          p.deletedAt === null &&
          p.modality === "lift" &&
          p.status === "planned" &&
          p.id !== primaryId &&
          !paired.has(p.id) &&
          !started.has(sessionLogId(p.id)),
      );
      const moves = latestMoves(changes);
      const placement = placeSession(primary, moves);
      const candidates = available.filter((p) =>
        samePlacement(placement, placeSession(p, moves)),
      );
      const candidateIds = new Set(candidates.map((p) => p.id));
      if (otherIds.some((id) => !candidateIds.has(id))) return false;

      const id = combineOverrideId(primaryId);
      const previous = await overrides.get(id);
      const parsedPrevious =
        previous &&
        previous.deletedAt === null &&
        previous.supersededAt === null
          ? combineOverrideDataSchema.safeParse(previous.data)
          : null;
      // Keep members paused by a separate log, but not ones another
      // combination has claimed since.
      const members = new Set(combinations.get(primaryId));
      const previousOthers = parsedPrevious?.success
        ? combineOverrideOtherSessionIds(parsedPrevious.data).filter(
            (other) => members.has(other) || !paired.has(other),
          )
        : [];
      const others = [...new Set([...previousOthers, ...otherIds])];
      const opId = newId();
      await saveRow(
        db,
        "plan_override",
        {
          id,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
          deletedAt: null,
          kind: "combine",
          plannedSessionId: primaryId,
          weekId: primary.weekId,
          data: { otherSessionIds: others },
          opId,
          supersededAt: null,
        },
        now,
        opId,
      );
      return true;
    },
  );
}
