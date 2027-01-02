// PM Home: every project on one screen, stuck ones at the top, who each one waits on, and a
// one-step hand-over to a human PM. Data: GET /pm/home (counts, rows, filters, viewer).
// Filters and the open side panel live in the URL query (?status=&clientId=&expertId=&managerId=&managedBy=&q=&project=).
// On an older backend (404) it shows the simple project list instead.
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import CircleCheckBig from "lucide-react/dist/esm/icons/circle-check-big";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";
import Plus from "lucide-react/dist/esm/icons/plus";
import Search from "lucide-react/dist/esm/icons/search";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { HomeCounts } from "@/modules/project-manager/components/home/HomeCounts";
import { HomeFilters } from "@/modules/project-manager/components/home/HomeFilters";
import { HomeProjectList } from "@/modules/project-manager/components/home/HomeProjectList";
import { HomeMeetingsStrip } from "@/modules/project-manager/components/home/HomeMeetingsStrip";
import { AiPmDecisionsPanel } from "@/modules/project-manager/components/home/AiPmDecisionsPanel";
import { HomeFallbackList } from "@/modules/project-manager/components/home/HomeFallbackList";
import { ProjectSidePanel } from "@/modules/project-manager/components/home/ProjectSidePanel";
import { SafePmWhatsAppPrompt } from "@/modules/project-manager/components/home/SafeParts";
import { AssignPmDialog } from "@/modules/project-manager/components/assign/AssignPmDialog";
import { canAssignPm } from "@/modules/project-manager/lib/pm-assign"; // round 7 (S3)
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { isNotFound, pmHomeApi } from "@/modules/project-manager/services/pm-home-api";
import {
  allClearText,
  filterRowsByStatus,
  homeEmptyState,
  toggleStatusFilter,
} from "@/modules/project-manager/lib/pm-home";
import {
  clearHomeFilters,
  hasHomeFilters,
  hasOtherHomeFilters,
  homeApiParams,
  managedByOptions as toManagedByOptions,
  readHomeFilters,
  toFilterOptions,
  withHomeParams,
} from "@/modules/project-manager/lib/pm-home-filters";

const EMPTY_ICONS = { create: FolderOpen, clear: Search, "show-all": CircleCheckBig };

const HomeEmptyState = ({ empty, onClear, onShowAll }) => {
  const Icon = EMPTY_ICONS[empty.action] || CircleCheckBig;
  return (
    <div className="flex flex-col items-center rounded-3xl border border-border/60 bg-card px-6 py-12 text-center shadow-xs">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <h2 className="mt-4 text-lg font-semibold text-foreground">{empty.title}</h2>
      {empty.text ? <p className="mt-1 max-w-md text-sm text-muted-foreground">{empty.text}</p> : null}
      {empty.action === "create" ? (
        <Button asChild variant="outline" className="mt-5 rounded-full">
          <Link to="/project-manager/create-project">
            <Plus className="size-4" aria-hidden="true" />
            Create a project
          </Link>
        </Button>
      ) : empty.action === "clear" ? (
        <Button type="button" variant="outline" className="mt-5 rounded-full" onClick={onClear}>
          Clear filters
        </Button>
      ) : empty.action === "show-all" ? (
        <Button type="button" variant="outline" className="mt-5 rounded-full" onClick={onShowAll}>
          Show all projects
        </Button>
      ) : null}
    </div>
  );
};

