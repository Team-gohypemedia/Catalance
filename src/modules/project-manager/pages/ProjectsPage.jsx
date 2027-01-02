import React, { useEffect, useMemo, useState, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Search from "lucide-react/dist/esm/icons/search";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import X from "lucide-react/dist/esm/icons/x";
import LayoutGrid from "lucide-react/dist/esm/icons/layout-grid";
import List from "lucide-react/dist/esm/icons/list";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import History from "lucide-react/dist/esm/icons/history";
import CircleCheckBig from "lucide-react/dist/esm/icons/circle-check-big";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";

import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { HealthChip } from "@/modules/project-manager/components/home/HealthChip";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { pmAssignApi } from "@/modules/project-manager/services/pm-assign-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterProjectRows, matchesSyncFilter } from "@/shared/lib/pm-workspace";
import { formatRupees, timeAgo } from "@/modules/project-manager/lib/pm-plain";
import { isAdminUser } from "@/modules/project-manager/lib/pm-assign";
import {
  PROJECT_HEALTH_OPTIONS,
  clientFilterOptions,
  expertFilterOptions,
  expertSelectValue,
  managerFilterOptions,
  matchesProjectFilters,
  parseExpertSelectValue,
  projectHealthFields,
  waitsForDecision, // round 7 (S1)
} from "@/modules/project-manager/lib/pm-projects-list";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/shared/lib/utils";

const NO_EXPERT = "Unassigned";

const toTaskKeySet = (value) => {
  if (Array.isArray(value)) {
    return new Set(value.map((item) => String(item || "").trim()).filter(Boolean));
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((item) => String(item || "").trim()).filter(Boolean));
      }
    } catch {
      return new Set();
    }
  }

  return new Set();
};

const hasPhaseOneProgress = (project) => {
  const completedTasks = toTaskKeySet(project?.completedTasks);
  if (completedTasks.size > 0) return true;

  const approvedPhases = new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item?.phase))
      .filter(Number.isFinite)
  );

  return approvedPhases.has(2) || approvedPhases.has(3) || approvedPhases.has(4);
};

