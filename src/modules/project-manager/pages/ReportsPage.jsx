import { useEffect, useMemo, useState } from "react";
import Send from "lucide-react/dist/esm/icons/send";
import Download from "lucide-react/dist/esm/icons/download";
import FileSpreadsheet from "lucide-react/dist/esm/icons/file-spreadsheet";
import { toast } from "sonner";
import Loader from "@/components/common/Loader";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { pmExtraApi } from "@/modules/project-manager/services/pm-extra-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { REPORT_CATEGORIES, REPORT_SEVERITIES } from "@/modules/project-manager/constants";
import { formatDateTimeIST } from "@/modules/project-manager/lib/pm-plain";
import {
  REPORT_EXPORT_TYPES,
  downloadErrorMessage,
  validateReportRange,
} from "@/modules/project-manager/lib/pm-reports";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const SEVERITY_WORDS = {
  LOW: "Low: it can wait",
  MEDIUM: "Medium: this week",
  HIGH: "High: today",
  CRITICAL: "Urgent: right now",
};

// A report to admin is stored with a dispute status (OPEN | IN_PROGRESS | RESOLVED).
const REPORT_STATUS = {
  OPEN: { label: "Waiting for admin", tone: "amber", help: "The admin team has not picked this up yet." },
  IN_PROGRESS: { label: "Admin is on it", tone: "blue", help: "The admin team is looking into it." },
  RESOLVED: { label: "Sorted", tone: "green", help: "The admin team closed this report." },
};

const fieldLabel = "text-sm font-medium text-foreground";
const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

