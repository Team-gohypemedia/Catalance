import React, { useCallback, useEffect, useState } from "react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/shared/context/AuthContext";
import CheckCircle from "lucide-react/dist/esm/icons/check-circle";
import XCircle from "lucide-react/dist/esm/icons/x-circle";
import Eye from "lucide-react/dist/esm/icons/eye";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import ShieldX from "lucide-react/dist/esm/icons/shield-x";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { ExpertReviewPanel, ReasonDialog, StateBadge } from "./expert-review/ExpertReviewDialogs";
import { ACCOUNT_STATE, KYC_STATE } from "./expert-review/review-states";
import BulkApproveDialog from "./expert-review/BulkApproveDialog"; // round 8 (P2)
import ListChecks from "lucide-react/dist/esm/icons/list-checks";

// Round 4 (C1): expert approvals and KYC. Backend: backend/src/routes/admin-experts.routes.js
//   GET  /admin/experts/approvals?tab=account|kyc|rejected|all   POST /admin/experts/:id/approve
//   POST /admin/experts/:id/reject { reason, message }            POST /admin/experts/:id/kyc { action, note }
// "Approve account" needs a complete profile (Admin → Expert rules → "Profile needed before approval").
// "Payout eligible" = the account is approved; KYC is shown and recorded, it does not take payouts away.

const PAGE_SIZE = 12;
const API = "/admin/experts";

const TABS = [
  { value: "account", label: "Account pending", countKey: "account" },
  { value: "kyc", label: "KYC not reviewed", countKey: "kyc" },
  { value: "rejected", label: "Rejected", countKey: "rejected" },
  { value: "all", label: "All experts", countKey: null },
];

const readJson = async (res) => res.json().catch(() => null);

