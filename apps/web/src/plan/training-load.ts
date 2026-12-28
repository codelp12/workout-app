import { assessTrainingLoad, type TrainingLoad } from "@workout-app/engine";
import { localDb } from "../sync";

/**
 * The logged load of the week starting `weekStart` and the weeks before it,
 * read straight from the local database (SPEC §5.5). `weekLabel` names the
 * assessed week in warnings — "Last week's" when the weekly review reads it.
 */
export async function readTrainingLoad(
  weekStart: string,
  weekLabel?: string,
): Promise<TrainingLoad> {
  const tables = [localDb.rows("session_log"), localDb.rows("run_log")];
  return localDb.transaction("r", tables, async () => {
    const [sessions, runs] = await Promise.all([
      localDb.rows("session_log").toArray(),
      localDb.rows("run_log").toArray(),
    ]);
    return assessTrainingLoad({ weekStart, sessions, runs, weekLabel });
  });
}
