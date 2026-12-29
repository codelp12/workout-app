import {
  ENTITY_NAMES,
  MAX_PUSH_BYTES,
  MAX_PUSH_OPS,
  type PullResponse,
  type PushResponse,
  type SyncOp,
} from "@workout-app/shared";
import { dropReplacedProvisional } from "../plan/provisional";
import type { LocalDb, Meta, OutboxEntry } from "./local-db";

export type SyncState = "idle" | "syncing" | "offline" | "signed-out" | "error";
type Failure = Exclude<SyncState, "idle" | "syncing">;

const toOp = (e: OutboxEntry) =>
  ({
    opId: e.opId,
    entity: e.entity,
    action: e.action,
    data: e.data,
  }) as SyncOp;

/**
 * Pushes the outbox, then pulls changes since the stored cursor (SPEC §3.2).
 * A failed request (offline, 401, server error) stops the run and leaves the
 * outbox as it was; nothing here ever blocks a local write.
 */
export class SyncEngine {
  private state: SyncState = "idle";
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  /** The last request's endpoint and status, when it failed this run. */
  private httpFailure: { path: string; status: number } | null = null;
  /** An error thrown mid-run, for the diagnostics record. */
  private thrown: unknown = null;

  constructor(
    private readonly db: LocalDb,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  getState = (): SyncState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Runs a sync. If one is already running, another runs right after it. Never throws. */
  sync = (): Promise<void> => {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.runOnce();
      } while (this.again && this.state === "idle");
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private setState(state: SyncState) {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private async runOnce() {
    this.setState("syncing");
    this.httpFailure = null;
    this.thrown = null;
    try {
      this.setState((await this.push()) ?? (await this.pull()) ?? "idle");
    } catch (error) {
      console.error("Sync failed", error);
      this.thrown = error;
      this.setState("error");
    }
    if (this.state === "idle") {
      await this.recordMeta({ key: "lastSyncAt", value: this.now() });
      return;
    }
    // "offline" is normal at the gym; recording it would bury the real error.
    if (this.state === "offline") return;
    await this.recordMeta({
      key: "lastError",
      value: { at: this.now(), message: this.failureMessage().slice(0, 300) },
    });
  }

  // In its own method: this.httpFailure assigned here would otherwise narrow
  // to `null` for the rest of runOnce (its mutations happen inside request()).
  private failureMessage(): string {
    if (this.thrown !== null) return describeThrown(this.thrown);
    if (this.httpFailure !== null) {
      return this.httpFailure.status === 401
        ? `${this.httpFailure.path} returned 401 (signed out)`
        : `${this.httpFailure.path} returned HTTP ${this.httpFailure.status}`;
    }
    return "Push response matched none of the sent changes";
  }

  /** Writes a diagnostics row. A failure here must never break sync. */
  private async recordMeta(entry: Meta) {
    try {
      await this.db.meta.put(entry);
    } catch {
      // Ignore: diagnostics only.
    }
  }

  private async request(
    path: string,
    init?: RequestInit,
  ): Promise<Response | Failure> {
    let res: Response;
    try {
      res = await this.fetchFn(path, init);
    } catch {
      return "offline";
    }
    if (!res.ok) this.httpFailure = { path, status: res.status };
    if (res.status === 401) return "signed-out";
    return res.ok ? res : "error";
  }

  private async push(): Promise<Failure | undefined> {
    const encoder = new TextEncoder();
    const envelope = encoder.encode(JSON.stringify({ ops: [] })).length;
    for (;;) {
      const batch = await this.db.outbox
        .orderBy("seq")
        .limit(MAX_PUSH_OPS)
        .toArray();
      if (batch.length === 0) return;
      // Cut the batch where the request body would pass the server's byte
      // limit; each op is encoded once, in outbox order.
      let bodyBytes = envelope;
      let count = 0;
      while (count < batch.length) {
        const opBytes =
          encoder.encode(JSON.stringify(toOp(batch[count]!))).length +
          (count > 0 ? 1 : 0); // the comma between ops
        if (bodyBytes + opBytes > MAX_PUSH_BYTES) break;
        bodyBytes += opBytes;
        count++;
      }
      if (count === 0) {
        // Like a server rejection, but for an op too big to ever send.
        const entry = batch[0]!;
        await this.db.transaction(
          "rw",
          this.db.outbox,
          this.db.rejected,
          async () => {
            await this.db.rejected.put({
              opId: entry.opId,
              op: toOp(entry),
              error: "Too large to sync",
              rejectedAt: this.now(),
            });
            await this.db.outbox.delete(entry.seq!);
          },
        );
        continue;
      }
      const ops = batch.slice(0, count);
      const res = await this.request("/api/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ops: ops.map(toOp) }),
      });
      if (typeof res === "string") return res;
      const { results } = (await res.json()) as PushResponse;
      const queued = new Map(ops.map((e) => [e.opId, e]));
      const done = results.filter((r) => queued.has(r.opId));
      if (done.length === 0) return "error";
      await this.db.transaction(
        "rw",
        this.db.outbox,
        this.db.rejected,
        async () => {
          for (const result of done) {
            const entry = queued.get(result.opId)!;
            if (result.status === "rejected") {
              await this.db.rejected.put({
                opId: entry.opId,
                op: toOp(entry),
                error: result.error,
                rejectedAt: this.now(),
              });
            }
            await this.db.outbox.delete(entry.seq!);
          }
        },
      );
    }
  }

  private async pull(): Promise<Failure | undefined> {
    const tables = [
      ...ENTITY_NAMES.map((name) => this.db.rows(name)),
      this.db.outbox,
      this.db.meta,
    ];
    for (;;) {
      const cursor = await this.db.meta.get("cursor");
      const since = cursor?.key === "cursor" ? cursor.value : 0;
      const res = await this.request(`/api/sync/pull?since=${since}`);
      if (typeof res === "string") return res;
      const page = (await res.json()) as PullResponse;
      await this.db.transaction("rw", tables, async () => {
        for (const { entity, row } of page.changes) {
          // A row with a write still queued keeps the local version. Its push
          // wins on the server and comes back in a later pull.
          const pending = await this.db.outbox
            .where("[entity+rowId]")
            .equals([entity, row.id])
            .count();
          if (!pending) await this.db.rows(entity).put(row);
        }
        await this.db.meta.put({ key: "cursor", value: page.cursor });
      });
      if (!page.hasMore) {
        await dropReplacedProvisional(this.db);
        return;
      }
    }
  }
}

/** "<name>: <message>" for a thrown error, without ever exposing request data. */
function describeThrown(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/** The status chip's text (SPEC §3.2). */
export function chipLabel(state: SyncState, pending: number): string {
  const queued = `${pending} pending`;
  const withQueued = (label: string) =>
    pending > 0 ? `${label} · ${queued}` : label;
  if (state === "offline") return withQueued("Offline");
  if (state === "signed-out") return withQueued("Sign in to sync");
  if (state === "error") return withQueued("Sync failed");
  return pending > 0 ? queued : "Synced";
}