const DownloadCard = () => {
  const { authFetch } = useAuth();
  const [range, setRange] = useState({ from: "", to: "" });
  const [busyType, setBusyType] = useState(null);
  const rangeError = validateReportRange(range);

  const download = async (type) => {
    if (busyType) return;
    if (rangeError) {
      toast.error(rangeError);
      return;
    }
    setBusyType(type);
    try {
      const { filename } = await pmExtraApi.downloadReport(authFetch, { type, ...range });
      toast.success(`Downloaded ${filename}`);
    } catch (error) {
      toast.error(downloadErrorMessage(error));
    } finally {
      setBusyType(null);
    }
  };

  return (
    <Card className="rounded-3xl">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileSpreadsheet className="size-4.5 text-primary" aria-hidden="true" />
          Download a spreadsheet (CSV)
        </CardTitle>
        <CardDescription>
          Opens in Excel or Google Sheets. Leave the dates empty to get everything.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid max-w-md gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="report-from" className={fieldLabel}>
              From <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id="report-from"
              type="date"
              value={range.from}
              max={range.to || undefined}
              onChange={(event) => setRange((current) => ({ ...current, from: event.target.value }))}
              className="h-10"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="report-to" className={fieldLabel}>
              To <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id="report-to"
              type="date"
              value={range.to}
              min={range.from || undefined}
              onChange={(event) => setRange((current) => ({ ...current, to: event.target.value }))}
              className="h-10"
            />
          </div>
        </div>
        {rangeError ? (
          <p className="text-sm text-destructive" role="alert">
            {rangeError}
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-3">
          {REPORT_EXPORT_TYPES.map((entry) => (
            <div key={entry.type} className="flex flex-col justify-between gap-3 rounded-2xl border border-border p-4">
              <p className="text-sm text-muted-foreground">{entry.help}</p>
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                disabled={Boolean(busyType) || Boolean(rangeError)}
                aria-label={`Download ${entry.label} spreadsheet`}
                onClick={() => download(entry.type)}
              >
                {busyType === entry.type ? <Loader size="sm" /> : <Download className="size-4" aria-hidden="true" />}
                {entry.label}
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};

const ReportsPage = () => {
  const { authFetch } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    projectId: "",
    category: REPORT_CATEGORIES[0],
    severity: "MEDIUM",
    title: "",
    description: "",
  });

  const reports = useAsyncResource(() => pmApi.listReports(authFetch), [authFetch]);
  const projects = useAsyncResource(() => pmApi.getProjects(authFetch), [authFetch]);
  const projectRows = useMemo(
    () => (Array.isArray(projects.data) ? projects.data : []),
    [projects.data]
  );
  const reportRows = Array.isArray(reports.data) ? reports.data : [];

  useEffect(() => {
    if (!projectRows.length) return;
    setForm((current) => (current.projectId ? current : { ...current, projectId: projectRows[0].id }));
  }, [projectRows]);

  const submitReport = async (event) => {
    event?.preventDefault?.();
    if (submitting) return;
    if (!form.projectId || !form.description.trim()) {
      toast.error("Pick a project and say what happened.");
      return;
    }

    setSubmitting(true);
    try {
      await pmApi.createReport(authFetch, {
        projectId: form.projectId,
        category: form.category,
        severity: form.severity,
        title: form.title.trim(),
        description: form.description.trim(),
      });
      await reports.refresh();
      setForm((current) => ({
        ...current,
        title: "",
        description: "",
      }));
      toast.success("Sent to the admin team.");
    } catch (error) {
      toast.error(error?.message || "Could not send the report.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PmShell
      title="Reports"
      subtitle="Download your data as a spreadsheet, or tell the admin team about a problem."
    >
      <DownloadCard />

      <Card className="rounded-3xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Tell the admin team about a problem</CardTitle>
          <CardDescription>
            For things you cannot sort out yourself, like an expert who stopped answering. A client or
            expert complaint is on the Disputes page instead.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {projects.loading && !projectRows.length ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader size="sm" />
              Loading your projects…
            </div>
          ) : projectRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              You have no projects yet, so there is nothing to report.
            </p>
          ) : (
            <form className="space-y-4" onSubmit={submitReport}>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="report-project" className={fieldLabel}>Project</label>
                  <select
                    id="report-project"
                    value={form.projectId}
                    onChange={(event) => setForm((current) => ({ ...current, projectId: event.target.value }))}
                    className={selectClass}
                  >
                    {projectRows.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="report-category" className={fieldLabel}>What kind of problem</label>
                  <select
                    id="report-category"
                    value={form.category}
                    onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}
                    className={selectClass}
                  >
                    {REPORT_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="report-severity" className={fieldLabel}>How urgent</label>
                  <select
                    id="report-severity"
                    value={form.severity}
                    onChange={(event) => setForm((current) => ({ ...current, severity: event.target.value }))}
                    className={selectClass}
                  >
                    {REPORT_SEVERITIES.map((severity) => (
                      <option key={severity} value={severity}>
                        {SEVERITY_WORDS[severity] || severity}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="report-title" className={fieldLabel}>
                    Short title <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Input
                    id="report-title"
                    value={form.title}
                    onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                    className="h-10"
                    placeholder="For example: Expert missed two delivery dates"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="report-description" className={fieldLabel}>What happened</label>
                <Textarea
                  id="report-description"
                  value={form.description}
                  onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
                  className="min-h-28"
                  placeholder="What happened, when, and what you already tried."
                />
              </div>

              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={submitting || !form.projectId || !form.description.trim()}
                  className="rounded-full px-5"
                >
                  {submitting ? <Loader size="sm" /> : <Send className="size-4" aria-hidden="true" />}
                  Send to admin
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-3xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Problems you reported</CardTitle>
          <CardDescription>What you sent to the admin team, newest first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {reports.loading && !reports.data ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader size="sm" />
              Loading your reports…
            </div>
          ) : reports.error && !reports.data ? (
            <p className="text-sm text-muted-foreground">Could not load your reports. {reports.error?.message || ""}</p>
          ) : reportRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing reported yet. What you send with the form above shows up here.
            </p>
          ) : (
            <ul className="divide-y divide-border/60 rounded-2xl border border-border/60">
              {reportRows.map((report) => {
                const status = REPORT_STATUS[String(report.status || "").toUpperCase()] || REPORT_STATUS.OPEN;
                return (
                  <li key={report.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{report.reason || report.title || "Report"}</p>
                      <p className="text-xs text-muted-foreground">
                        {report?.project?.title || "No project"}
                        {report.createdAt ? ` · ${formatDateTimeIST(report.createdAt)}` : ""}
                      </p>
                    </div>
                    <StatusBadge status={report.status || "OPEN"} label={status.label} tone={status.tone} help={status.help} />
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </PmShell>
  );
};

export default ReportsPage;
