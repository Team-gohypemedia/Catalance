import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { retryOneDelivery } from "@/modules/project-manager/services/ai-pm-retry";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import RotateCw from "lucide-react/dist/esm/icons/rotate-cw";
import List from "lucide-react/dist/esm/icons/list";
import Loader from "@/components/common/Loader";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, formatDateTime, OUTBOX_KIND_LABELS, OUTBOX_STATUS_LABELS, TO_ROLE_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

// WS-A: on the AI PM list page. A red banner when AI PM messages did not fully go out in the last
// 7 days (FAILED or PARTIAL, any role), with "Retry all", and the failed delivery log in a side panel
// (also opened with ?log=failed): time, project, to whom, channels, the reasons in plain words, Retry.
// Admins see every project, project managers their own (the server decides).
// Round 3: alerts to a project manager about one project go out together as one message, so one
// message can show here as several alerts; a missing WhatsApp number gets a line on how to fix it.

const BANNER_DAYS = 7;
const ALL = "__all__";
const CHANNEL_WORDS = { WHATSAPP: "WhatsApp", EMAIL: "Email", CHAT: "Project chat" };

const STATUS_STYLES = {
  FAILED: "bg-rose-100 text-rose-700 border-rose-300",
  PARTIAL: "bg-amber-100 text-amber-800 border-amber-300",
};

const toWord = (row) => {
  const role = row.toRole === "PM" ? "Project manager" : TO_ROLE_LABELS[row.toRole] || row.toRole;
  return row.toName ? `${role}: ${row.toName}` : role;
};

/** One failed message with its reasons and a Retry button (used here and on the project page). */
export const FailedDeliveryRow = ({ row, onRetry, busy, showProject = true }) => (
  <li className="space-y-2 rounded-2xl border border-border/60 bg-card p-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-semibold text-foreground">
          {OUTBOX_KIND_LABELS[row.kind] || row.kind} to {toWord(row)}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatDateTime(row.createdAt)}
          {showProject && row.projectTitle ? (
            <>
              {" · "}
              <Link to={`/project-manager/ai-pm/${row.projectId}`} className="font-medium text-primary hover:underline">
                {row.projectTitle}
              </Link>
            </>
          ) : null}
          {Array.isArray(row.channels) && row.channels.length ? ` · ${row.channels.map((channel) => CHANNEL_WORDS[channel] || channel).join(", ")}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant="outline" className={STATUS_STYLES[row.status] || ""}>
          {OUTBOX_STATUS_LABELS[row.status] || row.status}
        </Badge>
        <Button size="sm" variant="outline" className="h-8 rounded-full px-3 text-xs" disabled={busy} onClick={() => onRetry(row)}>
          <RotateCw className="mr-1 h-3.5 w-3.5" />
          Retry
        </Button>
      </div>
    </div>
    {Array.isArray(row.deliveries) && row.deliveries.length ? (
      <div className="flex flex-wrap gap-1.5">
        {row.deliveries.map((delivery, index) => (
          <span
            key={`${delivery.channel}-${delivery.to || index}`}
            className={`rounded-full border px-2 py-0.5 text-[11px] ${delivery.ok ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-rose-300 bg-rose-50 text-rose-700"}`}
          >
            {CHANNEL_WORDS[delivery.channel] || delivery.channel} {delivery.ok ? "reached" : "failed"}
            {delivery.name || delivery.to ? `: ${[delivery.name, delivery.to].filter(Boolean).join(" ")}` : ""}
            {delivery.team ? " (team)" : ""}
          </span>
        ))}
      </div>
    ) : null}
    {Array.isArray(row.reasons) && row.reasons.length ? (
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-rose-700">
        {row.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    ) : null}
  </li>
);

const NO_PROJECTS = [];

