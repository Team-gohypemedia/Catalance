// The Home list: one line per project, in the API's order (stuck first, then the longest wait).
// A table from the lg breakpoint; cards below it, so a 390 px phone needs no sideways scroll.
// Clicking a line opens the side panel. "Assign human PM" is an icon button on every line.
// round 7 (S3): the button shows only when the page passes onAssign (an admin), and the client and
// expert names open their pages.
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HealthChip } from "@/modules/project-manager/components/home/HealthChip";
import { homeRowView } from "@/modules/project-manager/lib/pm-home";
import { PersonPageLink } from "@/modules/project-manager/components/people/PeopleParts"; // round 7 (S3)
import { peopleLinksOf } from "@/modules/project-manager/services/pm-people-api"; // round 7 (S3)
import { TONE_PILL_CLASS } from "@/modules/project-manager/services/pm-people-api"; // round 7 (S1)
import { cn } from "@/shared/lib/utils";

// round 7 (S1): the expert is at or over the limit the admin set. Only a warning; nothing is blocked.
export const ExpertLoadChip = ({ load, className }) =>
  load ? (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-xl border px-2 py-0.5 text-left text-[11px] font-medium",
        TONE_PILL_CLASS[load.tone] || TONE_PILL_CLASS.amber,
        className
      )}
      title={load.help}
    >
      <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 whitespace-normal break-words">{load.text}</span>
    </span>
  ) : null;

ExpertLoadChip.propTypes = {
  load: PropTypes.shape({ text: PropTypes.string, tone: PropTypes.string, help: PropTypes.string }),
  className: PropTypes.string,
};

const AssignButton = ({ view, onAssign }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 shrink-0 rounded-full"
        aria-label={`Assign a human PM to ${view.title}`}
        onClick={(event) => {
          event.stopPropagation();
          onAssign();
        }}
      >
        <UserPlus className="size-4" aria-hidden="true" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>Assign human PM</TooltipContent>
  </Tooltip>
);

AssignButton.propTypes = {
  view: PropTypes.object.isRequired,
  onAssign: PropTypes.func.isRequired,
};

const ProjectTitleButton = ({ view, onOpen, className }) => (
  <button
    type="button"
    onClick={(event) => {
      event.stopPropagation();
      onOpen();
    }}
    className={cn(
      "min-w-0 max-w-full truncate rounded-sm text-left text-sm font-semibold text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring",
      className
    )}
    title={view.title}
    aria-label={`Show details for ${view.title}`}
  >
    {view.title}
  </button>
);

ProjectTitleButton.propTypes = {
  view: PropTypes.object.isRequired,
  onOpen: PropTypes.func.isRequired,
  className: PropTypes.string,
};

const WaitingText = ({ view }) =>
  view.waiting ? (
    <>
      <span className="text-foreground">{view.waitingOn}</span>
      <span className="text-muted-foreground"> · {view.daysWaiting}</span>
    </>
  ) : (
    <span className="text-muted-foreground">Not waiting</span>
  );

WaitingText.propTypes = { view: PropTypes.object.isRequired };

const ProjectCard = ({ view, links, selected, onOpen, onAssign }) => (
  <li
    onClick={onOpen}
    className={cn(
      "cursor-pointer rounded-2xl border bg-card p-4 shadow-xs transition-colors hover:bg-muted/30",
      selected ? "border-primary/50 ring-1 ring-primary/30" : "border-border/60"
    )}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 flex-1 space-y-1.5">
        <HealthChip status={view.status} />
        <ProjectTitleButton view={view} onOpen={onOpen} className="block" />
        {view.reason ? <p className="line-clamp-2 text-xs text-muted-foreground">{view.reason}</p> : null}
      </div>
      {onAssign ? <AssignButton view={view} onAssign={onAssign} /> : null}
    </div>
    <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
      <dt className="text-muted-foreground">Client</dt>
      <dd className="truncate text-foreground"><PersonPageLink href={links?.client}>{view.client}</PersonPageLink></dd>
      <dt className="text-muted-foreground">Expert</dt>
      <dd className={cn("truncate", view.hasExpert ? "text-foreground" : "text-amber-700 dark:text-amber-400")}>
        <PersonPageLink href={links?.expert}>{view.expert}</PersonPageLink>
        <ExpertLoadChip load={view.expertLoad} className="mt-1 flex w-fit" />
      </dd>
      <dt className="text-muted-foreground">Waiting on</dt>
      <dd className="truncate"><WaitingText view={view} /></dd>
      <dt className="text-muted-foreground">Tasks done</dt>
      <dd className="truncate text-foreground">
        {view.tasksDone}
        {view.lateTasks ? <span className="text-amber-700 dark:text-amber-400"> · {view.lateTasks} late</span> : null}
      </dd>
      <dt className="text-muted-foreground">End date</dt>
      <dd className="truncate text-foreground">{view.endDate}</dd>
      <dt className="text-muted-foreground">Managed by</dt>
      <dd className="truncate text-foreground">{view.managedBy}</dd>
    </dl>
    {view.unread ? <p className="mt-2 text-xs font-medium text-primary">{view.unread}</p> : null}
  </li>
);