const DashboardPage = () => {
  const { authFetch, user } = useAuth();
  const viewerId = user?.id ? String(user.id) : null;
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readHomeFilters(searchParams), [searchParams]);

  // A count click on Stuck, Late or On track filters on the page; only the other filters reload.
  const apiKey = JSON.stringify(homeApiParams(filters));
  const { data, loading, error, refresh, silentRefresh } = useAsyncResource(
    () => pmHomeApi.getHome(authFetch, JSON.parse(apiKey)),
    [authFetch, apiKey]
  );

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState(null);
  const [panelReload, setPanelReload] = useState(0);

  const updateParams = useCallback(
    (patch) => setSearchParams((current) => withHomeParams(current, patch), { replace: true }),
    [setSearchParams]
  );
  const handleSearch = useCallback((q) => updateParams({ q }), [updateParams]);
  const handleClear = useCallback(
    () => setSearchParams((current) => clearHomeFilters(current), { replace: true }),
    [setSearchParams]
  );
  const openPanel = useCallback((projectId) => updateParams({ project: projectId }), [updateParams]);
  const closePanel = useCallback(() => updateParams({ project: "" }), [updateParams]);

  const notFound = isNotFound(error) && !data;
  const counts = data?.counts || {};
  const isLead = Boolean(data?.viewer?.isLead);
  const allRows = data?.rows;
  const rows = useMemo(() => filterRowsByStatus(allRows, filters.status), [allRows, filters.status]);
  const clientOptions = useMemo(() => toFilterOptions(data?.filters?.clients, "Any client"), [data?.filters?.clients]);
  const expertOptions = useMemo(() => toFilterOptions(data?.filters?.experts, "Any expert"), [data?.filters?.experts]);
  const managerOptions = useMemo(
    () => toFilterOptions(data?.filters?.managers, "Any project manager"),
    [data?.filters?.managers]
  );
  // round 7 (S1): "Managed by": AI, then each project manager who runs a project by hand.
  const managedByOptions = useMemo(() => toManagedByOptions(data?.filters?.managedBy), [data?.filters?.managedBy]);
  const panelRow = useMemo(
    () => (Array.isArray(allRows) ? allRows : []).find((row) => String(row?.projectId ?? "") === filters.project) || null,
    [allRows, filters.project]
  );

  const otherFilters = hasOtherHomeFilters(filters);
  const empty = homeEmptyState({ counts, status: filters.status, hasOtherFilters: otherFilters });
  const allClear = !filters.status && !otherFilters ? allClearText(counts) : "";
  const firstLoad = loading && !data;

  // round 7 (S3): only an admin assigns or changes the PM, so only an admin gets the button.
  const canAssign = canAssignPm(user);
  const openAssign = useCallback((row) => {
    setAssignTarget({
      projectId: String(row?.projectId ?? ""),
      title: String(row?.title || ""),
      managerId: row?.manager?.id ? String(row.manager.id) : "",
    });
    setAssignOpen(true);
  }, []);

  const refreshList = useCallback(() => {
    silentRefresh().catch(() => null);
  }, [silentRefresh]);

  const handleAssigned = useCallback(() => {
    refreshList();
    setPanelReload((value) => value + 1);
  }, [refreshList]);

  return (
    <PmShell title="Home" subtitle="Every project on one screen. Stuck ones are at the top.">
      <TooltipProvider delayDuration={200}>
        <SafePmWhatsAppPrompt />

        {notFound ? (
          <HomeFallbackList />
        ) : (
          <>
            <div className="space-y-3">
              <HomeCounts
                counts={counts}
                active={filters.status}
                loading={firstLoad}
                onToggle={(status) => updateParams({ status: toggleStatusFilter(filters.status, status) })}
              />
              {allClear ? (
                <p className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <CircleCheckBig className="size-4 shrink-0" aria-hidden="true" />
                  {allClear}
                </p>
              ) : null}
            </div>

            <AiPmDecisionsPanel authFetch={authFetch} onChanged={refreshList} />

            <div className="space-y-4">
              <HomeFilters
                filters={filters}
                clientOptions={clientOptions}
                expertOptions={expertOptions}
                managerOptions={managerOptions}
                managedByOptions={managedByOptions}
                showManager={isLead}
                showClear={hasHomeFilters(filters)}
                onSearch={handleSearch}
                onChange={updateParams}
                onClear={handleClear}
              />

              {data ? (
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {rows.length === allRows.length
                    ? `${rows.length} ${rows.length === 1 ? "project" : "projects"}`
                    : `Showing ${rows.length} of ${allRows.length} projects`}
                </p>
              ) : null}

              <section aria-label="Projects">
                {firstLoad ? (
                  <div className="space-y-2" aria-busy="true">
                    {[1, 2, 3, 4].map((key) => (
                      <div key={key} className="h-16 animate-pulse rounded-2xl bg-muted/60" />
                    ))}
                  </div>
                ) : error && !data ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3">
                    <p className="text-sm text-foreground">Could not load your projects. {error?.message || ""}</p>
                    <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => refresh().catch(() => null)}>
                      Try again
                    </Button>
                  </div>
                ) : rows.length === 0 ? (
                  <HomeEmptyState empty={empty} onClear={handleClear} onShowAll={() => updateParams({ status: "" })} />
                ) : (
                  <HomeProjectList
                    rows={rows}
                    viewerId={viewerId}
                    selectedId={filters.project}
                    busy={loading}
                    onOpen={openPanel}
                    onAssign={canAssign ? openAssign : undefined}
                  />
                )}
              </section>
            </div>

            <HomeMeetingsStrip now={Date.now()} />
          </>
        )}

        <ProjectSidePanel
          projectId={notFound ? "" : filters.project}
          row={panelRow}
          viewerId={viewerId}
          reloadSignal={panelReload}
          onClose={closePanel}
          onAssign={canAssign ? () => openAssign(panelRow || { projectId: filters.project }) : undefined}
          onChanged={refreshList}
        />

        <AssignPmDialog
          open={assignOpen}
          onOpenChange={setAssignOpen}
          projectId={assignTarget?.projectId || ""}
          projectTitle={assignTarget?.title || ""}
          currentManagerId={assignTarget?.managerId || ""}
          onAssigned={handleAssigned}
        />
      </TooltipProvider>
    </PmShell>
  );
};

export default DashboardPage;
