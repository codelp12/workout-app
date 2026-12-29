import { vdotFromSetup } from "@workout-app/engine";
import type { Onboarding } from "@workout-app/shared";
import { Link } from "react-router";
import { ChipGroup } from "../components/ChipGroup";
import { Skeleton } from "../components/Skeleton";
import { Availability } from "../settings/Availability";
import { EquipmentEditor } from "../settings/EquipmentEditor";
import { ExportData } from "../settings/ExportData";
import { RaceGoal } from "../settings/RaceGoal";
import { ReportProblem } from "../settings/ReportProblem";
import { Section, Subsection } from "../settings/Sections";
import { SignOutEverywhere } from "../settings/SignOutEverywhere";
import {
  readSettings,
  updateSettings,
  type SettingsData,
} from "../settings/settings";
import { Templates } from "../settings/Templates";
import { WEEKDAYS } from "../settings/weekdays";
import { ImportUnsynced } from "../UnsyncedData";
import { useAppUpdate, type UpdateStatus } from "../update/update-context";
import { button, buttonBase, rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Screen } from "./Screen";

const dayOptions = [
  { value: "auto", label: "Any" },
  ...WEEKDAYS.map((day, i) => ({
    value: String(i + 1),
    label: day.slice(0, 3),
  })),
];

function Units({ settings }: { settings: SettingsData }) {
  return (
    <Section title="Units">
      <ChipGroup
        type="single"
        label="Weight unit"
        options={[
          { value: "lb", label: "lb" },
          { value: "kg", label: "kg" },
        ]}
        value={settings.weightUnit}
        onValueChange={(weightUnit) =>
          void updateSettings(() => ({ weightUnit }))
        }
      />
      <p className="text-sm text-fg-muted">
        Equipment weights are in {settings.weightUnit}; switching units doesn't
        convert them.
      </p>
      <ChipGroup
        type="single"
        label="Distance unit"
        options={[
          { value: "mi", label: "Miles" },
          { value: "km", label: "Kilometers" },
        ]}
        value={settings.distanceUnit}
        onValueChange={(distanceUnit) =>
          void updateSettings(() => ({ distanceUnit }))
        }
      />
    </Section>
  );
}

function DayPreference({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: number | null;
  onChange: (day: number | null) => void;
}) {
  return (
    <Subsection title={label}>
      <p className="text-sm text-fg-muted">{hint}</p>
      <ChipGroup
        type="single"
        label={label}
        options={dayOptions}
        value={value === null ? "auto" : String(value)}
        onValueChange={(v) => onChange(v === "auto" ? null : Number(v))}
      />
    </Subsection>
  );
}

function SettingsForm({ settings }: { settings: SettingsData }) {
  return (
    <>
      <Units settings={settings} />
      <Section title="Training">
        <ChipGroup
          type="single"
          label="Diet phase"
          options={[
            { value: "cut", label: "Cut" },
            { value: "maintain", label: "Maintain" },
            { value: "bulk", label: "Bulk" },
          ]}
          value={settings.dietPhase}
          onValueChange={(dietPhase) =>
            void updateSettings(() => ({ dietPhase }))
          }
        />
        <p className="text-sm text-fg-muted">
          On a cut, a second missed session holds the weight instead of cutting
          it.
        </p>
      </Section>
      <Section title="Equipment">
        <EquipmentEditor settings={settings} />
      </Section>
      <Section title="Schedule">
        <Availability settings={settings} />
        <DayPreference
          label="Lift-free day"
          hint="Any lets the planner choose."
          value={settings.liftFreeDay}
          onChange={(liftFreeDay) =>
            void updateSettings(() => ({ liftFreeDay }))
          }
        />
        <DayPreference
          label="Long-run day"
          hint="Any lets the planner choose."
          value={settings.longRunDay}
          onChange={(longRunDay) => void updateSettings(() => ({ longRunDay }))}
        />
        <p className="text-sm text-fg-muted">Time zone: {settings.timezone}</p>
      </Section>
      <Section title="Race goal">
        <RaceGoal settings={settings} />
      </Section>
      <Templates />
      <Section title="Setup">
        <p className="text-sm text-fg-muted">
          {settings.onboarding
            ? "Update your working weights, recent run and climbing grades."
            : "Tell the coach your working weights, a recent run and your climbing grades."}
        </p>
        <SetupVdot run={settings.onboarding?.run ?? null} />
        <Link to="/onboarding" className={`${button} min-h-tap self-start`}>
          {settings.onboarding ? "Run setup again" : "Start setup"}
        </Link>
      </Section>
    </>
  );
}

function SetupVdot({ run }: { run: Onboarding["run"] }) {
  const vdot = vdotFromSetup(run);
  if (!vdot) return null;
  return (
    <p className="text-sm text-fg-muted">
      VDOT {vdot.value.toFixed(1)} from your setup run
      {vdot.date ? ` on ${vdot.date}` : ""}.
    </p>
  );
}

const updateMessages: Record<UpdateStatus, string> = {
  unsupported: "Updates aren't available in this browser.",
  idle: "Updates download in the background.",
  checking: "Checking for updates…",
  current: "You're on the latest version.",
  available: "An update is ready. Reloading won't lose anything you've saved.",
  failed: "Couldn't check for updates. Try again when you're online.",
};

function AppUpdates() {
  const { status, check, install } = useAppUpdate();
  return (
    <Section title="App updates">
      <p role="status" className="text-sm text-fg-muted">
        {updateMessages[status]}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`${button} min-h-tap`}
          disabled={status === "unsupported" || status === "checking"}
          onClick={check}
        >
          Check for updates
        </button>
        <button
          type="button"
          className={`${buttonBase} min-h-tap bg-accent text-bg`}
          disabled={status !== "available"}
          onClick={install}
        >
          Reload to update
        </button>
      </div>
    </Section>
  );
}

function Diagnostics() {
  return (
    <Section title="Diagnostics">
      <Link to="/settings/engine" className={rowButton}>
        Engine config
      </Link>
      <Link to="/settings/sync" className={rowButton}>
        Sync debug
      </Link>
    </Section>
  );
}

export function Settings() {
  const settings = useLiveQuery(readSettings, null);
  return (
    <Screen title="Settings">
      {settings ? (
        <SettingsForm settings={settings} />
      ) : (
        <Skeleton className="h-96" />
      )}
      <ExportData />
      <SignOutEverywhere />
      <AppUpdates />
      <Diagnostics />
      <ReportProblem />
      <ImportUnsynced />
    </Screen>
  );
}
