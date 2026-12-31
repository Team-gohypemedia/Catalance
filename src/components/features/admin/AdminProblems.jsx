// Admin → Problems (round 4, E2): one list of everything that needs a person: AI PM decisions, escalations,
// disputes, WhatsApp "No expert accepted" alerts, 20% refunds waiting, payout requests waiting and stuck
// projects not run by the AI. Each row has its type, project, age and owner, and actions that use the
// existing routes (change expert, refund, approve / reject a payout, the project page); AI PM decisions,
// escalations, alerts and stuck projects can be closed in bulk.
// API: GET /admin/problems, POST /admin/problems/resolve (backend/src/routes/admin-ops.routes.js).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import ChangeExpertDialog from "./ChangeExpertDialog";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requestJson } from "./admin-ops/admin-ops-api";

const SOURCES = [
  { value: "", label: "Everything" },
  { value: "ai_pm_decision", label: "AI PM decisions" },
  { value: "admin_escalation", label: "Escalations" },
  { value: "dispute", label: "Disputes" },
  { value: "wa_no_accept", label: "No expert accepted" },
  { value: "refund_request", label: "Refunds" },
  { value: "payout_request", label: "Payouts" },
  { value: "stuck_project", label: "Stuck projects" },
];
const BULK_SOURCES = new Set(["ai_pm_decision", "admin_escalation", "wa_no_accept", "stuck_project"]);

const ageText = (hours) => {
  if (hours === null || hours === undefined) return "-";
  if (hours < 1) return "under 1 hour";
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
};

