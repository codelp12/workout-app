import { GRADE_SCALES } from "@workout-app/engine";
import { useCallback, useId, useState, type FormEvent } from "react";
import { BottomSheet } from "../components/BottomSheet";
import { ChipGroup } from "../components/ChipGroup";
import { Loading, Skeleton } from "../components/Skeleton";
import { modalityStyles } from "../modality";
import { localDb, syncSoon } from "../sync";
import { button, buttonBase, card, input, rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";
import {
  readProjects,
  updateProject,
  type ProjectGroup,
  type ProjectListEntry,
  type ProjectScale,
} from "../players/climb-log";
import { Screen } from "./Screen";

const SCALE_LABELS: Record<ProjectScale, string> = {
  boulder: "V-scale",
  route: "YDS",
  other: "Other",
};

const SCALE_OPTIONS = (["boulder", "route", "other"] as const).map((scale) => ({
  value: scale,
  label: SCALE_LABELS[scale],
}));

function sentDate(timestamp: number) {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function ProjectRow({
  entry,
  onSelect,
}: {
  entry: ProjectListEntry;
  onSelect: (entry: ProjectListEntry) => void;
}) {
  const { project, attempts, sessions } = entry;
  return (
    <li>
      <button
        type="button"
        className={`${rowButton} ${modalityStyles.climb.accent} py-3 text-left`}
        aria-label={`Edit ${project.name}`}
        onClick={() => onSelect(entry)}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={`font-semibold ${modalityStyles.climb.text}`}>
            {project.name} · {project.grade}
          </span>
          <span className="text-sm text-fg-muted tabular-nums">
            {attempts} {attempts === 1 ? "attempt" : "attempts"} over {sessions}{" "}
            {sessions === 1 ? "session" : "sessions"}
          </span>
          {project.status === "sent" && project.sentAt !== null && (
            <time
              className="text-sm text-fg-muted"
              dateTime={new Date(project.sentAt).toISOString()}
            >
              Sent {sentDate(project.sentAt)}
            </time>
          )}
          {project.notes?.trim() && (
            <span className="truncate text-sm text-fg-muted">
              {project.notes}
            </span>
          )}
        </span>
        <span aria-hidden="true" className="text-fg-muted">
          ›
        </span>
      </button>
    </li>
  );
}

function ProjectRows({
  entries,
  onSelect,
}: {
  entries: ProjectListEntry[];
  onSelect: (entry: ProjectListEntry) => void;
}) {
  return (
    <ul aria-label="Projects" className="flex flex-col gap-2">
      {entries.map((entry) => (
        <ProjectRow key={entry.project.id} entry={entry} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function StatusSection({
  title,
  entries,
  emptyText,
  onSelect,
}: {
  title: string;
  entries: ProjectListEntry[];
  emptyText: string;
  onSelect: (entry: ProjectListEntry) => void;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold text-fg-muted">
        {title}
      </h2>
      {entries.length > 0 ? (
        <ProjectRows entries={entries} onSelect={onSelect} />
      ) : (
        <p className={`${card} text-fg-muted`}>{emptyText}</p>
      )}
    </section>
  );
}

function EditProjectSheet({
  entry,
  scale,
  onOpenChange,
}: {
  entry: ProjectListEntry;
  scale: ProjectScale;
  onOpenChange: (open: boolean) => void;
}) {
  const { project } = entry;
  const [name, setName] = useState(project.name);
  const [grade, setGrade] = useState(project.grade);
  const [notes, setNotes] = useState(project.notes ?? "");
  const [otherScale, setOtherScale] = useState<"boulder" | "route">("boulder");
  const gradeScale =
    scale === "route" ? "route" : scale === "other" ? otherScale : "boulder";
  const gradeOptions = GRADE_SCALES[gradeScale].map((value) => ({
    value,
    label: value,
  }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    await updateProject(localDb, project, {
      name: name.trim(),
      grade,
      notes: notes.trim() || null,
    });
    syncSoon();
    onOpenChange(false);
  }

  async function changeStatus(status: "active" | "sent" | "dropped") {
    await updateProject(localDb, project, { status });
    syncSoon();
    onOpenChange(false);
  }

  return (
    <BottomSheet
      title={project.name}
      open
      onOpenChange={onOpenChange}
      description={`${project.grade} · ${SCALE_LABELS[scale]}`}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => void save(event)}
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm text-fg-muted">Name</span>
          <input
            className={`${input} min-h-tap`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {scale === "other" && (
          <ChipGroup
            type="single"
            label="Scale"
            showLabel
            options={SCALE_OPTIONS.filter((option) => option.value !== "other")}
            value={otherScale}
            onValueChange={(value) => {
              if (value === "boulder" || value === "route") {
                setOtherScale(value);
              }
            }}
            modality="climb"
          />
        )}
        <ChipGroup
          type="single"
          label="Grade"
          showLabel
          options={gradeOptions}
          value={
            gradeOptions.some((option) => option.value === grade)
              ? grade
              : undefined
          }
          onValueChange={setGrade}
          modality="climb"
        />
        <label className="flex flex-col gap-1">
          <span className="text-sm text-fg-muted">Notes</span>
          <textarea
            className={`${input} py-2`}
            rows={3}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className={`${buttonBase} min-h-tap ${modalityStyles.climb.fill}`}
          disabled={!name.trim()}
        >
          Save
        </button>
      </form>
      <div className="grid grid-cols-2 gap-2">
        {project.status === "active" ? (
          <button
            type="button"
            className={`${button} min-h-tap`}
            onClick={() => void changeStatus("sent")}
          >
            Mark sent
          </button>
        ) : project.status === "sent" ? (
          <button
            type="button"
            className={`${button} min-h-tap`}
            onClick={() => void changeStatus("active")}
          >
            Mark active
          </button>
        ) : (
          <button
            type="button"
            className={`${button} min-h-tap`}
            onClick={() => void changeStatus("active")}
          >
            Unarchive
          </button>
        )}
        {project.status === "dropped" ? (
          <span />
        ) : (
          <button
            type="button"
            className={`${button} min-h-tap`}
            onClick={() => void changeStatus("dropped")}
          >
            Archive
          </button>
        )}
      </div>
    </BottomSheet>
  );
}

function defaultGroup(groups: ProjectGroup[]) {
  return groups.reduce((best, group) =>
    group.active.length > best.active.length ? group : best,
  );
}

/** Projects across all climbing sessions, split by grade scale and status. */
export function Projects() {
  const query = useCallback(() => readProjects(localDb), []);
  const groups = useLiveQuery<ProjectGroup[] | undefined>(query, undefined);
  const [scale, setScale] = useState<ProjectScale | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (!groups) {
    return (
      <Screen title="Projects">
        <Loading label="Loading climbing projects">
          <Skeleton className="h-20 w-full" />
        </Loading>
      </Screen>
    );
  }

  if (groups.length === 0) {
    return (
      <Screen title="Projects">
        <p className={`${card} text-fg-muted`}>
          No projects yet. Hold a grade in a climb session to start one.
        </p>
      </Screen>
    );
  }

  const group =
    groups.find((item) => item.scale === scale) ?? defaultGroup(groups);
  const selected =
    groups
      .flatMap((item) => [...item.active, ...item.sent, ...item.archived])
      .find((entry) => entry.project.id === selectedId) ?? null;

  return (
    <Screen title="Projects">
      <ChipGroup
        type="single"
        label="Scale"
        showLabel
        options={SCALE_OPTIONS.filter((option) =>
          groups.some((item) => item.scale === option.value),
        )}
        value={group.scale}
        onValueChange={setScale}
      />
      <StatusSection
        title="Active"
        entries={group.active}
        emptyText="No active projects on this scale."
        onSelect={(entry) => setSelectedId(entry.project.id)}
      />
      <StatusSection
        title="Sent"
        entries={group.sent}
        emptyText="No sent projects on this scale."
        onSelect={(entry) => setSelectedId(entry.project.id)}
      />
      <details className={`${card} flex flex-col gap-2`}>
        <summary className="min-h-tap cursor-pointer font-semibold">
          Archived ({group.archived.length})
        </summary>
        {group.archived.length > 0 ? (
          <ProjectRows
            entries={group.archived}
            onSelect={(entry) => setSelectedId(entry.project.id)}
          />
        ) : (
          <p className="text-fg-muted">No archived projects on this scale.</p>
        )}
      </details>
      {selected && (
        <EditProjectSheet
          key={selected.project.id}
          entry={selected}
          scale={group.scale}
          onOpenChange={(open) => {
            if (!open) setSelectedId(null);
          }}
        />
      )}
    </Screen>
  );
}
