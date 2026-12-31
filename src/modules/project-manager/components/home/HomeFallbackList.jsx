// Home on an older backend (GET /pm/home answers 404): today's simple project list from
// GET /pm/dashboard/summary, so the PM still sees their projects.
import { Link, useNavigate } from "react-router-dom";
import Plus from "lucide-react/dist/esm/icons/plus";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { hasNoExpert } from "@/modules/project-manager/lib/pm-home";
import { timeAgo } from "@/modules/project-manager/lib/pm-plain";

export const HomeFallbackList = () => {
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const { data, loading, error, refresh } = useAsyncResource(() => pmApi.getDashboard(authFetch), [authFetch]);
  const projects = Array.isArray(data?.projects) ? data.projects : [];

  if (loading && !data) {
    return (
      <div className="space-y-2" aria-busy="true">
        {[1, 2, 3].map((key) => (
          <div key={key} className="h-16 animate-pulse rounded-2xl bg-muted/60" />
        ))}
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3">
        <p className="text-sm text-foreground">Could not load your projects. {error?.message || ""}</p>
        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => refresh().catch(() => null)}>
          Try again
        </Button>
      </div>
    );
  }

  if (!projects.length) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-3xl border border-border/60 bg-card px-6 py-12 text-center shadow-xs">
        <p className="max-w-md text-sm text-muted-foreground">You have no running projects. Create one, or wait for one to be given to you.</p>
        <Button asChild variant="outline" className="rounded-full">
          <Link to="/project-manager/create-project">
            <Plus className="size-4" aria-hidden="true" />
            Create a project
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <section aria-label="Your projects" className="space-y-3">
      <p className="text-sm text-muted-foreground">Your projects</p>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border/60 bg-card shadow-xs">
        {projects.map((project) => (
          <li key={project.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-foreground">{project.projectName}</p>
                <StatusBadge status={project.status} />
              </div>
              <p className="truncate text-xs text-muted-foreground">
                Client: {project.clientName || "Not known"} ·{" "}
                {hasNoExpert(project) ? "No expert yet" : `Expert: ${project.assignedFreelancer}`} · Last update{" "}
                {timeAgo(project.lastActivityTime) || "not known"}
                {Number(project.unreadMessages) > 0 ? ` · Unread messages: ${project.unreadMessages}` : ""}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 self-start rounded-full sm:self-auto"
              aria-label={`Open ${project.projectName}`}
              onClick={() => navigate(`/project-manager/projects/${project.id}`)}
            >
              Open
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default HomeFallbackList;
