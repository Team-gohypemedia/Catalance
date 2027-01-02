// round 8 (P3): Admin → Emails → Sent and failed (email health). The last 7 days: emails sent, failed and
// waiting, the failures with the reason in plain words, Retry one, Retry all failed, and Send test email.
// Codes, password links and login emails keep no body, so they can't be sent again (they expire anyway).
// API: GET /admin/email-health, POST /admin/email-health/:id/retry, POST /admin/email-health/retry-failed,
// POST /admin/email-health/test (backend/src/routes/admin-health.routes.js).

import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import Clock from "lucide-react/dist/esm/icons/clock";
import Info from "lucide-react/dist/esm/icons/info";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Send from "lucide-react/dist/esm/icons/send";
import XCircle from "lucide-react/dist/esm/icons/x-circle";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, requestJson } from "./admin-ops-api";

const FILTERS = [
  { value: "failed", label: "Failed" },
  { value: "waiting", label: "Waiting to be sent again" },
  { value: "sent", label: "Sent" },
  { value: "all", label: "All" },
];

const STATUS_BADGE = {
  sent: { label: "Sent", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  queued: { label: "Waiting", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  retrying: { label: "Retrying", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  failed: { label: "Failed", className: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400" },
};

const CountCard = ({ icon: Icon, label, value, tone }) => (
  <Card className="shadow-sm">
    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
      <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</CardTitle>
      <Icon className={`h-4 w-4 ${tone}`} />
    </CardHeader>
    <CardContent>
      <div className={`text-2xl font-bold ${tone}`}>{value}</div>
      <p className="mt-1 text-xs text-muted-foreground">Last 7 days</p>
    </CardContent>
  </Card>
);

export default function EmailHealthPanel({ authFetch }) {
  const [filter, setFilter] = useState("failed");
  const [search, setSearch] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [testing, setTesting] = useState(false);

  const searchRef = useRef("");
  searchRef.current = search;

  const fetchRows = useCallback(
    async (status, term) => {
      setLoading(true);
      try {
        const query = new URLSearchParams({ days: "7", status, limit: "200" });
        if (String(term || "").trim()) query.set("search", String(term).trim());
        setData(await requestJson(authFetch, `/admin/email-health?${query}`));
      } catch (error) {
        toast.error(error.message);
      } finally {
        setLoading(false);
      }
    },
    [authFetch]
  );
  const load = () => fetchRows(filter, searchRef.current);

  useEffect(() => {
    void fetchRows(filter, searchRef.current);
  }, [fetchRows, filter]);

  const retryOne = async (row) => {
    setBusyId(row.id);
    try {
      const result = await requestJson(authFetch, `/admin/email-health/${encodeURIComponent(row.id)}/retry`, { method: "POST" });
      toast.success(result?.status === "sent" ? "Sent." : `Waiting: ${result?.reason || "it will be sent again in a few minutes"}.`);
      await load();
    } catch (error) {
      toast.error(error.message);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const retryAll = async () => {
    setRetryingAll(true);
    try {
      const result = await requestJson(authFetch, "/admin/email-health/retry-failed", { method: "POST", body: JSON.stringify({ days: 7 }) });
      const started = Number(result?.started) || 0;
      const skipped = Number(result?.skipped) || 0;
      toast.success(
        started
          ? `Sending ${started} failed email${started === 1 ? "" : "s"} again, one by one. Refresh in a minute to see them.${skipped ? ` ${skipped} code or link email${skipped === 1 ? "" : "s"} can't be sent again.` : ""}`
          : "No failed email can be sent again."
      );
    } catch (error) {
      toast.error(error.message);
    } finally {
      setRetryingAll(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const result = await requestJson(authFetch, "/admin/email-health/test", { method: "POST" });
      toast.success(`${result?.reason || "Sent"}: ${result?.sentTo || "your email"}.`);
      await load();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setTesting(false);
    }
  };

  const counts = data?.counts || { sent: 0, failed: 0, waiting: 0 };
  const rows = data?.rows || [];
  const retryable = rows.filter((row) => row.canRetry).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-3">
        <CountCard icon={CheckCircle2} label="Sent" value={loading && !data ? "--" : counts.sent} tone="text-emerald-600 dark:text-emerald-400" />
        <CountCard icon={XCircle} label="Failed" value={loading && !data ? "--" : counts.failed} tone="text-red-600 dark:text-red-400" />
        <CountCard icon={Clock} label="Waiting to be sent again" value={loading && !data ? "--" : counts.waiting} tone="text-amber-600 dark:text-amber-400" />
      </div>

      {data && data.ready === false ? (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="flex items-start gap-2 pt-6 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{data.message} Emails still go out as before.</span>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Sent and failed</CardTitle>
          <CardDescription>
            Every email the server sends. A refused email is sent again by itself (after 1, 3, 10, 30 and 60 minutes, and after a restart). When it still fails, it shows here with the reason. Codes and password links can&apos;t be sent again because they expire.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="text-sm font-medium">Show</label>
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FILTERS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <form
              className="flex min-w-[220px] flex-1 gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void load();
              }}
            >
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find by email address, subject or key" />
              <Button type="submit" variant="outline">
                Find
              </Button>
            </form>
            <Button type="button" variant="outline" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Refresh
            </Button>
            <Button type="button" variant="outline" onClick={retryAll} disabled={retryingAll || data?.ready === false}>
              {retryingAll ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
              Retry all failed
            </Button>
            <Button type="button" onClick={sendTest} disabled={testing}>
              {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Send test email
            </Button>
          </div>

          {loading && !data ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading...
            </div>
          ) : rows.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {filter === "failed" ? "No failed emails in the last 7 days." : "Nothing to show for the last 7 days."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Why</TableHead>
                    <TableHead className="text-right">Tries</TableHead>
                    <TableHead className="text-right"> </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const badge = STATUS_BADGE[row.status] || { label: row.status, className: "" };
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap text-xs">{formatDateTime(row.createdAt)}</TableCell>
                        <TableCell className="max-w-[220px] truncate text-sm" title={row.to}>
                          {row.to || "-"}
                        </TableCell>
                        <TableCell className="max-w-[280px]">
                          <div className="truncate text-sm font-medium" title={row.subject}>
                            {row.subject || "(no subject)"}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">{row.emailLabel || row.emailKey || "No key"}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={badge.className}>
                            {badge.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="min-w-[220px] max-w-[320px] whitespace-normal break-words">{/* round 8 (browser): a long reason wraps instead of running over Tries */}
                          <div className="text-sm">{row.reason}</div>
                          {row.lastError && row.status !== "sent" ? (
                            <div className="truncate text-xs text-muted-foreground" title={row.lastError}>
                              {row.lastError}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{row.attempts}</TableCell>
                        <TableCell className="text-right">
                          {row.canRetry ? (
                            <Button type="button" size="sm" variant="outline" disabled={busyId === row.id} onClick={() => retryOne(row)}>
                              {busyId === row.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}
                              Retry
                            </Button>
                          ) : row.status === "failed" && row.sensitive ? (
                            <span className="text-xs text-muted-foreground">Code or link: not sent again</span>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {retryable > 1 ? <p className="text-xs text-muted-foreground">{retryable} of these can be sent again.</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Info className="h-4 w-4" /> Inbox or spam
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>
            {data?.hint ||
              "Emails land in the inbox (not spam) only when the domain's DNS has SPF and DKIM records for the sender (Hostinger, and Resend if it is used). This is set where the domain's DNS is managed, not here."}
          </p>
          <p className="mt-2">If many emails fail with &quot;Hostinger sending limit&quot;, the server already slows down and tries again by itself. If the login is refused, the email password on the server needs a look.</p>
        </CardContent>
      </Card>
    </div>
  );
}
