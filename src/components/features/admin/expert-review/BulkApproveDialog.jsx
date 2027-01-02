// Round 8 (P2): Admin → Approvals → "Bulk review". Filter the experts waiting for approval by service, minimum
// profile score and KYC, then approve the chosen ones at once.
//   GET  /admin/experts/approvals/bulk?service&minScore&kyc&onlyComplete → { rows, total, pendingTotal, services }
//   POST /admin/experts/approvals/bulk-approve { userIds } (at most 200 per request; sent in batches)
// Each expert goes through the same approval as the single "Approve account" (a complete profile is needed) and
// gets the usual "Account Activated" message; the messages go out one by one in the background.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/shared/context/AuthContext";
import { StateBadge } from "./ExpertReviewDialogs";
import { KYC_STATE } from "./review-states";

const API = "/admin/experts/approvals";
const BATCH = 200;
const ANY = "any";

const KYC_OPTIONS = [
  { value: ANY, label: "Any KYC" },
  { value: "PENDING", label: "KYC not reviewed" },
  { value: "APPROVED", label: "KYC approved" },
  { value: "REJECTED", label: "KYC rejected" },
];

const scoreClass = (score) => (score >= 80 ? "bg-green-100 text-green-700" : score >= 50 ? "bg-amber-100 text-amber-700" : "bg-muted text-muted-foreground");

const emptyTotals = () => ({ approved: 0, alreadyApproved: 0, notComplete: 0, skipped: 0, failed: 0 });

