// Round 4 (D): change the project manager of many projects at once (Admin → Projects, bulk bar).
// POST /api/admin/projects/bulk-manager { projectIds, pmId, reason, notifyManager, notifyClientAndExpert, force }
// Each project goes through the normal handover (history, AI project manager, chat notice). The manager's
// "Max active projects" limit is checked unless "Go past the limit" is ticked.
// round 8 (P2): two switches. "Tell the new manager" is on by default; "Tell the client and expert" is OFF by
// default here, so a bulk change does not send every client and expert a "your project manager has changed" message.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const AdminBulkManagerDialog = ({ open, onOpenChange, projectIds = [], onDone }) => {
  const { authFetch } = useAuth();
  const [managers, setManagers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pmId, setPmId] = useState("");
  const [reason, setReason] = useState("");
  const [notifyManager, setNotifyManager] = useState(true);
  const [notifyClientAndExpert, setNotifyClientAndExpert] = useState(false); // round 8 (P2): off by default in bulk
  const [force, setForce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await authFetch("/admin/users?role=PROJECT_MANAGER&status=ACTIVE&limit=200");
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "Could not load the project managers.");
        if (!cancelled) setManagers(payload?.data?.users || []);
      } catch (error) {
        if (!cancelled) toast.error(error?.message || "Could not load the project managers.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, authFetch]);

  const reasonText = reason.trim();
  const ready = projectIds.length > 0 && pmId && reasonText.length >= 3 && reasonText.length <= 300;

  const close = () => {
    if (saving) return;
    setResult(null);
    setReason("");
    setPmId("");
    setForce(false);
    setNotifyManager(true);
    setNotifyClientAndExpert(false);
    onOpenChange?.(false);
  };

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/projects/bulk-manager", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds, pmId, reason: reasonText, notifyManager, notifyClientAndExpert, force }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The project manager could not be changed.");
      const data = payload?.data || {};
      setResult(data);
      if (data.changed?.length) toast.success(`${data.manager?.fullName || "The new manager"} now manages ${data.changed.length} project${data.changed.length === 1 ? "" : "s"}.`);
      if (data.failed?.length) toast.error(`${data.failed.length} not changed. See the list.`);
      onDone?.(data);
    } catch (error) {
      toast.error(error?.message || "The project manager could not be changed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Change project manager</DialogTitle>
          <DialogDescription>
            {projectIds.length} project{projectIds.length === 1 ? "" : "s"} selected. The history, the AI project manager and the project chat move to the new manager.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-2 text-sm">
            <p>
              Changed: <strong>{result.changed?.length || 0}</strong> · Skipped: <strong>{result.skipped?.length || 0}</strong> · Not changed:{" "}
              <strong>{result.failed?.length || 0}</strong>
            </p>
            {[...(result.failed || []).map((row) => ({ ...row, tone: "text-destructive", text: row.error })), ...(result.skipped || []).map((row) => ({ ...row, tone: "text-muted-foreground", text: row.reason }))]
              .slice(0, 30)
              .map((row) => (
                <p key={`${row.id}-${row.text}`} className={`text-xs ${row.tone}`}>
                  {row.title || row.id}: {row.text}
                </p>
              ))}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>New project manager</Label>
              <Select value={pmId} onValueChange={setPmId} disabled={loading}>
                <SelectTrigger>
                  <SelectValue placeholder={loading ? "Loading..." : "Choose a project manager"} />
                </SelectTrigger>
                <SelectContent>
                  {managers.map((manager) => (
                    <SelectItem key={manager.id} value={manager.id}>
                      {manager.fullName}
                      {Number.isFinite(Number(manager.activeProjectsCount)) ? ` · ${manager.activeProjectsCount} active` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bulk-pm-reason">Reason</Label>
              <Textarea id="bulk-pm-reason" rows={2} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: the manager is on leave" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={notifyManager} onCheckedChange={(value) => setNotifyManager(value === true)} className="mt-0.5" />
              <span>
                Tell the new manager
                <span className="block text-xs text-muted-foreground">One handover message per project, as usual.</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={notifyClientAndExpert} onCheckedChange={(value) => setNotifyClientAndExpert(value === true)} className="mt-0.5" />
              <span>
                Tell the client and expert
                <span className="block text-xs text-muted-foreground">
                  {notifyClientAndExpert
                    ? `Each client and expert gets a "Your project manager has changed" message.`
                    : "Off: clients and experts get no message. The project chat still shows a one-line note with the new manager."}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={force} onCheckedChange={(value) => setForce(value === true)} className="mt-0.5" />
              <span>
                Go past the manager&apos;s limit
                <span className="block text-xs text-muted-foreground">Without this, the change stops when the manager reaches &quot;Max active projects per manager&quot;.</span>
              </span>
            </label>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            {result ? "Close" : "Back"}
          </Button>
          {result ? null : (
            <Button type="button" onClick={submit} disabled={!ready || saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Change manager
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdminBulkManagerDialog;