ProjectCard.propTypes = {
  view: PropTypes.object.isRequired,
  links: PropTypes.object,
  selected: PropTypes.bool,
  onOpen: PropTypes.func.isRequired,
  onAssign: PropTypes.func,
};

const ProjectTableRow = ({ view, links, selected, onOpen, onAssign }) => (
  <tr
    onClick={onOpen}
    className={cn("cursor-pointer align-top transition-colors hover:bg-muted/30", selected && "bg-primary/5")}
  >
    <td className="px-4 py-3">
      <HealthChip status={view.status} />
    </td>
    <td className="max-w-[22rem] px-4 py-3">
      <ProjectTitleButton view={view} onOpen={onOpen} className="block" />
      {view.reason ? (
        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" title={view.reason}>{view.reason}</p>
      ) : null}
      {view.unread ? <p className="mt-0.5 text-xs font-medium text-primary">{view.unread}</p> : null}
    </td>
    <td className="max-w-[12rem] px-4 py-3 text-sm">
      <p className="truncate text-foreground" title={view.client}>
        <PersonPageLink href={links?.client}>{view.client}</PersonPageLink>
      </p>
      <p className={cn("truncate text-xs", view.hasExpert ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")} title={view.expert}>
        <PersonPageLink href={links?.expert}>{view.expert}</PersonPageLink>
      </p>
      <ExpertLoadChip load={view.expertLoad} className="mt-1" />
    </td>
    <td className="whitespace-nowrap px-4 py-3 text-sm"><WaitingText view={view} /></td>
    <td className="whitespace-nowrap px-4 py-3 text-sm text-foreground">
      {view.tasksDone}
      {view.lateTasks ? <p className="text-xs text-amber-700 dark:text-amber-400">{view.lateTasks} late</p> : null}
    </td>
    <td className="whitespace-nowrap px-4 py-3 text-sm text-foreground">{view.endDate}</td>
    <td className="max-w-[10rem] truncate px-4 py-3 text-sm text-foreground" title={view.managedBy}>{view.managedBy}</td>
    {onAssign ? (
      <td className="px-2 py-2 text-right">
        <AssignButton view={view} onAssign={onAssign} />
      </td>
    ) : null}
  </tr>
);

ProjectTableRow.propTypes = ProjectCard.propTypes;

export const HomeProjectList = ({ rows, viewerId, selectedId, busy, onOpen, onAssign }) => {
  const views = rows.map((row) => ({ row, view: homeRowView(row, viewerId) }));

  return (
    <div aria-busy={busy || undefined} className={cn("transition-opacity", busy && "opacity-60")}>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden" aria-label="Projects">
        {views.map(({ row, view }) => (
          <ProjectCard
            key={view.id}
            view={view}
            links={peopleLinksOf(row)}
            selected={selectedId === view.id}
            onOpen={() => onOpen(view.id)}
            onAssign={onAssign ? () => onAssign(row) : undefined}
          />
        ))}
      </ul>

      <div className="hidden overflow-hidden rounded-3xl border border-border/60 bg-card shadow-xs lg:block">
        <table className="w-full text-left">
          <caption className="sr-only">Projects, stuck ones first</caption>
          <thead className="border-b border-border/60 bg-muted/40 text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Project</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Client and expert</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Waiting on</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Tasks done</th>
              <th scope="col" className="px-4 py-2.5 font-medium">End date</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Managed by</th>
              {onAssign ? (
                <th scope="col" className="px-2 py-2.5"><span className="sr-only">Assign human PM</span></th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {views.map(({ row, view }) => (
              <ProjectTableRow
                key={view.id}
                view={view}
                links={peopleLinksOf(row)}
                selected={selectedId === view.id}
                onOpen={() => onOpen(view.id)}
                onAssign={onAssign ? () => onAssign(row) : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

HomeProjectList.propTypes = {
  rows: PropTypes.array.isRequired,
  viewerId: PropTypes.string,
  selectedId: PropTypes.string,
  busy: PropTypes.bool,
  onOpen: PropTypes.func.isRequired,
  onAssign: PropTypes.func, // round 7 (S3): only for an admin
};

export default HomeProjectList;
