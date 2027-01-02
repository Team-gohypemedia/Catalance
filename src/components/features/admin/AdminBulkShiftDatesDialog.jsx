// Round 8 (P2): move the end date of many projects at once (Admin → Projects, bulk bar → "Shift end date").
// POST /api/admin/projects/bulk-shift-dates { projectIds, mode: "days" | "date", days?, endDate?, reason }
// The plan moves with the end date: the AI plan's end, its open parts and open tasks, the SOP dates of open work
// and the old task board. Done or approved tasks, payments and billing stay as they are. Nobody is messaged.
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const MAX_DAYS = 365;

const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

const dayText = (value) =>
  value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "no date";

const MODES = [
  { value: "days", label: "By a number of days", hint: "Every selected project moves by the same days." },
  { value: "date", label: "To a new end date", hint: "Each project ends on this day; its plan moves by the same days." },
];

const AdminBulkShiftDatesDialog = ({ open, onOpenChange, projectIds = [], onDone }) => {
  const { authFetch } = useAuth();
  const [mode, setMode] = useState("days");
  const [days, setDays] = useState("30");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  const count = projectIds.length;
  const reasonText = reason.trim();
  const dayCount = Number(days);
  const daysOk = Number.isInteger(dayCount) && dayCount !== 0 && Math.abs(dayCount) <= MAX_DAYS;
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate >= todayInIndia();
  const ready = count > 0 && reasonText.length >= 3 && reasonText.length <= 300 && (mode === "days" ? daysOk : dateOk);

  const close = () => {
    if (saving) return;
    setResult(null);
    setReason("");
    setMode("days");
    setDays("30");
    setEndDate("");
    onOpenChange?.(false);
  };

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/projects/bulk-shift-dates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds, mode, reason: reasonText, ...(mode === "days" ? { days: dayCount } : { endDate }) }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The dates could not be moved.");
      const data = payload?.data || {};
      setResult(data);
      if (data.changed?.length) toast.success(`Dates moved on ${data.changed.length} project${data.changed.length === 1 ? "" : "s"}.`);
      if (data.failed?.length) toast.error(`${data.failed.length} not moved. See the list.`);
      onDone?.(data);
    } catch (error) {
      toast.error(error?.message || "The dates could not be moved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Shift end date</DialogTitle>
          <DialogDescription>
            {count} project{count === 1 ? "" : "s"} selected. The plan moves with the end date: open parts, open tasks and their due dates.
            Done or approved tasks, payments and billing stay as they are. Nobody gets a message.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-2 text-sm">
            <p>
              Changed: <strong>{result.changed?.length || 0}</strong> · Skipped: <strong>{result.skipped?.length || 0}</strong> · Failed:{" "}
              <strong>{result.failed?.length || 0}</strong>
            </p>
            {(result.changed || []).slice(0, 30).map((row) => (
              <p key={`c-${row.id}`} className="text-xs">
                {row.title || row.id}: {dayText(row.endDateBefore)} → <strong>{dayText(row.endDateAfter)}</strong> ({row.days > 0 ? "+" : ""}
                {row.days} days)
              </p>
            ))}
            {(result.skipped || []).slice(0, 30).map((row) => (
              <p key={`s-${row.id}`} className="text-xs text-muted-foreground">
                {row.title || row.id}: {row.reason}
              </p>
            ))}
            {(result.failed || []).slice(0, 30).map((row) => (
              <p key={`f-${row.id}`} className="text-xs text-destructive">
                {row.title || row.id}: {row.error}
              </p>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2">
              {MODES.map((entry) => (
                <label key={entry.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm">
                  <input type="radio" name="shift-mode" value={entry.value} checked={mode === entry.value} onChange={() => setMode(entry.value)} className="mt-1" />
                  <span>
                    {entry.label}
                    <span className="block text-xs text-muted-foreground">{entry.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {mode === "days" ? (
              <div className="space-y-1.5">
                <Label htmlFor="shift-days">Days to move</Label>
                <Input id="shift-days" type="number" min={-MAX_DAYS} max={MAX_DAYS} step={1} value={days} onChange={(event) => setDays(event.target.value)} className="w-32" />
                <p className="text-xs text-muted-foreground">A minus number moves the dates earlier (for example to undo a move).</p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="shift-end-date">New end date</Label>
                <Input id="shift-end-date" type="date" min={todayInIndia()} value={endDate} onChange={(event) => setEndDate(event.target.value)} className="w-44" />
              </div>
            )}
            <p className="text-xs text-muted-foreground">AI plan dates stay on working days: a date that lands on a Sunday moves to the Monday.</p>
            <div className="space-y-1.5">
              <Label htmlFor="shift-reason">Reason</Label>
              <Textarea id="shift-reason" rows={2} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: the client agreed a new date" />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            {result ? "Close" : "Back"}
          </Button>
          {result ? null : (
            <Button type="button" onClick={submit} disabled={!ready || saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Move dates
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdminBulkShiftDatesDialog;
