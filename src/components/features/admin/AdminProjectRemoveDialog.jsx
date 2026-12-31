// Round 4 (D): delete or cancel one or more projects with a reason (Admin → Projects and the project page).
// POST /api/admin/projects/remove { projectIds, reason, kind: "DELETED" | "CANCELLED" }
// The project is hidden from every list and number; it can be restored for 7 days, then it stays hidden.
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const REASON_MIN = 3;
const REASON_MAX = 500;

const KINDS = [
  { value: "CANCELLED", label: "Cancel", hint: "The work stopped (the client or the team called it off)." },
  { value: "DELETED", label: "Delete", hint: "An old, duplicate or test project." },
];

const AdminProjectRemoveDialog = ({ open, onOpenChange, projectIds = [], titles = [], defaultKind = "DELETED", onDone }) => {
  const { authFetch } = useAuth();
  const [kind, setKind] = useState(defaultKind);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const count = projectIds.length;
  const reasonText = reason.trim();
  const reasonOk = reasonText.length >= REASON_MIN && reasonText.length <= REASON_MAX;

  const close = () => {
    if (saving) return;
    setReason("");
    setKind(defaultKind);
    onOpenChange?.(false);
  };

  const submit = async () => {
    if (!count || !reasonOk || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/projects/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds, reason: reasonText, kind }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The projects could not be removed.");
      const data = payload?.data || {};
      const done = data.done || [];
      const skipped = data.skipped || [];
      const word = kind === "CANCELLED" ? "cancelled" : "deleted";
      if (done.length) toast.success(`${done.length} project${done.length === 1 ? "" : "s"} ${word}. You can restore within ${data.restoreDays || 7} days.`);
      if (skipped.length) toast.info(`${skipped.length} skipped: ${skipped.map((row) => row.reason).filter(Boolean)[0] || "already removed"}`);
      for (const note of done.flatMap((row) => row.notes || []).slice(0, 3)) toast.message(note);
      setReason("");
      onOpenChange?.(false);
      onDone?.(data);
    } catch (error) {
      toast.error(error?.message || "The projects could not be removed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{count === 1 ? "Delete or cancel this project" : `Delete or cancel ${count} projects`}</DialogTitle>
          <DialogDescription>
            It is hidden from every list and number. Its AI project manager is paused and open payment links are cancelled. Money already paid is kept (nothing is refunded). You can restore it for 7 days.
          </DialogDescription>
        </DialogHeader>
        {titles.length ? (
          <ul className="max-h-24 overflow-y-auto rounded-md border bg-muted/30 p-2 text-xs text-muted-foreground">
            {titles.slice(0, 20).map((title, index) => (
              <li key={`${title}-${index}`} className="truncate">
                {title}
              </li>
            ))}
            {titles.length > 20 ? <li>and {titles.length - 20} more</li> : null}
          </ul>
        ) : null}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Delete or cancel">
            {KINDS.map((item) => (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={kind === item.value}
                onClick={() => setKind(item.value)}
                className={`rounded-md border p-2.5 text-left text-xs transition ${kind === item.value ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/40"}`}
              >
                <span className="block text-sm font-medium">{item.label}</span>
                <span className="text-muted-foreground">{item.hint}</span>
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="remove-project-reason">Reason</Label>
            <Textarea
              id="remove-project-reason"
              value={reason}
              maxLength={REASON_MAX}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why is it removed? (kept in the history)"
              rows={3}
            />
            <p className="text-[11px] text-muted-foreground">{REASON_MIN} to {REASON_MAX} characters.</p>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Keep
          </Button>
          <Button type="button" variant="destructive" onClick={submit} disabled={!count || !reasonOk || saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {kind === "CANCELLED" ? "Cancel project" : "Delete project"}
            {count > 1 ? `s (${count})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdminProjectRemoveDialog;
