// round 7 (S3): the parts the expert page and the client page share: a section card, an empty note,
// the status pill and the project list (status, part, tasks done, end date and who manages it, with the
// same words as the Home line; pm-people-api.js peopleProjectRowView).
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { STATUS_DOT_CLASS } from "@/modules/project-manager/lib/pm-files-display";
import {
  TONE_PILL_CLASS,
  clientPagePath,
  expertPagePath,
  peopleProjectRowView,
  projectPagePath,
} from "@/modules/project-manager/services/pm-people-api";
import { cn } from "@/shared/lib/utils";

export const PEOPLE_LINK_CLASS =
  "break-words font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A client's or expert's name that opens their page (Home lines and the side panel). Plain text when
 * there is no page. The click stays on the link, so it does not also open the Home side panel.
 */
export const PersonPageLink = ({ href, children, className }) =>
  href ? (
    <Link
      to={href}
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "rounded-sm underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      {children}
    </Link>
  ) : (
    <>{children}</>
  );

PersonPageLink.propTypes = { href: PropTypes.string, children: PropTypes.node, className: PropTypes.string };

export const PeopleSection = ({ icon: Icon, title, description, children, className }) => (
  <Card className={cn("min-w-0 space-y-4 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-6", className)}>
    <div className="border-b border-border pb-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
        {Icon ? <Icon className="size-5 shrink-0 text-primary" aria-hidden="true" /> : null}
        {title}
      </h2>
      {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
    </div>
    {children}
  </Card>
);

PeopleSection.propTypes = {
  icon: PropTypes.elementType,
  title: PropTypes.string.isRequired,
  description: PropTypes.string,
  children: PropTypes.node,
  className: PropTypes.string,
};

export const PeopleEmptyNote = ({ text, help }) => (
  <div className="rounded-xl border border-dashed border-border p-5 text-center">
    <p className="text-sm font-semibold text-foreground">{text}</p>
    {help ? <p className="mt-1 text-xs text-muted-foreground">{help}</p> : null}
  </div>
);

PeopleEmptyNote.propTypes = { text: PropTypes.string.isRequired, help: PropTypes.string };

export const ProjectPageLink = ({ id, title }) => (
  <Link to={projectPagePath(id)} className={PEOPLE_LINK_CLASS}>
    {title || "Project"}
  </Link>
);

ProjectPageLink.propTypes = { id: PropTypes.string.isRequired, title: PropTypes.string };

export const StatusPill = ({ label, tone }) => (
  <span
    className={cn(
      "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
      TONE_PILL_CLASS[tone] || TONE_PILL_CLASS.grey
    )}
  >
    <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS[tone] || STATUS_DOT_CLASS.grey)} aria-hidden="true" />
    {label}
  </span>
);

StatusPill.propTypes = { label: PropTypes.string.isRequired, tone: PropTypes.string };

const Fact = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words text-sm font-medium text-foreground">{children}</dd>
  </div>
);

Fact.propTypes = { label: PropTypes.string.isRequired, children: PropTypes.node };

/**
 * The projects of an expert (person = "client": each line names the client) or of a client
 * (person = "expert"). showPart adds the part of the work plan (the expert page).
 */
export const PeopleProjectList = ({ rows, viewerId, person, showPart = false }) => (
  <ul className="space-y-3">
    {rows.map((row) => {
      const view = peopleProjectRowView(row, viewerId);
      const other = person === "client" ? view.client : view.expert;
      return (
        <li key={view.id} className="min-w-0 rounded-xl border border-border bg-background p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ProjectPageLink id={view.id} title={view.title} />
            <StatusPill label={view.status.label} tone={view.status.tone} />
          </div>
          {view.reason ? <p className="mt-1 break-words text-sm text-muted-foreground">{view.reason}</p> : null}
          {view.waiting ? <p className="mt-1 text-sm font-medium text-foreground">{view.waiting}</p> : null}
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
            <Fact label={person === "client" ? "Client" : "Expert"}>
              {other ? (
                <Link
                  to={person === "client" ? clientPagePath(other.id) : expertPagePath(other.id)}
                  className={PEOPLE_LINK_CLASS}
                >
                  {other.name}
                </Link>
              ) : person === "client" ? (
                "Not known"
              ) : (
                "No expert yet"
              )}
            </Fact>
            {showPart ? <Fact label="Part">{view.part}</Fact> : null}
            <Fact label="Tasks done">{view.tasksDone || "Not known"}</Fact>
            <Fact label="End date">{view.endDate}</Fact>
            <Fact label="Managed by">{view.managedBy}</Fact>
          </dl>
        </li>
      );
    })}
  </ul>
);

PeopleProjectList.propTypes = {
  rows: PropTypes.array.isRequired,
  viewerId: PropTypes.string,
  person: PropTypes.oneOf(["client", "expert"]).isRequired,
  showPart: PropTypes.bool,
};
