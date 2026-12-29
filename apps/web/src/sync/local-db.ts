import {
  ENTITY_NAMES,
  type EntityName,
  type EntityRow,
  type RejectedOp,
  type SyncOp,
} from "@workout-app/shared";
import Dexie, { type Table } from "dexie";

/** A queued op, oldest first by `seq`. `rowId` finds the pending ops for a row. */
export type OutboxEntry = SyncOp & {
  seq?: number;
  rowId: string;
  queuedAt: number;
};

/** An op the server refused, keyed by `opId`. Kept so "export unsynced data" includes it. */
export type RejectedEntry = RejectedOp & { opId: string };

/**
 * Device-local key-value rows. `key` is the only index, so new keys are new
 * rows and need no schema version bump.
 */
export type Meta =
  | { key: "cursor"; value: number }
  | { key: "lastSyncAt"; value: number }
  | { key: "lastError"; value: { at: number; message: string } };

export type LocalDb = Dexie & {
  outbox: Table<OutboxEntry, number>;
  rejected: Table<RejectedEntry, string>;
  meta: Table<Meta, string>;
  rows<E extends EntityName>(entity: E): Table<EntityRow<E>, string>;
};

/** The device's copy of every synced table, plus the outbox (SPEC §3.1). */
export function openLocalDb(name = "workout-app"): LocalDb {
  const db = new Dexie(name) as LocalDb;
  const entityStores = (names: readonly EntityName[]) =>
    Object.fromEntries(names.map((n) => [n, "id, serverSeq"]));
  // Version 2 adds `checklist` and `session_log.checked` (#121).
  db.version(2)
    .stores({
      ...entityStores(
        ENTITY_NAMES.filter(
          (n) => n !== "fitness_state" && n !== "readiness_checkin",
        ),
      ),
      outbox: "++seq, &opId, [entity+rowId]",
      rejected: "opId",
      meta: "key",
    })
    .upgrade((tx) =>
      tx
        .table<{ checked?: string[] }>("session_log")
        .toCollection()
        .modify((log) => {
          log.checked ??= [];
        }),
    );
  // Version 3 adds `fitness_state` (#144).
  db.version(3).stores(
    entityStores(ENTITY_NAMES.filter((n) => n !== "readiness_checkin")),
  );
  // Version 4 adds `readiness_checkin` (#241).
  db.version(4).stores(entityStores(ENTITY_NAMES));
  db.rows = <E extends EntityName>(entity: E) =>
    db.table<EntityRow<E>, string>(entity);
  return db;
}
