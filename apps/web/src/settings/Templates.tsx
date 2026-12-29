import { Link } from "react-router";
import { Skeleton } from "../components/Skeleton";
import { liftTemplates } from "../templates/templates";
import { rowButton } from "../ui";
import { useLiveQuery } from "../use-live-query";
import { Section } from "./Sections";

/** The lifting template list, linked from Settings and the Plan screen. */
export function Templates() {
  const templates = useLiveQuery(liftTemplates, null);
  return (
    <Section title="Lifting templates">
      {templates === null ? (
        <Skeleton className="h-24" />
      ) : templates.length === 0 ? (
        <p className="text-sm text-fg-muted">
          The default templates arrive with your first sync.
        </p>
      ) : (
        <ul aria-label="Lifting templates" className="flex flex-col gap-2">
          {templates.map((t) => (
            <li key={t.id}>
              <Link to={`/settings/templates/${t.id}`} className={rowButton}>
                <span>{t.name}</span>
                <span className="text-sm text-fg-muted">
                  {t.slots.length}{" "}
                  {t.slots.length === 1 ? "exercise" : "exercises"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
