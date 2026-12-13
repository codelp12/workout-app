import { useEffect, useState } from "react";
import { formatDuration } from "./run-log";

/** Time since the session started, from its timestamp (§3.4). */
export function SessionClock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000));
  return (
    <p className="text-2xl font-semibold tabular-nums">
      <span className="sr-only">Session time </span>
      <span role="timer">{formatDuration(sec)}</span>
    </p>
  );
}