const AdminProblems = () => {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await requestJson(authFetch, "/admin/problems"));
      setSelected(new Set());
    } catch (error) {
      toast.error(error.message);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (data?.rows || []).filter((row) => !source || row.source === source), [data, source]);
  const bulkRows = rows.filter((row) => BULK_SOURCES.has(row.source) && row.bulk !== false);

  const toggle = (key) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const resolve = async (items) => {
    if (!items.length) return;
    setBusy(true);
    try {
      const result = await requestJson(authFetch, "/admin/problems/resolve", { method: "POST", body: JSON.stringify({ items, note: note || undefined }) });
      const skipped = result?.skipped?.length || 0;
      toast.success(`${result?.done?.length || 0} closed${skipped ? `, ${skipped} skipped (${[...new Set(result.skipped.map((entry) => entry.reason))].join(", ")})` : ""}.`);
      setNote("");
      await load();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const act = async (label, path, body, method = "POST") => {
    setBusy(true);
    try {
      await requestJson(authFetch, path, { method, body: JSON.stringify(body) });
      toast.success(label);
      await load();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const actionsFor = (row) => {
    const buttons = [];
    if (row.actions.includes("resolve") || row.actions.includes("dismiss")) {
      buttons.push(
        <Button key="resolve" size="sm" variant="outline" disabled={busy} onClick={() => resolve([{ source: row.source, id: row.id }])}>
          {row.actions.includes("dismiss") ? "Dismiss" : "Close"}
        </Button>
      );
    }
    if (row.actions.includes("change_expert") && row.projectId) {
      buttons.push(<ChangeExpertDialog key="expert" projectId={row.projectId} onChanged={load} buttonSize="sm" />);
    }
    if (row.actions.includes("refund")) {
      buttons.push(
        <Button key="refund" size="sm" variant="outline" disabled={busy} onClick={() => act("Refund started.", `/whatsapp-agent/sales/pay/admin/prepayments/${encodeURIComponent(row.id)}/refund`, { reason: note || "Approved from Admin → Problems" })}>
          Refund
        </Button>
      );
    }
    if (row.actions.includes("approve_payout")) {
      buttons.push(
        <Button key="approve" size="sm" variant="outline" disabled={busy} onClick={() => act("Payout approved.", `/admin/payout-requests/${encodeURIComponent(row.id)}/status`, { status: "APPROVED", adminNote: note || undefined }, "PATCH")}>
          Approve
        </Button>,
        <Button key="reject" size="sm" variant="ghost" disabled={busy} onClick={() => act("Payout rejected.", `/admin/payout-requests/${encodeURIComponent(row.id)}/status`, { status: "REJECTED", adminNote: note || undefined }, "PATCH")}>
          Reject
        </Button>
      );
    }
    if (row.actions.includes("whatsapp") && row.link) {
      buttons.push(
        <Button key="wa" size="sm" variant="ghost" asChild>
          <Link to={row.link}>WhatsApp</Link>
        </Button>
      );
    }
    if (row.actions.includes("open_disputes")) {
      buttons.push(
        <Button key="disputes" size="sm" variant="ghost" asChild>
          <Link to="/admin/disputes">Disputes</Link>
        </Button>
      );
    }
    if ((row.actions.includes("message") || row.actions.includes("open_ai_pm")) && row.projectId) {
      buttons.push(
        <Button key="project" size="sm" variant="ghost" asChild>
          <Link to={`/admin/projects/${row.projectId}`}>Open project</Link>
        </Button>
      );
    }
    return buttons;
  };

  const counts = data?.counts || {};
  const selectedItems = bulkRows.filter((row) => selected.has(row.key)).map((row) => ({ source: row.source, id: row.id }));

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Problems" />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Problems</h1>
            <p className="mt-2 text-muted-foreground">Everything that needs a person, oldest first. Deleted projects and test accounts are left out.</p>
          </div>
          <Button variant="outline" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-2 h-4 w-4" />}
            Refresh
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {SOURCES.map((entry) => (
            <button
              key={entry.value || "all"}
              type="button"
              aria-pressed={source === entry.value}
              onClick={() => setSource(entry.value)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${source === entry.value ? "border-primary/50 bg-primary/10 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
            >
              {entry.label}
              <span className="ml-1 tabular-nums opacity-70">{entry.value ? counts[entry.value] || 0 : counts.total || 0}</span>
            </button>
          ))}
        </div>

        {data?.errors?.length ? (
          <p className="text-sm text-amber-700">Some lists could not be read: {data.errors.map((entry) => entry.source).join(", ")}.</p>
        ) : null}

        <Card>
          <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" /> {rows.length} open
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Input className="w-64" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="Note (saved with what you close)" />
              <Button disabled={busy || !selectedItems.length} onClick={() => resolve(selectedItems)}>
                Close selected ({selectedItems.length})
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <Checkbox
                        checked={bulkRows.length > 0 && bulkRows.every((row) => selected.has(row.key))}
                        onCheckedChange={(checked) => setSelected(checked ? new Set(bulkRows.map((row) => row.key)) : new Set())}
                        aria-label="Select all that can be closed"
                      />
                    </TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Problem</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>Age</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading && !data ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading...
                      </TableCell>
                    </TableRow>
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">Nothing needs a person right now.</TableCell>
                    </TableRow>
                  ) : (
                    rows.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell>
                          {BULK_SOURCES.has(row.source) && row.bulk !== false ? (
                            <Checkbox checked={selected.has(row.key)} onCheckedChange={() => toggle(row.key)} aria-label="Select" />
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{row.sourceLabel}</Badge>
                          <div className="mt-1 text-xs text-muted-foreground">{row.type ? String(row.type).charAt(0).toUpperCase() + String(row.type).slice(1) : null}</div>
                        </TableCell>
                        <TableCell className="max-w-[360px] whitespace-normal">
                          <div className="font-medium">{row.title}</div>
                          {row.detail ? <div className="text-xs text-muted-foreground">{row.detail}</div> : null}
                        </TableCell>
                        <TableCell>{row.projectId ? <Link className="text-primary hover:underline" to={`/admin/projects/${row.projectId}`}>{row.projectTitle || "Project"}</Link> : "-"}</TableCell>
                        <TableCell className="whitespace-nowrap">{ageText(row.ageHours)}</TableCell>
                        <TableCell>{row.ownerName || (row.ownerId ? "Project manager" : "Not assigned")}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap justify-end gap-1.5">{actionsFor(row)}</div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
};

export default AdminProblems;
