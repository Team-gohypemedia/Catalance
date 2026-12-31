// Round 4 (D): on the admin project page: "Delete or cancel" (with a reason), and for a removed project the
// banner with the reason and the Restore button (7 days; after that the project stays hidden, data kept).
// POST /api/admin/projects/remove · POST /api/admin/projects/:id/restore
import { useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import AdminProjectRemoveDialog from "./AdminProjectRemoveDialog";

const when = (value) => {
  if (!value) return "";
  try {
    return format(new Date(value), "PPP p");
  } catch {
    return "";
  }
};

export const AdminProjectRemovalBanner = ({ project, onChanged }) => {
  const { authFetch } = useAuth();
  const [saving, setSaving] = useState(false);
  const removal = project?.removal;
  if (!removal) return null;

  const restore = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await authFetch(`/admin/projects/${project.id}/restore`, { method: "POST" });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The project could not be restored.");
      toast.success(payload?.data?.aiResumed ? "Project restored. Its AI project manager is running again." : "Project restored.");
      onChanged?.();
    } catch (error) {
      toast.error(error?.message || "The project could not be restored.");
    } finally {
      setSaving(false);
    }
  };

  const word = removal.kind === "CANCELLED" ? "Cancelled" : "Deleted";
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1">
        <p className="font-semibold text-destructive">
          {word} on {when(removal.deletedAt)}
        </p>
        {removal.reason ? <p className="text-foreground">Reason: {removal.reason}</p> : null}
        <p className="text-xs text-muted-foreground">
          Hidden from every list and number. Money paid on it is kept.
          {removal.canRestore
            ? ` You can restore it until ${when(removal.restoreUntil)}.`
            : " The 7-day restore window has passed, so it stays hidden (its data is kept)."}
        </p>
      </div>
      {removal.canRestore ? (
        <Button type="button" variant="outline" size="sm" onClick={restore} disabled={saving} className="shrink-0 gap-2">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
          Restore
        </Button>
      ) : null}
    </div>
  );
};

const AdminProjectRemovalControls = ({ project, onChanged }) => {
  const [open, setOpen] = useState(false);
  if (!project?.id || project.removal) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="gap-2 text-destructive hover:text-destructive" onClick={() => setOpen(true)}>
        <Trash2 className="h-4 w-4" />
        Delete or cancel
      </Button>
      <AdminProjectRemoveDialog open={open} onOpenChange={setOpen} projectIds={[project.id]} titles={[project.title]} onDone={() => onChanged?.()} />
    </>
  );
};

export default AdminProjectRemovalControls;
