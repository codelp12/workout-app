import {
  CLIMB_ENGINE_VERSION,
  LIFT_ENGINE_VERSION,
  PLAN_VERSION,
  RUN_VERSION,
} from "@workout-app/engine";
import { weekId, weekStartOf } from "@workout-app/shared";
import { useCallback, useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { Loading, Skeleton } from "../components/Skeleton";
import { useLocalDate } from "../plan/use-local-date";
import {
  configGroups,
  flattenOverrides,
  formatOverride,
} from "../settings/engine-config";
import { Section } from "../settings/Sections";
import { readSettings } from "../settings/settings";
import { localDb } from "../sync";
import { button, card } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const GROUPS = configGroups();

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

const VERSION_ROWS: [string, string][] = [
  ["Lifting engine", LIFT_ENGINE_VERSION],
  ["Running engine", RUN_VERSION],
  ["Climbing engine", CLIMB_ENGINE_VERSION],
  ["Planner", PLAN_VERSION],
];

/**
 * Every engine threshold, read-only (SPEC §6.10). Saved overrides are marked
 * but NOT applied — no engine or the server reads settings.engineConfig yet.
 */
export function EngineConfig() {
  const settings = useLiveQuery(readSettings, null);
  const today = useLocalDate(settings?.timezone ?? null);
  const week = useLiveQuery(
    useCallback(
      () =>
        today === null
          ? Promise.resolve(undefined)
          : localDb.rows("week").get(weekId(weekStartOf(today))),
      [today],
    ),
    undefined,
  );
  const overrides = useMemo(
    () => flattenOverrides(settings?.engineConfig ?? {}),
    [settings?.engineConfig],
  );
  const leafPaths = useMemo(
    () =>
      new Set(GROUPS.flatMap((g) => g.leaves.map((l) => `${g.key}.${l.path}`))),
    [],
  );
  const other = Object.entries(overrides).filter(
    ([path]) => !leafPaths.has(path),
  );

  return (
    <Screen title="Engine config">
      <Back />
      {settings === null ? (
        <Loading label="Loading the engine config">
          <Skeleton className="h-40 w-full" />
        </Loading>
      ) : (
        <>
          <Section title="Versions">
            <dl className="flex flex-col gap-1 text-sm">
              {VERSION_ROWS.map(([label, version]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt className="text-fg-muted">{label}</dt>
                  <dd className="tabular-nums">{version}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-2">
                <dt className="text-fg-muted">App build</dt>
                <dd className="tabular-nums">{__APP_BUILD__}</dd>
              </div>
            </dl>
            <p className="text-sm text-fg-muted">
              {week === undefined || week === null || week.deletedAt !== null
                ? "This week isn't planned yet."
                : `This week was planned by ${week.engineVersion}.`}
            </p>
          </Section>
          {Object.keys(overrides).length === 0 ? (
            <p className="text-sm text-fg-muted">
              No overrides saved. Engines use these defaults.
            </p>
          ) : (
            <p className="text-sm text-fg-muted">
              Saved overrides show under each value; engines don't apply them
              yet.
            </p>
          )}
          {GROUPS.map((group) => {
            const marked = group.leaves.filter(
              (l) => `${group.key}.${l.path}` in overrides,
            );
            return (
              <details key={group.key} className={card}>
                <summary className="min-h-tap cursor-pointer font-medium">
                  {group.title}
                  {marked.length > 0 && (
                    <span className="text-fg-muted">
                      {" "}
                      · {marked.length} saved override
                      {marked.length === 1 ? "" : "s"}
                    </span>
                  )}
                </summary>
                <dl className="mt-1 flex flex-col gap-1.5 text-sm">
                  {group.leaves.map((leaf) => {
                    const override = overrides[`${group.key}.${leaf.path}`];
                    return (
                      <div key={leaf.path} className="flex flex-col">
                        <div className="flex items-baseline justify-between gap-2">
                          <dt className="min-w-0">{leaf.label}</dt>
                          <dd className="min-w-0 text-right break-words tabular-nums text-fg-muted">
                            {leaf.value}
                          </dd>
                        </div>
                        {override !== undefined && (
                          <p className="text-sm text-accent">
                            Saved override: {formatOverride(override)} (not
                            applied yet)
                          </p>
                        )}
                      </div>
                    );
                  })}
                </dl>
              </details>
            );
          })}
          {other.length > 0 && (
            <Section title="Other saved overrides">
              <dl className="flex flex-col gap-1.5 text-sm">
                {other.map(([path, value]) => (
                  <div
                    key={path}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <dt className="min-w-0 break-words">{path}</dt>
                    <dd className="min-w-0 text-right break-words tabular-nums text-fg-muted">
                      {formatOverride(value)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-fg-muted">
                These match no engine threshold and are ignored.
              </p>
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}
