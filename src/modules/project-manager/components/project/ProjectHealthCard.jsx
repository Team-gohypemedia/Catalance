// "Where the project stands", from the shared project health (GET /pm/projects/:id/health): its
// status (stuck, late, on track), who the work waits on and why, and the open issues. The PM project
// page and the AI project manager page both show it, so they name the same person.
import PropTypes from "prop-types";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import {
  healthBadge,
  openIssuesBreakdown,
  silentText,
  waitingOnWho,
  waitingSinceText,
} from "@/modules/project-manager/services/pm-project-health-api";
import { cn } from "@/shared/lib/utils";

export function ProjectHealthCard({ health, names = {}, showOpenIssues = true, className = "" }) {
  if (!health) return null;
  const badge = healthBadge(health);
  const since = waitingSinceText(health);
  const silent = silentText(health);
  const waiting = health.waitingOn !== "NONE";

  return (
    <section
      aria-labelledby="pm-health-title"
      className={cn("rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5", className)}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="pm-health-title" className="text-sm font-semibold text-foreground">
          Where the project stands
        </h3>
        <StatusBadge {...badge} />
      </div>
      <div className={cn("grid gap-4", showOpenIssues ? "sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "")}>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">Waiting on</p>
          <p className="mt-0.5 text-base font-semibold text-foreground break-words">{waitingOnWho(health.waitingOn, names)}</p>
          {health.reason ? <p className="mt-1 text-sm text-muted-foreground break-words">{health.reason}</p> : null}
          {waiting && since ? <p className="mt-1 text-xs text-muted-foreground">{since}</p> : null}
          {silent ? <p className="mt-1 text-xs font-medium text-rose-700 dark:text-rose-400">{silent}</p> : null}
        </div>
        {showOpenIssues ? (
          <div className="min-w-0 border-t border-border/60 pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
            <p className="text-xs font-medium text-muted-foreground">Open issues</p>
            <p className="mt-0.5 text-base font-semibold tabular-nums text-foreground">{health.openIssues.total}</p>
            <p className="mt-1 text-sm text-muted-foreground">{openIssuesBreakdown(health.openIssues)}</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

ProjectHealthCard.propTypes = {
  health: PropTypes.shape({
    status: PropTypes.string,
    reason: PropTypes.string,
    waitingOn: PropTypes.string,
    waitingSince: PropTypes.string,
    daysWaiting: PropTypes.number,
    openIssues: PropTypes.shape({ disputes: PropTypes.number, decisions: PropTypes.number, total: PropTypes.number }),
    silent: PropTypes.object,
  }),
  names: PropTypes.shape({ client: PropTypes.string, expert: PropTypes.string, manager: PropTypes.string }),
  showOpenIssues: PropTypes.bool,
  className: PropTypes.string,
};

export default ProjectHealthCard;