const AdminApprovals = () => {
  const { authFetch } = useAuth();
  const [tab, setTab] = useState("account");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({ account: 0, kyc: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(null);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1 });
  const [reviewUser, setReviewUser] = useState(null);
  const [reviewKey, setReviewKey] = useState(0);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [kycRejectTarget, setKycRejectTarget] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false); // round 8 (P2): bulk review

  const fetchRows = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ tab, page: String(page), limit: String(PAGE_SIZE) });
      if (appliedSearch) query.set("search", appliedSearch);
      const res = await authFetch(`${API}/approvals?${query.toString()}`);
      const payload = await readJson(res);
      if (!res.ok) throw new Error(payload?.message || "Failed to load approvals list");
      const data = payload?.data || {};
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setCounts(data.counts || { account: 0, kyc: 0, rejected: 0 });
      const next = data.pagination || { page, limit: PAGE_SIZE, total: 0, totalPages: 1 };
      if (next.totalPages > 0 && page > next.totalPages) {
        setPage(next.totalPages);
        return;
      }
      setPagination({ page: next.page || page, limit: next.limit || PAGE_SIZE, total: next.total || 0, totalPages: Math.max(next.totalPages || 1, 1) });
    } catch (error) {
      console.error("Failed to fetch approvals:", error);
      setRows([]);
      toast.error(error?.message || "Failed to load approvals list");
    } finally {
      setLoading(false);
    }
  }, [authFetch, tab, page, appliedSearch]);

  useEffect(() => {
    void fetchRows();
  }, [fetchRows]);

  const afterAction = async () => {
    setReviewKey((key) => key + 1);
    await fetchRows();
  };

  const post = async (userId, path, body, success) => {
    setActionLoading(`${userId}:${path}`);
    try {
      const res = await authFetch(`${API}/${userId}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      const payload = await readJson(res);
      if (!res.ok) {
        // An incomplete profile: the message lists what is missing.
        toast.error(payload?.message || "That did not work. Please try again.");
        return false;
      }
      toast.success(success);
      await afterAction();
      return true;
    } catch (error) {
      console.error(`Failed to ${path}:`, error);
      toast.error("That did not work. Please try again.");
      return false;
    } finally {
      setActionLoading(null);
    }
  };

  const approveAccount = (user) => post(user.id, "approve", {}, "Account approved");
  const approveKyc = (user) => post(user.id, "kyc", { action: "approve" }, "KYC approved");
  const confirmReject = async ({ reason, message }) => {
    if (!rejectTarget) return;
    if (await post(rejectTarget.id, "reject", { reason, message }, "Account rejected")) setRejectTarget(null);
  };
  const confirmKycReject = async ({ reason }) => {
    if (!kycRejectTarget) return;
    if (await post(kycRejectTarget.id, "kyc", { action: "reject", note: reason }, "KYC rejected")) setKycRejectTarget(null);
  };

  const pageStart = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const pageEnd = Math.min(pagination.page * pagination.limit, pagination.total);
  const busy = (user, path) => actionLoading === `${user.id}:${path}`;

  const actionButtons = (user, { inDialog = false } = {}) => {
    const iconOnly = !inDialog;
    const btn = (key, { title, icon: Icon, onClick, className, disabled = false }) => (
      <Button
        key={key}
        variant={inDialog ? "outline" : "ghost"}
        size="sm"
        onClick={onClick}
        disabled={Boolean(actionLoading) || disabled}
        className={iconOnly ? `h-8 w-8 p-0 ${className}` : className}
        title={title}
      >
        {busy(user, key) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
        {iconOnly ? null : <span className="ml-1.5">{title}</span>}
      </Button>
    );
    return [
      user.kycStatus !== "APPROVED"
        ? btn("kyc", { title: "Approve KYC", icon: ShieldCheck, onClick: () => approveKyc(user), className: "text-green-600 hover:bg-green-100 hover:text-green-700" })
        : null,
      user.kycStatus !== "REJECTED"
        ? btn("kyc-reject", { title: "Reject KYC", icon: ShieldX, onClick: () => setKycRejectTarget(user), className: "text-primary hover:bg-primary/10 hover:text-primary" })
        : null,
      user.accountState !== "APPROVED"
        ? btn("approve", {
            title: user.profileComplete ? "Approve account" : "Approve account (profile not complete)",
            icon: CheckCircle,
            onClick: () => approveAccount(user),
            className: "text-green-600 hover:bg-green-100 hover:text-green-700",
          })
        : null,
      user.accountState !== "REJECTED"
        ? btn("reject", { title: "Reject account", icon: XCircle, onClick: () => setRejectTarget(user), className: "text-red-600 hover:bg-red-100 hover:text-red-700" })
        : null,
    ].filter(Boolean);
  };

  return (
    <>
      <AdminLayout>
        <div className="relative flex flex-col gap-6 p-6">
          <AdminTopBar label="Approvals" />

          <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">Approvals and KYC</h1>
              <p className="mt-2 text-muted-foreground">
                Pending experts get no new work (no matches, invites, hires or payout requests) until their account is approved.
                Approve needs a complete profile (Admin → Expert rules). KYC is recorded here and does not change payouts.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {TABS.filter((entry) => entry.countKey).map((entry) => (
                <Card key={entry.value}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">{entry.label}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-2xl font-semibold">{loading ? "--" : counts[entry.countKey] || 0}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <Tabs
                value={tab}
                onValueChange={(value) => {
                  setTab(value);
                  setPage(1);
                }}
              >
                <TabsList>
                  {TABS.map((entry) => (
                    <TabsTrigger key={entry.value} value={entry.value}>
                      {entry.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="gap-2" onClick={() => setBulkOpen(true)}>
                  <ListChecks className="h-4 w-4" />
                  Bulk review
                </Button>
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setPage(1);
                    setAppliedSearch(search.trim());
                  }}
                >
                  <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" className="w-64" />
                  <Button type="submit" variant="outline">Search</Button>
                </form>
              </div>
            </div>

            <div className="rounded-md border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Expert</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Profile</TableHead>
                    <TableHead>KYC</TableHead>
                    <TableHead>Payout Eligible</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    [...Array(4)].map((_, i) => (
                      <TableRow key={i}>
                        {["w-40", "w-20", "w-20", "w-24", "w-24", "w-16", "ml-auto w-28"].map((width, cell) => (
                          <TableCell key={cell}><div className={`h-4 ${width} animate-pulse rounded bg-muted`} /></TableCell>
                        ))}
                      </TableRow>
                    ))
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                        Nothing here.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((user) => (
                      <TableRow key={user.id}>
                        <TableCell>
                          <div>
                            <p className="font-medium">{user.fullName}</p>
                            <p className="text-sm text-muted-foreground">{user.email}</p>
                          </div>
                        </TableCell>
                        <TableCell>{user.createdAt ? new Date(user.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "-"}</TableCell>
                        <TableCell>
                          <div className="space-y-1">
                            <StateBadge map={ACCOUNT_STATE} value={user.accountState} />
                            {user.accountState === "REJECTED" && user.reviewNote ? (
                              <p className="max-w-48 truncate text-xs text-muted-foreground" title={user.reviewNote}>{user.reviewNote}</p>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          {user.profileComplete ? (
                            <Badge className="bg-green-100 text-green-700 border-0">Complete</Badge>
                          ) : (
                            <div className="space-y-1">
                              <Badge className="bg-amber-100 text-amber-700 border-0">Not complete</Badge>
                              <p className="max-w-48 text-xs text-muted-foreground">
                                Missing: {(user.profileMissing || []).map((item) => item.label.toLowerCase()).join(", ")}
                              </p>
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <StateBadge map={KYC_STATE} value={user.kycStatus} />
                        </TableCell>
                        <TableCell>
                          <Badge className={user.payoutEligible ? "bg-emerald-100 text-emerald-700 border-0" : "bg-muted text-muted-foreground border-0"}>
                            {user.payoutEligible ? "Yes" : "No"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button variant="ghost" size="sm" onClick={() => setReviewUser(user)} className="h-8 w-8 p-0" title="Review">
                              <Eye className="h-4 w-4" />
                            </Button>
                            {actionButtons(user)}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Showing {pageStart}-{pageEnd} of {pagination.total}.
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(current - 1, 1))}>
                  Previous
                </Button>
                <span className="min-w-24 text-center text-sm text-muted-foreground">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <Button variant="outline" size="sm" disabled={page >= pagination.totalPages || loading} onClick={() => setPage((current) => Math.min(current + 1, pagination.totalPages))}>
                  Next
                </Button>
                <Button variant="outline" size="sm" onClick={() => void fetchRows()}>
                  Refresh
                </Button>
              </div>
            </div>
          </div>
        </div>
      </AdminLayout>

      <Dialog open={Boolean(reviewUser)} onOpenChange={(open) => !open && setReviewUser(null)}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review {reviewUser?.fullName}</DialogTitle>
            <DialogDescription>Profile, skills, work samples and ID details. Approve needs a complete profile.</DialogDescription>
          </DialogHeader>
          {reviewUser ? <ExpertReviewPanel userId={reviewUser.id} refreshKey={reviewKey} /> : null}
          <DialogFooter className="flex-wrap gap-2">
            {reviewUser ? actionButtons(rows.find((row) => row.id === reviewUser.id) || reviewUser, { inDialog: true }) : null}
            <Button variant="outline" onClick={() => setReviewUser(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BulkApproveDialog open={bulkOpen} onOpenChange={setBulkOpen} onDone={() => void afterAction()} />
      <ReasonDialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => !open && setRejectTarget(null)}
        title={`Reject ${rejectTarget?.fullName || "this expert"}?`}
        description="The account is closed for new work and shows as Rejected with your reason. Nothing is deleted."
        withMessage
        confirmLabel="Reject account"
        busy={Boolean(actionLoading)}
        onConfirm={confirmReject}
      />
      <ReasonDialog
        open={Boolean(kycRejectTarget)}
        onOpenChange={(open) => !open && setKycRejectTarget(null)}
        title={`Reject KYC of ${kycRejectTarget?.fullName || "this expert"}?`}
        description="The expert is told the reason. Payouts of an approved account are not changed."
        confirmLabel="Reject KYC"
        busy={Boolean(actionLoading)}
        onConfirm={confirmKycReject}
      />
    </>
  );
};

export default AdminApprovals;
