import type { Reason } from "@workout-app/engine";
import { useCallback } from "react";
import { readDebrief } from "../plan/debrief";
import { useLiveQuery } from "../use-live-query";

/** A finished session's debrief (SPEC §5.5); nothing until the lines are in. */
export function Debrief({ logId }: { logId: string }) {
  const query = useCallback(() => readDebrief(logId), [logId]);
  const lines = useLiveQuery<Reason[]>(query, []);
  if (lines.length === 0) return null;
  return (
    <ul aria-label="Debrief" className="flex flex-col gap-1">
      {lines.map((line) => (
        <li
          key={line.code}
          className={line.code === "slow_down" ? "font-medium" : undefined}
        >
          {line.text}
        </li>
      ))}
    </ul>
  );
}