export default function BulkApproveDialog({ open, onOpenChange, onDone }) {
  const { authFetch } = useAuth();
  const [service, setService] = useState(ANY);
  const [minScore, setMinScore] = useState("0");
  const [kyc, setKyc] = useState(ANY);
  const [onlyComplete, setOnlyComplete] = useState(true);
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [totals, setTotals] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ minScore: String(Number(minScore) || 0), kyc, onlyComplete: String(onlyComplete) });
      if (service !== ANY) query.set("service", service);
      const res = await authFetch(`${API}/bulk?${query.toString()}`);
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "Could not load the experts.");
      setList(payload?.data || null);
      setSelected(new Set());
      setConfirming(false);
    } catch (error) {
      toast.error(error?.message || "Could not load the experts.");
    } finally {
      setLoading(false);
    }
  }, [authFetch, service, minScore, kyc, onlyComplete]);

  useEffect(() => {
    if (open) void load();
    // Only on open: the filters load with the "Find experts" button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const rows = useMemo(() => list?.rows || [], [list]);
  const allSelected = rows.length > 0 && selected.size === rows.length;

  const toggle = (id) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const close = () => {
    if (running) return;
    setConfirming(false);
    setTotals(null);
    setProgress(null);
    onOpenChange?.(false);
  };

  const approve = async () => {
    const ids = [...selected];
    if (!ids.length || running) return;
    setRunning(true);
    const sum = emptyTotals();
    try {
      for (let start = 0; start < ids.length; start += BATCH) {
        setProgress({ done: start, total: ids.length });
        const res = await authFetch(`${API}/bulk-approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: ids.slice(start, start + BATCH) }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "The experts could not be approved.");
        const counts = payload?.data?.counts || {};
        for (const key of Object.keys(sum)) sum[key] += Number(counts[key]) || 0;
      }
      setProgress({ done: ids.length, total: ids.length });
      if (sum.approved) toast.success(`${sum.approved} expert${sum.approved === 1 ? "" : "s"} approved.`);
      if (sum.notComplete) toast.info(`${sum.notComplete} not approved: the profile is not complete.`);
      if (sum.failed) toast.error(`${sum.failed} could not be approved. Try them again.`);
    } catch (error) {
      toast.error(error?.message || "The experts could not be approved.");
    } finally {
      setTotals(sum);
      setRunning(false);
      setConfirming(false);
      onDone?.(sum);
      void load();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bulk review</DialogTitle>
          <DialogDescription>
            Experts waiting for approval. Filter them, tick the ones to approve, then approve them at once. Each one gets the usual
            &quot;Account Activated&quot; message. An incomplete profile is never approved.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 md:grid-cols-[1.4fr_0.8fr_1fr_auto_auto] md:items-end">
          <div className="space-y-1.5">
            <Label>Service</Label>
            <Select value={service} onValueChange={setService}>
              <SelectTrigger>
                <SelectValue placeholder="Any service" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any service</SelectItem>
                {(list?.services || []).map((entry) => (
                  <SelectItem key={entry.key} value={entry.key}>
                    {entry.label} ({entry.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bulk-min-score">Minimum profile score</Label>
            <Input id="bulk-min-score" type="number" min={0} max={100} step={5} value={minScore} onChange={(event) => setMinScore(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>KYC</Label>
            <Select value={kyc} onValueChange={setKyc}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KYC_OPTIONS.map((entry) => (
                  <SelectItem key={entry.value} value={entry.value}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <Checkbox checked={onlyComplete} onCheckedChange={(value) => setOnlyComplete(value === true)} />
            Complete profiles only
          </label>
          <Button type="button" variant="outline" onClick={() => void load()} disabled={loading || running}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Find experts
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-muted-foreground">
            {list ? (
              <>
                <strong className="text-foreground">{list.total}</strong> match of {list.pendingTotal} waiting.
                {list.total > rows.length ? ` Showing the best ${rows.length}.` : ""}
                {" "}Profile score: the same % the expert profile reminders use.
              </>
            ) : (
              "Loading..."
            )}
          </p>
          {rows.length ? (
            <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)))}>
              {allSelected ? "Clear selection" : `Select all ${rows.length} shown`}
            </button>
          ) : null}
        </div>

        {totals ? (
          <p className="rounded-lg border bg-card px-3 py-2 text-sm">
            Approved: <strong>{totals.approved}</strong> · Already approved: <strong>{totals.alreadyApproved}</strong> · Profile not complete:{" "}
            <strong>{totals.notComplete}</strong> · Skipped: <strong>{totals.skipped}</strong> · Failed: <strong>{totals.failed}</strong>
          </p>
        ) : null}

        <div className="max-h-[45vh] overflow-y-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                <TableHead>Expert</TableHead>
                <TableHead>Services</TableHead>
                <TableHead>Profile score</TableHead>
                <TableHead>Profile</TableHead>
                <TableHead>KYC</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !rows.length ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    Loading...
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    No expert matches these filters.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id} className="cursor-pointer" onClick={() => toggle(row.id)}>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <Checkbox checked={selected.has(row.id)} onCheckedChange={() => toggle(row.id)} aria-label={`Choose ${row.fullName}`} />
                    </TableCell>
                    <TableCell>
                      <p className="font-medium">{row.fullName}</p>
                      <p className="text-xs text-muted-foreground">{row.email}</p>
                    </TableCell>
                    <TableCell className="max-w-56 text-xs text-muted-foreground">{(row.serviceLabels || []).join(", ") || "None"}</TableCell>
                    <TableCell>
                      <Badge className={`border-0 ${scoreClass(row.profileScore)}`}>{row.profileScore}%</Badge>
                    </TableCell>
                    <TableCell>
                      {row.profileComplete ? (
                        <Badge className="border-0 bg-green-100 text-green-700">Complete</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">Missing: {(row.profileMissing || []).map((item) => item.label.toLowerCase()).join(", ")}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <StateBadge map={KYC_STATE} value={row.kycStatus} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <DialogFooter className="flex-wrap items-center gap-2">
          {running && progress ? (
            <span className="mr-auto text-xs text-muted-foreground">
              Approving {Math.min(progress.done + BATCH, progress.total)} of {progress.total}...
            </span>
          ) : confirming ? (
            <span className="mr-auto text-sm">
              Approve {selected.size} expert{selected.size === 1 ? "" : "s"}? Each gets the &quot;Account Activated&quot; message.
            </span>
          ) : null}
          <Button type="button" variant="outline" onClick={confirming ? () => setConfirming(false) : close} disabled={running}>
            {confirming ? "Back" : "Close"}
          </Button>
          {confirming ? (
            <Button type="button" onClick={approve} disabled={running || !selected.size}>
              {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Yes, approve {selected.size}
            </Button>
          ) : (
            <Button type="button" onClick={() => setConfirming(true)} disabled={!selected.size || running || loading}>
              Approve {selected.size || ""} selected
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
