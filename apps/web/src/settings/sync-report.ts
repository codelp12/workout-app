/** One queued or rejected outbox op, for the sync debug screen and its copy. */
export type DebugOp = {
  entity: string;
  action: string;
  /** The row the op writes; shown shortened. */
  rowId: string;
  /** queuedAt for pending ops, rejectedAt for rejected ones. */
  at: number;
  error?: string;
};

export type SyncDebugInfo = {
  appBuild: string;
  /** chipLabel's text, then the raw SyncState in parens. */
  stateLabel: string;
  state: string;
  lastSyncAt: number | null;
  lastError: { at: number; message: string } | null;
  cursor: number | null;
  pending: DebugOp[];
  rejected: DebugOp[];
};

const CAP = 3500;
const MAX_OPS = 10;
const MAX_ERROR = 200;

const two = (n: number) => String(n).padStart(2, "0");

/** "2026-12-28 15:30" in the device's time — compact for a pasted report. */
export const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** "UTC-05:00", so a pasted report's local times can be placed. */
const utcOffset = (t: number) => {
  const minutes = -new Date(t).getTimezoneOffset();
  const size = Math.abs(minutes);
  return `UTC${minutes < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`;
};

export const short = (id: string) => id.slice(0, 8);

const opLine = (op: DebugOp) =>
  `- ${op.entity} ${op.action} ${short(op.rowId)} at ${stamp(op.at)}` +
  (op.error === undefined ? "" : ` — ${op.error.slice(0, MAX_ERROR)}`);

/**
 * The plain-text sync summary "Copy for a problem report" produces. Op lists
 * carry no payloads — entity, action, short row id and time only — and the
 * whole thing is hard-capped at CAP so it fits the 4000-char report box.
 */
export function buildSyncReport(d: SyncDebugInfo): string {
  const head = [
    "Sync debug",
    `Build: ${d.appBuild}`,
    `Times: local (${utcOffset(d.lastSyncAt ?? Date.now())})`,
    `State: ${d.stateLabel} (${d.state})`,
    `Last sync: ${
      d.lastSyncAt === null ? "Never on this device" : stamp(d.lastSyncAt)
    }`,
    `Last error: ${
      d.lastError === null
        ? "None recorded"
        : `${stamp(d.lastError.at)} ${d.lastError.message}`
    }`,
    `Pull cursor: ${d.cursor === null ? "none" : d.cursor}`,
  ];
  const sections: string[] = [];
  let used = head.join("\n").length;
  for (const [title, ops] of [
    ["Pending ops", d.pending],
    ["Rejected ops", d.rejected],
  ] as const) {
    const lines = [`${title}: ${ops.length}`];
    let sectionLen = lines[0]!.length;
    let shown = 0;
    for (const op of ops.slice(0, MAX_OPS)) {
      const line = opLine(op);
      if (used + sectionLen + line.length + 1 > CAP) break;
      lines.push(line);
      sectionLen += line.length + 1;
      shown++;
    }
    if (ops.length > shown) lines.push(`  …and ${ops.length - shown} more`);
    const section = lines.join("\n");
    sections.push(section);
    used += section.length + 1;
  }
  return [...head, ...sections].join("\n").slice(0, CAP);
}
