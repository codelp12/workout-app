import type { DayAvailability } from "@workout-app/shared";
import { toggle } from "../ui";
import { Subsection } from "./Sections";
import { updateSettings, type SettingsData } from "./settings";
import { WEEKDAYS } from "./weekdays";

/** The weekday × AM/PM/Gym grid, shared by Settings and the Plan screen. */
export function AvailabilityEditor({ settings }: { settings: SettingsData }) {
  const byDay = new Map(settings.availability.map((d) => [d.weekday, d]));
  const slots = [
    ["am", "AM"],
    ["pm", "PM"],
    ["gym", "Gym"],
  ] as const;

  function flip(weekday: number, slot: (typeof slots)[number][0]) {
    void updateSettings((s) => {
      const days = new Map(s.availability.map((d) => [d.weekday, d]));
      const day: DayAvailability = days.get(weekday) ?? {
        weekday,
        am: false,
        pm: false,
        gym: false,
      };
      days.set(weekday, { ...day, [slot]: !day[slot] });
      return {
        availability: [...days.values()].sort((a, b) => a.weekday - b.weekday),
      };
    });
  }

  return (
    <>
      <p className="text-sm text-fg-muted">
        When you can train, and which days you can get to the gym.
      </p>
      <div
        role="list"
        aria-label="Weekly availability"
        className="flex flex-col gap-2"
      >
        {WEEKDAYS.map((name, i) => {
          const weekday = i + 1;
          const day = byDay.get(weekday);
          return (
            <div
              key={name}
              role="listitem"
              className="grid grid-cols-[1fr_repeat(3,4rem)] items-center gap-2"
            >
              <span>{name}</span>
              {slots.map(([slot, label]) => (
                <button
                  key={slot}
                  type="button"
                  className={toggle}
                  aria-pressed={day?.[slot] ?? false}
                  aria-label={`${name} ${label}`}
                  onClick={() => flip(weekday, slot)}
                >
                  {label}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

export function Availability({ settings }: { settings: SettingsData }) {
  return (
    <Subsection title="Weekly availability">
      <AvailabilityEditor settings={settings} />
    </Subsection>
  );
}
