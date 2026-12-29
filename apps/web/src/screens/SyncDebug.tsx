import { useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router";
import { Section } from "../settings/Sections";
import {
  buildSyncReport,
  short,
  stamp,
  type DebugOp,
  type SyncDebugInfo,
} from "../settings/sync-report";
import { localDb, syncEngine } from "../sync";
import { chipLabel } from "../sync/engine";
import { button } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const SHOWN = 50;

function Back() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div>
      <button
        type="button"
        className={`${button} min-h-tap`}
        // Back keeps Settings' scroll; a deep link has no history.
        onClick={() =>
          void (location.key === "default"
            ? navigate("/settings")
            : navigate(-1))
        }
      >
        Back
      </button>
    </div>
  );
}

const readOps = async () => {
  const [pending, rejected, lastSyncAt, lastError, cursor] = await Promise.all([
    localDb.outbox.orderBy("seq").toArray(),
    localDb.rejected.toArray(),
    localDb.meta.get("lastSyncAt"),
    localDb.meta.get("lastError"),
    localDb.meta.get("cursor"),
  ]);
  return {
    pending: pending.map((op) => ({
      entity: op.entity,
      action: op.action,
      rowId: op.data.id,
      at: op.queuedAt,
    })),
    rejected: rejected.map((entry) => ({
      entity: entry.op.entity,
      action: entry.op.action,
      rowId: entry.op.data.id,
      at: entry.rejectedAt,
      error: entry.error,
    })),
    lastSyncAt: lastSyncAt?.key === "lastSyncAt" ? lastSyncAt.value : null,
    lastError: lastError?.key === "lastError" ? lastError.value : null,
    cursor: cursor?.key === "cursor" ? cursor.value : null,
  };
};

function OpList({ ops }: { ops: DebugOp[] }) {
  return (
    <>
      <ul className="flex flex-col gap-1.5 text-sm">
        {ops.slice(0, SHOWN).map((op, i) => (
          <li key={`${op.rowId}-${i}`} className="flex flex-col">
            <span>
              {op.entity} {op.action} {short(op.rowId)} ·{" "}
              <span className="text-fg-muted">{stamp(op.at)}</span>
            </span>
            {op.error !== undefined && (
              <span className="break-words text-danger">{op.error}</span>
            )}
          </li>
        ))}
      </ul>
      {ops.length > SHOWN && (
        <p className="text-sm text-fg-muted">…and {ops.length - SHOWN} more</p>
      )}
    </>
  );
}

/** Live view of the sync engine's state, queues and last error (SPEC §6.10). */
export function SyncDebug() {
  const state = useSyncExternalStore(syncEngine.subscribe, syncEngine.getState);
  const info = useLiveQuery(readOps, undefined);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [report, setReport] = useState("");

  const pending = info?.pending ?? [];
  const rejected = info?.rejected ?? [];

  const copyForReport = async () => {
    const debug: SyncDebugInfo = {
      appBuild: __APP_BUILD__,
      stateLabel: chipLabel(state, pending.length),
      state,
      lastSyncAt: info?.lastSyncAt ?? null,
      lastError: info?.lastError ?? null,
      cursor: info?.cursor ?? null,
      pending,
      rejected,
    };
    const text = buildSyncReport(debug);
    try {
      await navigator.clipboard.writeText(text);
      setCopy("done");
    } catch {
      setReport(text);
      setCopy("failed");
    }
  };

  return (
    <Screen title="Sync debug">
      <Back />
      <Section title="State">
        <dl className="flex flex-col gap-1 text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-fg-muted">Now</dt>
            <dd>
              {chipLabel(state, pending.length)}{" "}
              <span className="text-fg-muted">({state})</span>
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-fg-muted">Last successful sync</dt>
            <dd className="tabular-nums">
              {info?.lastSyncAt == null
                ? "Never on this device"
                : stamp(info.lastSyncAt)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-fg-muted">Last error</dt>
            <dd className="min-w-0 text-right break-words">
              {info?.lastError == null ? (
                "None recorded"
              ) : (
                <>
                  <span className="tabular-nums">
                    {stamp(info.lastError.at)}
                  </span>{" "}
                  {info.lastError.message}
                </>
              )}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-fg-muted">Pull cursor</dt>
            <dd className="tabular-nums">
              {info?.cursor == null ? "none" : info.cursor}
            </dd>
          </div>
        </dl>
        <button
          type="button"
          className={`${button} min-h-tap self-start`}
          onClick={() => void copyForReport()}
        >
          Copy for a problem report
        </button>
        {copy === "done" && <p role="status">Copied</p>}
        {copy === "failed" && (
          <>
            <p role="status" className="text-sm">
              Couldn't copy. Select the text below.
            </p>
            <textarea
              readOnly
              value={report}
              rows={8}
              className="w-full rounded-md bg-surface p-2 text-xs"
              onFocus={(e) => e.target.select()}
            />
          </>
        )}
      </Section>
      <Section title={`Pending ops (${pending.length})`}>
        {pending.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing waiting to sync.</p>
        ) : (
          <OpList ops={pending} />
        )}
      </Section>
      <Section title={`Rejected ops (${rejected.length})`}>
        {rejected.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing rejected.</p>
        ) : (
          <OpList ops={rejected} />
        )}
      </Section>
    </Screen>
  );
}
