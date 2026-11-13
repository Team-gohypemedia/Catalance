import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Search from "lucide-react/dist/esm/icons/search";
import { toast } from "sonner";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import DisputeDetailsDialog from "./DisputeDetailsDialog";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const STATUS_OPTIONS = [
  { value: "OPEN", label: "Open" },
  { value: "IN_PROGRESS", label: "In Progress" },
  { value: "RESOLVED", label: "Resolved" },
];

const STATUS_BADGE_CLASSES = {
  OPEN: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  IN_PROGRESS: "bg-primary/10 text-primary",
  RESOLVED: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
};

const formatDateTime = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const toStatusLabel = (status) =>
  STATUS_OPTIONS.find((option) => option.value === status)?.label || status || "Unknown";

const AdminDisputeCenter = () => {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const [disputes, setDisputes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedDispute, setSelectedDispute] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editingDispute, setEditingDispute] = useState(null);
  const [editForm, setEditForm] = useState({ status: "OPEN", resolutionNotes: "" });
  const [saving, setSaving] = useState(false);

  const loadDisputes = useCallback(async () => {
    setLoading(true);
    try {
      const response = await authFetch("/disputes");
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || "Failed to load disputes");
      }
      setDisputes(Array.isArray(payload?.data) ? payload.data : []);
    } catch (error) {
      console.error("Failed to load disputes:", error);
      toast.error(error?.message || "Failed to load disputes");
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    loadDisputes();
  }, [loadDisputes]);

  const counts = useMemo(
    () =>
      disputes.reduce(
        (accumulator, dispute) => {
          accumulator[dispute.status] = (accumulator[dispute.status] || 0) + 1;
          return accumulator;
        },
        { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0 }
      ),
    [disputes]
  );

  const filteredDisputes = useMemo(() => {
    const query = search.trim().toLowerCase();
    return disputes.filter((dispute) => {
      if (statusFilter !== "ALL" && dispute.status !== statusFilter) return false;
      if (!query) return true;
      return [
        dispute.project?.title,
        dispute.raisedBy?.fullName,
        dispute.raisedBy?.email,
        dispute.manager?.fullName,
        dispute.description,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }, [disputes, search, statusFilter]);

  const openEditDialog = (dispute) => {
    setEditingDispute(dispute);
    setEditForm({
      status: dispute.status || "OPEN",
      resolutionNotes: dispute.resolutionNotes || "",
    });
  };

  const handleSave = async () => {
    if (!editingDispute || saving) return;
    setSaving(true);
    try {
      const response = await authFetch(`/disputes/${editingDispute.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: editForm.status,
          resolutionNotes: editForm.resolutionNotes.trim(),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || "Failed to update dispute");
      }
      toast.success("Dispute updated.");
      setEditingDispute(null);
      await loadDisputes();
    } catch (error) {
      toast.error(error?.message || "Failed to update dispute");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Disputes" />

        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Disputes</h1>
            <p className="mt-2 text-muted-foreground">
              Review disputes raised on projects, track progress, and record resolutions.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {STATUS_OPTIONS.map((option) => (
              <Card key={option.value}>
                <CardContent className="pt-6">
                  <p className="text-sm text-muted-foreground">{option.label}</p>
                  <p className="mt-1 text-2xl font-bold">{counts[option.value] || 0}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5" />
                  All Disputes
                </CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {loading ? "Loading disputes..." : `${filteredDisputes.length} disputes found`}
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <div className="relative sm:w-64">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search project or person"
                    className="pl-9"
                  />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="sm:w-44">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All statuses</SelectItem>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Project</TableHead>
                      <TableHead>Raised By</TableHead>
                      <TableHead>Project Manager</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Raised On</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="h-28 text-center text-muted-foreground">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading disputes...
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : filteredDisputes.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="h-28 text-center text-muted-foreground">
                          No disputes found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredDisputes.map((dispute) => (
                        <TableRow key={dispute.id}>
                          <TableCell className="max-w-[260px]">
                            <div className="font-medium">{dispute.project?.title || "Unknown project"}</div>
                            <div className="mt-0.5 truncate text-xs text-muted-foreground">
                              {dispute.description}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div>{dispute.raisedBy?.fullName || "Unknown"}</div>
                            <div className="text-xs text-muted-foreground">{dispute.raisedBy?.email}</div>
                          </TableCell>
                          <TableCell>
                            {dispute.manager?.fullName || dispute.project?.manager?.fullName || (
                              <span className="italic text-muted-foreground">Unassigned</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge className={`${STATUS_BADGE_CLASSES[dispute.status] || "bg-muted"} border-0`}>
                              {toStatusLabel(dispute.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(dispute.createdAt)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedDispute(dispute);
                                  setDetailsOpen(true);
                                }}
                              >
                                View
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => openEditDialog(dispute)}>
                                Update
                              </Button>
                              {dispute.project?.id ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => navigate(`/admin/projects/${dispute.project.id}`)}
                                >
                                  Project
                                </Button>
                              ) : null}
                            </div>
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
      </div>

      <DisputeDetailsDialog dispute={selectedDispute} open={detailsOpen} onOpenChange={setDetailsOpen} />

      <Dialog
        open={Boolean(editingDispute)}
        onOpenChange={(open) => {
          if (!open && !saving) setEditingDispute(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Update Dispute</DialogTitle>
            <DialogDescription>
              {editingDispute?.project?.title || "Project"} — change the status and record resolution notes.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <label className="text-sm font-medium text-foreground" htmlFor="dispute-status">
                Status
              </label>
              <Select
                value={editForm.status}
                onValueChange={(value) => setEditForm((current) => ({ ...current, status: value }))}
              >
                <SelectTrigger id="dispute-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <label className="text-sm font-medium text-foreground" htmlFor="dispute-notes">
                Resolution Notes
              </label>
              <Textarea
                id="dispute-notes"
                value={editForm.resolutionNotes}
                onChange={(event) =>
                  setEditForm((current) => ({ ...current, resolutionNotes: event.target.value }))
                }
                placeholder="What was decided and what happens next"
                className="min-h-28"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingDispute(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
};

export default AdminDisputeCenter;