// The same words as the server's mapAssignedProjectStatus (pm.controller.js), used when a row
// comes without displayStatus.
const deriveProjectStatus = (project) => {
  const hasIssue = Array.isArray(project?.disputes)
    ? project.disputes.some((item) => String(item.status || "").toUpperCase() !== "RESOLVED")
    : false;
  if (hasIssue) return "Issue Raised";

  if (project?.displayStatus) return project.displayStatus;

  const rawStatus = String(project?.status || "").toUpperCase();
  if (rawStatus === "COMPLETED") return "Completed";
  if (rawStatus === "PAUSED") return "Paused";
  if (rawStatus === "CANCELLED") return "Cancelled";
  if (rawStatus === "DRAFT") return "Proposal";

  const approvedPhases = new Set(
    (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
      .map((item) => Number(item?.phase))
      .filter(Number.isFinite)
  );
  const completedPhases = [
    hasPhaseOneProgress(project),
    approvedPhases.has(2),
    approvedPhases.has(3),
    approvedPhases.has(4),
  ].filter(Boolean).length;

  if (completedPhases >= 4) return "Completed";
  if (rawStatus === "IN_PROGRESS" || completedPhases > 0) return "In Progress";
  return "Started";
};

const RUNNING_STATUSES = new Set(["Started", "In Progress"]);
const PAST_STATUSES = new Set(["Completed", "Cancelled"]);

// Filter values stay the server's display strings, so old links (?status=Completed) keep working.
const STATUS_OPTIONS = [
  { value: "ALL", label: "All statuses" },
  { value: "Started", label: "Getting started" },
  { value: "In Progress", label: "Work in progress" },
  { value: "Paused", label: "Paused" },
  { value: "Issue Raised", label: "Issue raised" },
  { value: "Completed", label: "Finished" },
  { value: "Proposal", label: "Draft" },
];

const EXPERT_OPTIONS = [
  { value: "ALL", label: "Any expert" },
  { value: "ASSIGNED", label: "Has an expert" },
  { value: "UNASSIGNED", label: "No expert yet" },
];

const UPDATE_OPTIONS = [
  { value: "ALL", label: "Any time" },
  { value: "LAST_7_DAYS", label: "In the last 7 days" },
  { value: "LAST_30_DAYS", label: "In the last 30 days" },
];

const TABS = [
  { key: "ACTIVE", label: "Running" },
  // round 7 (S1): the same projects as Home's "Projects waiting for a decision" (the URL value stays ISSUES).
  { key: "ISSUES", label: "Waiting for a decision" },
  { key: "ALL", label: "All" },
];

const pick = (options, value) => (options.some((option) => option.value === value) ? value : "ALL");

const normalizePresetFilter = (value) => {
  const normalized = String(value || "").trim().toUpperCase();
  return normalized === "ACTIVE" || normalized === "ISSUES" ? normalized : "ALL";
};

const mapProjectRow = (project) => {
  const proposalRows = Array.isArray(project?.proposals) ? project.proposals : [];
  const expertProposal =
    proposalRows.find(
      (proposal) =>
        String(proposal?.status || "").toUpperCase() === "ACCEPTED" &&
        proposal?.freelancer
    ) ||
    proposalRows.find(
      (proposal) =>
        String(proposal?.status || "").toUpperCase() === "REPLACED" &&
        proposal?.freelancer
    ) ||
    proposalRows.find((proposal) => proposal?.freelancer);
  const freelancer = expertProposal?.freelancer;

  return {
    id: project.id,
    title: project.title,
    clientId: project?.ownerId || project?.owner?.id || null,
    clientName: project?.owner?.fullName || "Not known",
    expertId: freelancer ? expertProposal?.freelancerId || freelancer?.id || null : null,
    freelancerName: freelancer?.fullName || NO_EXPERT,
    managerId: project?.managerId || project?.manager?.id || null,
    status: deriveProjectStatus(project),
    budget: Number(project?.budget || 0),
    updatedAt: project?.updatedAt || project?.createdAt,
    // health and openIssues come with each GET /pm/projects row.
    ...projectHealthFields(project),
  };
};

const hasExpert = (row) => row.freelancerName !== NO_EXPERT;

const ProjectGridCard = ({ row, onOpen }) => (
  <article
    onClick={() => onOpen(row.id)}
    className="group flex w-full cursor-pointer flex-col justify-between gap-5 rounded-3xl border border-border bg-card p-5 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md sm:p-6"
  >
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={row.status} />
        {row.healthStatus ? <HealthChip status={row.healthStatus} /> : null}
      </div>
      <h3 className="truncate text-lg font-semibold text-foreground transition-colors group-hover:text-primary" title={row.title}>
        {row.title}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Client</dt>
        <dd className="truncate font-medium text-foreground">{row.clientName}</dd>
        <dt className="text-muted-foreground">Expert</dt>
        <dd className={cn("truncate font-medium", hasExpert(row) ? "text-foreground" : "text-amber-700 dark:text-amber-400")}>
          {hasExpert(row) ? row.freelancerName : "No expert yet"}
        </dd>
        <dt className="text-muted-foreground">Price</dt>
        <dd className="truncate font-medium text-foreground">{formatRupees(row.budget)}</dd>
      </dl>
    </div>
    <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-4">
      <p className="truncate text-xs text-muted-foreground">Last update {timeAgo(row.updatedAt) || "not known"}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0 rounded-full"
        aria-label={`Open ${row.title}`}
        onClick={(event) => {
          event.stopPropagation();
          onOpen(row.id);
        }}
      >
        Open
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  </article>
);

const ProjectListRow = ({ row, onOpen }) => (
  <li className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between">
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <p className="truncate text-sm font-semibold text-foreground" title={row.title}>{row.title}</p>
        <StatusBadge status={row.status} />
        {row.healthStatus ? <HealthChip status={row.healthStatus} /> : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Client: <span className="text-foreground">{row.clientName}</span> ·{" "}
        {hasExpert(row) ? (
          <>Expert: <span className="text-foreground">{row.freelancerName}</span></>
        ) : (
          <span className="text-amber-700 dark:text-amber-400">No expert yet</span>
        )}{" "}
        · Price <span className="text-foreground">{formatRupees(row.budget)}</span> · Last update{" "}
        {timeAgo(row.updatedAt) || "not known"}
      </p>
    </div>
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 self-start rounded-full md:self-auto"
      aria-label={`Open ${row.title}`}
      onClick={() => onOpen(row.id)}
    >
      Open
    </Button>
  </li>
);

const ProjectSkeleton = () => (
  <div className="space-y-4 rounded-3xl border border-border bg-card p-5 sm:p-6">
    <Skeleton className="h-6 w-28 rounded-full" />
    <Skeleton className="h-6 w-3/4 rounded-md" />
    <Skeleton className="h-16 w-full rounded-xl" />
    <Skeleton className="h-9 w-full rounded-full" />
  </div>
);

const FilterSelect = ({ id, label, value, options, onChange }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
      {label}
    </label>
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full min-w-40 cursor-pointer appearance-none rounded-full border border-border bg-card pl-4 pr-9 text-sm text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
    </div>
  </div>
);

const EmptyState = ({ icon: Icon, title, text, action }) => (
  <div className="my-2 flex flex-col items-center rounded-3xl border border-border bg-card px-6 py-12 text-center">
    <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Icon className="size-6" aria-hidden="true" />
    </div>
    <h2 className="mt-4 text-lg font-semibold text-foreground">{title}</h2>
    {text ? <p className="mt-1 max-w-md text-sm text-muted-foreground">{text}</p> : null}
    {action ? <div className="mt-5">{action}</div> : null}
  </div>
);

const ProjectsPage = () => {
  const { authFetch, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // The lead PM is an admin: they see every project and can filter by project manager.
  const isLead = isAdminUser(user);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [assignmentFilter, setAssignmentFilter] = useState("ALL");
  const [presetFilter, setPresetFilter] = useState("ALL");
  const [syncFilter, setSyncFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");
  const [viewMode, setViewMode] = useState("grid");

  const { data, loading, error, refresh } = useAsyncResource(
    () => pmApi.getProjects(authFetch),
    [authFetch]
  );

  // GET /pm/projects rows carry health and openIssues. The PM names for the lead's filter come from
  // GET /pm/managers (only loaded for the lead).
  const { data: managers } = useAsyncResource(
    () => (isLead ? pmAssignApi.listManagers(authFetch).catch(() => []) : Promise.resolve([])),
    [authFetch, isLead]
  );

  const rows = useMemo(
    () => (Array.isArray(data) ? data : []).map((project) => mapProjectRow(project)),
    [data]
  );

  // Read straight from the URL: client, one expert, project manager (lead only) and health.
  const clientFilter = searchParams.get("clientId") || "";
  const expertIdFilter = searchParams.get("expertId") || "";
  const managerFilter = isLead ? searchParams.get("managerId") || "" : "";
  const healthFilter = pick(PROJECT_HEALTH_OPTIONS, String(searchParams.get("health") || "").toUpperCase());
  const hasHealth = rows.some((row) => row.healthStatus);

  const clientOptions = useMemo(() => clientFilterOptions(rows), [rows]);
  const expertOptions = useMemo(
    () => [
      ...EXPERT_OPTIONS,
      ...expertFilterOptions(rows).map((option) => ({ value: expertSelectValue({ expertId: option.value }), label: option.label })),
    ],
    [rows]
  );
  const managerOptions = useMemo(() => managerFilterOptions(managers, rows), [managers, rows]);

  useEffect(() => {
    setStatusFilter(pick(STATUS_OPTIONS, searchParams.get("status")));
    setAssignmentFilter(pick(EXPERT_OPTIONS, searchParams.get("assignment")));
    setPresetFilter(normalizePresetFilter(searchParams.get("preset")));
    setSyncFilter(pick(UPDATE_OPTIONS, searchParams.get("sync")));
  }, [searchParams]);

  // Past projects: the history link (?status=Completed) on the All tab. It lists finished and
  // cancelled projects; the Expert and Last update filters still narrow it.
  const isPastProjectsView = statusFilter === "Completed" && presetFilter === "ALL";

  // GET /pm/projects returns every project of this PM, so search and filters run here.
  const filteredRows = useMemo(
    () =>
      filterProjectRows(rows, searchQuery).filter((row) => {
        if (presetFilter === "ACTIVE" && !RUNNING_STATUSES.has(row.status)) return false;
        // round 7 (S1): the same meaning as Home: at least one open AI decision.
        if (presetFilter === "ISSUES" && !waitsForDecision(row)) return false;
        if (isPastProjectsView) {
          if (!PAST_STATUSES.has(row.status)) return false;
        } else if (statusFilter !== "ALL" && row.status !== statusFilter) {
          return false;
        }

        if (assignmentFilter === "ASSIGNED" && !hasExpert(row)) return false;
        if (assignmentFilter === "UNASSIGNED" && hasExpert(row)) return false;

        if (!matchesSyncFilter(row.updatedAt, syncFilter)) return false;

        if (
          !matchesProjectFilters(row, {
            clientId: clientFilter,
            expertId: expertIdFilter,
            managerId: managerFilter,
            health: healthFilter,
          })
        ) {
          return false;
        }

        return true;
      }),
    [
      rows,
      searchQuery,
      presetFilter,
      statusFilter,
      assignmentFilter,
      syncFilter,
      isPastProjectsView,
      clientFilter,
      expertIdFilter,
      managerFilter,
      healthFilter,
    ]
  );

  const tabCounts = useMemo(
    () => ({
      ACTIVE: rows.filter((row) => RUNNING_STATUSES.has(row.status)).length,
      ISSUES: rows.filter(waitsForDecision).length,
      ALL: rows.length,
    }),
    [rows]
  );

  const hasSearch = searchQuery.trim().length > 0;
  // Filters on top of the tab (or on top of Past projects, whose status is the view itself).
  const hasFilters =
    hasSearch ||
    assignmentFilter !== "ALL" ||
    syncFilter !== "ALL" ||
    Boolean(clientFilter || expertIdFilter || managerFilter) ||
    healthFilter !== "ALL" ||
    (!isPastProjectsView && statusFilter !== "ALL");

  // Clears the filters and the search but keeps the tab (or Past projects) the PM is on.
  const handleClearFilters = useCallback(() => {
    setAssignmentFilter("ALL");
    setSyncFilter("ALL");
    setSearchQuery("");
    if (!isPastProjectsView) setStatusFilter("ALL");
    setSearchParams(() => {
      const next = new URLSearchParams();
      if (presetFilter !== "ALL") next.set("preset", presetFilter.toLowerCase());
      if (isPastProjectsView) next.set("status", "Completed");
      return next;
    });
  }, [isPastProjectsView, presetFilter, setSearchParams]);

  const updateParam = useCallback(
    (key, value) => {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (!value || value === "ALL") next.delete(key);
        else next.set(key, value);
        return next;
      });
    },
    [setSearchParams]
  );

  // The Expert select sets either ?assignment= (has an expert / no expert yet) or ?expertId= (one expert).
  const handleExpertChange = useCallback(
    (value) => {
      const { assignment, expertId } = parseExpertSelectValue(value);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (assignment) next.set("assignment", assignment);
        else next.delete("assignment");
        if (expertId) next.set("expertId", expertId);
        else next.delete("expertId");
        return next;
      });
    },
    [setSearchParams]
  );

  const handleSelectTab = useCallback(
    (key) => {
      setPresetFilter(key);
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (key === "ALL") next.delete("preset");
        else next.set("preset", key.toLowerCase());
        // Leaving Past projects: the tabs show every status again.
        if (next.get("status") === "Completed" && key !== "ALL") next.delete("status");
        return next;
      });
    },
    [setSearchParams]
  );

  const handleOpenProject = useCallback((id) => {
    navigate(`/project-manager/projects/${id}`);
  }, [navigate]);

  const outlineButton = "rounded-full";

  const renderEmpty = () => {
    if (rows.length === 0) {
      return (
        <EmptyState
          icon={FolderOpen}
          title="No projects yet"
          text="When a project is given to you, or you create one, it shows up here."
          action={
            <Button asChild variant="outline" className={outlineButton}>
              <Link to="/project-manager/create-project">Create a project</Link>
            </Button>
          }
        />
      );
    }
    if (hasFilters) {
      return (
        <EmptyState
          icon={Search}
          title="No projects match these filters"
          text={hasSearch ? `Nothing matches "${searchQuery.trim()}" with the filters you picked.` : "Try a different status, client, expert or date."}
          action={
            <Button type="button" variant="outline" className={outlineButton} onClick={handleClearFilters}>
              Clear filters
            </Button>
          }
        />
      );
    }
    if (isPastProjectsView) {
      return (
        <EmptyState
          icon={History}
          title="No past projects yet"
          text="A project shows up here once it is finished."
          action={
            <Button asChild variant="outline" className={outlineButton}>
              <Link to="/project-manager/projects?preset=active">See running projects</Link>
            </Button>
          }
        />
      );
    }
    if (presetFilter === "ISSUES") {
      return (
        <EmptyState
          icon={CircleCheckBig}
          title="No project is waiting for a decision."
          text="A project shows up here when the AI project manager asks you to decide something. Stuck projects: use the health filter."
          action={
            <Button type="button" variant="outline" className={outlineButton} onClick={() => handleSelectTab("ACTIVE")}>
              See running projects
            </Button>
          }
        />
      );
    }
    if (presetFilter === "ACTIVE") {
      return (
        <EmptyState
          icon={FolderOpen}
          title="No projects are running right now"
          text="Finished, paused and draft projects are under All."
          action={
            <Button type="button" variant="outline" className={outlineButton} onClick={() => handleSelectTab("ALL")}>
              See all projects
            </Button>
          }
        />
      );
    }
    return <EmptyState icon={FolderOpen} title="No projects to show" />;
  };

  return (
    <PmShell
      title={isPastProjectsView ? "Past projects" : "Projects"}
      subtitle={
        isPastProjectsView
          ? "Finished and cancelled projects."
          : "Every project you manage. Click one to see what to do next."
      }
    >
      <section className="space-y-5" aria-label="Find a project">
        {isPastProjectsView ? (
          <Button asChild variant="ghost" size="sm" className="rounded-full">
            <Link to="/project-manager/projects?preset=active">
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to running projects
            </Link>
          </Button>
        ) : (
          <div role="tablist" aria-label="Which projects" className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-border bg-muted/60 p-1">
            {TABS.map((tab) => {
              const active = presetFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectTab(tab.key)}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.label}
                  <span
                    className={cn(
                      "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs",
                      tab.key === "ISSUES" && tabCounts.ISSUES > 0
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {loading && !data ? "–" : tabCounts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] lg:flex lg:flex-1 lg:flex-wrap lg:items-end">
            <div className="flex min-w-0 flex-col gap-1 lg:w-80">
              <label htmlFor="project-search" className="text-xs font-medium text-muted-foreground">
                Search
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="project-search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Project, client or expert"
                  className="h-10 rounded-full border-border bg-card pl-10 pr-10 text-sm"
                />
                {hasSearch ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="Clear search"
                    title="Clear search"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
            {!isPastProjectsView ? (
              <FilterSelect
                id="project-status-filter"
                label="Status"
                value={statusFilter}
                options={STATUS_OPTIONS}
                onChange={(value) => updateParam("status", value)}
              />
            ) : null}
            {hasHealth ? (
              <FilterSelect
                id="project-health-filter"
                label="Health"
                value={healthFilter}
                options={PROJECT_HEALTH_OPTIONS}
                onChange={(value) => updateParam("health", value)}
              />
            ) : null}
            <FilterSelect
              id="project-client-filter"
              label="Client"
              value={clientFilter}
              options={clientOptions}
              onChange={(value) => updateParam("clientId", value)}
            />
            <FilterSelect
              id="project-expert-filter"
              label="Expert"
              value={expertSelectValue({ assignment: assignmentFilter, expertId: expertIdFilter })}
              options={expertOptions}
              onChange={handleExpertChange}
            />
            {isLead ? (
              <FilterSelect
                id="project-manager-filter"
                label="Project manager"
                value={managerFilter}
                options={managerOptions}
                onChange={(value) => updateParam("managerId", value)}
              />
            ) : null}
            <FilterSelect
              id="project-update-filter"
              label="Last update"
              value={syncFilter}
              options={UPDATE_OPTIONS}
              onChange={(value) => updateParam("sync", value)}
            />
            {hasFilters ? (
              <Button type="button" variant="ghost" className="h-10 self-end rounded-full" onClick={handleClearFilters}>
                <X className="size-4" aria-hidden="true" />
                Clear filters
              </Button>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-3 lg:justify-end">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {loading && !data
                ? "Loading projects…"
                : filteredRows.length === rows.length
                  ? `${rows.length} ${rows.length === 1 ? "project" : "projects"}`
                  : `Showing ${filteredRows.length} of ${rows.length}`}
            </p>
            <div className="flex items-center rounded-full border border-border bg-card p-1" role="group" aria-label="How to show projects">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Card view"
                aria-pressed={viewMode === "grid"}
                title="Card view"
                className={cn(
                  "flex size-8 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  viewMode === "grid" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <LayoutGrid className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                aria-pressed={viewMode === "list"}
                title="List view"
                className={cn(
                  "flex size-8 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  viewMode === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <List className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Projects">
        {loading && !data ? (
          <div className={cn(viewMode === "grid" ? "grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3" : "space-y-3")}>
            {Array.from({ length: 6 }).map((_, index) => (
              <ProjectSkeleton key={index} />
            ))}
          </div>
        ) : error && !Array.isArray(data) ? (
          <div className="my-2 rounded-3xl border border-destructive/20 bg-destructive/5 p-10 text-center">
            <h2 className="text-lg font-semibold text-foreground">Could not load your projects</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{error?.message || "Please try again."}</p>
            <Button variant="outline" onClick={() => refresh().catch(() => null)} className="mt-5 rounded-full">
              Try again
            </Button>
          </div>
        ) : filteredRows.length === 0 ? (
          renderEmpty()
        ) : viewMode === "grid" ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {filteredRows.map((row) => (
              <ProjectGridCard key={row.id} row={row} onOpen={handleOpenProject} />
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card shadow-xs">
            {filteredRows.map((row) => (
              <ProjectListRow key={row.id} row={row} onOpen={handleOpenProject} />
            ))}
          </ul>
        )}
      </section>
    </PmShell>
  );
};

export default ProjectsPage;