export const AiPmAlertsPanel = ({ authFetch, projects = NO_PROJECTS, onChanged }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const open = searchParams.get("log") === "failed";
  const setOpen = (next) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("log", "failed");
    else params.delete("log");
    setSearchParams(params, { replace: true });
  };

  // Reloaded with the project list (the page's Refresh).
  const banner = useAsyncResource(() => aiPmApi.listFailedDeliveries(authFetch, { days: BANNER_DAYS, limit: 20 }), [authFetch, projects]);
  const [filters, setFilters] = useState({ role: ALL, status: ALL, projectId: ALL });
  const log = useAsyncResource(
    () =>
      open
        ? aiPmApi.listFailedDeliveries(authFetch, {
            role: filters.role === ALL ? undefined : filters.role,
            status: filters.status === ALL ? undefined : filters.status,
            projectId: filters.projectId === ALL ? undefined : filters.projectId,
            limit: 200,
          })
        : Promise.resolve(null),
    [authFetch, open, filters.role, filters.status, filters.projectId]
  );
  const [busy, setBusy] = useState(false);

  const bannerRows = useMemo(() => (Array.isArray(banner.data?.rows) ? banner.data.rows : []), [banner.data]);
  const total = Number(banner.data?.total || 0);
  const pmAlerts = Number(banner.data?.counts?.pmAlerts || 0);
  const topReasons = useMemo(() => [...new Set(bannerRows.flatMap((row) => row.reasons || []))].slice(0, 3), [bannerRows]);
  const noWhatsappNumber = useMemo(
    () => bannerRows.some((row) => row.toRole === "PM" && (row.reasons || []).some((reason) => /^No WhatsApp number for/.test(reason))),
    [bannerRows]
  );
  const logRows = Array.isArray(log.data?.rows) ? log.data.rows : [];
  const projectOptions = useMemo(() => {
    const seen = new Map();
    for (const project of projects) if (project?.projectId) seen.set(project.projectId, project.title || "Untitled project");
    return [...seen];
  }, [projects]);

  const refresh = () => {
    banner.refresh().catch(() => null);
    if (open) log.refresh().catch(() => null);
    onChanged?.();
  };

  const retryAll = async () => {
    setBusy(true);
    try {
      const result = await aiPmApi.retryAllDeliveries(authFetch);
      if (!result?.tried) toast.info("Nothing to retry.");
      else if (!result.stillFailing) toast.success(`All ${result.tried} sent this time.`);
      else toast.warning(`${result.fixed} of ${result.tried} went out. ${result.stillFailing} still did not reach everyone: see the reasons in the list.`);
    } catch (error) {
      toast.error(error?.message || "Could not retry the messages.");
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const retryRow = async (row) => {
    setBusy(true);
    await retryOneDelivery(authFetch, row);
    setBusy(false);
    refresh();
  };

  return (
    <>
      {total > 0 ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 sm:flex-row sm:items-start" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">
              {total === 1 ? "1 message" : `${total} messages`} did not fully go out in the last {BANNER_DAYS} days
              {pmAlerts ? ` (${pmAlerts === 1 ? "1 alert" : `${pmAlerts} alerts`} to the team)` : ""}.
            </p>
            {topReasons.length ? (
              <ul className="list-disc space-y-0.5 pl-5 text-xs">
                {topReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
            {noWhatsappNumber ? (
              <p className="text-xs">
                A project manager without a WhatsApp number gets alerts by email only. An admin adds the number in Admin → Project managers.
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" className="h-8 rounded-full bg-rose-600 px-3 text-xs text-white hover:bg-rose-700" disabled={busy} onClick={retryAll}>
              <RotateCw className="mr-1 h-3.5 w-3.5" />
              Retry all
            </Button>
            <Button size="sm" variant="outline" className="h-8 rounded-full border-rose-300 bg-white px-3 text-xs" onClick={() => setOpen(true)}>
              <List className="mr-1 h-3.5 w-3.5" />
              See the list
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline" onClick={() => setOpen(true)}>
            Failed delivery log
          </button>
        </div>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Failed delivery log</SheetTitle>
            <SheetDescription>
              Messages from the AI project manager that did not reach everyone. Retry sends only the parts that failed, so nobody gets a copy twice.
              Alerts to a project manager about one project go out together as one message, so one message can show here as several alerts.
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-4 px-4 pb-6">
            <div className="grid gap-2 sm:grid-cols-3">
              <Select value={filters.role} onValueChange={(role) => setFilters((current) => ({ ...current, role }))}>
                <SelectTrigger aria-label="To whom">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Everyone</SelectItem>
                  <SelectItem value="PM">Project managers (alerts)</SelectItem>
                  <SelectItem value="CLIENT">Clients</SelectItem>
                  <SelectItem value="FREELANCER">Experts</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filters.status} onValueChange={(status) => setFilters((current) => ({ ...current, status }))}>
                <SelectTrigger aria-label="Status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Failed and partly failed</SelectItem>
                  <SelectItem value="FAILED">Failed</SelectItem>
                  <SelectItem value="PARTIAL">Partly failed</SelectItem>
                </SelectContent>
              </Select>
              <Select value={filters.projectId} onValueChange={(projectId) => setFilters((current) => ({ ...current, projectId }))}>
                <SelectTrigger aria-label="Project">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All projects</SelectItem>
                  {projectOptions.map(([projectId, title]) => (
                    <SelectItem key={projectId} value={projectId}>
                      {title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {log.loading && !logRows.length ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader size="sm" />
                Loading...
              </div>
            ) : log.error ? (
              <p className="text-sm text-rose-600">{log.error.message || "Could not load the log."}</p>
            ) : logRows.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nothing failed. Every message went out.</p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {Number(log.data?.total || logRows.length) > logRows.length ? `The newest ${logRows.length} of ${log.data.total}.` : `${logRows.length} in all.`}
                </p>
                <ul className="space-y-2">
                  {logRows.map((row) => (
                    <FailedDeliveryRow key={row.id} row={row} busy={busy} onRetry={retryRow} />
                  ))}
                </ul>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
};
