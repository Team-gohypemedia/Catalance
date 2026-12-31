// Round 4 (D): "Payments and revenue" on the admin project page.
// A test payment can be voided with a reason: it stays on the project (spent is not changed) but is left out of
// revenue. Voided rows are struck through with the reason and who voided it; a void can be undone.
// GET /api/admin/projects/:id/payments · POST .../payments/void { installment | amount, reason }
// POST .../payments/voids/:voidId/undo
import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { Ban, Loader2, Undo2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const rupees = (value) => `₹${(Number(value) || 0).toLocaleString("en-IN")}`;
const when = (value) => {
  try {
    return value ? format(new Date(value), "PP") : "";
  } catch {
    return "";
  }
};

const EXCLUDED_TEXT = {
  deleted: "This project is deleted, so it is not in revenue.",
  internal: "Internal project: not in revenue.",
  test_account: "The client is a test account: not in revenue.",
};

const AdminProjectPaymentsCard = ({ projectId }) => {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState(null); // { installment, label, amount } | { free: true }
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const res = await authFetch(`/admin/projects/${projectId}/payments`);
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "Could not load the payments.");
      setData(payload?.data || null);
    } catch (error) {
      toast.error(error?.message || "Could not load the payments.");
    } finally {
      setLoading(false);
    }
  }, [authFetch, projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const closeDialog = () => {
    if (saving) return;
    setTarget(null);
    setAmount("");
    setReason("");
  };

  const submitVoid = async () => {
    const reasonText = reason.trim();
    if (!target || reasonText.length < 3 || saving) return;
    setSaving(true);
    try {
      const body = target.free ? { amount: Math.round(Number(String(amount).replace(/,/g, ""))), reason: reasonText } : { installment: target.installment, reason: reasonText };
      const res = await authFetch(`/admin/projects/${projectId}/payments/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The payment could not be voided.");
      setData(payload?.data || null);
      toast.success("Payment voided. It is left out of revenue.");
      setTarget(null);
      setAmount("");
      setReason("");
    } catch (error) {
      toast.error(error?.message || "The payment could not be voided.");
    } finally {
      setSaving(false);
    }
  };

  const undo = async (voidId) => {
    try {
      const res = await authFetch(`/admin/projects/${projectId}/payments/voids/${voidId}/undo`, { method: "POST" });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The void could not be undone.");
      setData(payload?.data || null);
      toast.success("Void undone. The payment counts in revenue again.");
    } catch (error) {
      toast.error(error?.message || "The void could not be undone.");
    }
  };

  if (!projectId) return null;
  const voidsByInstallment = new Map((data?.voids || []).filter((row) => !row.undoneAt && row.installment != null).map((row) => [Number(row.installment), row]));
  const freeVoids = (data?.voids || []).filter((row) => row.installment == null || row.undoneAt);
  const left = Math.max(0, (Number(data?.spent) || 0) - (Number(data?.voidedTotal) || 0));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Payments and revenue</CardTitle>
        <CardDescription>Void a test payment to leave it out of revenue. Nothing is refunded and the paid amount stays on the project.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {loading && !data ? (
          <div className="flex items-center text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> Loading
          </div>
        ) : !data ? (
          <p className="text-xs text-muted-foreground">No payment information.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md bg-muted/40 p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Paid</div>
                <div className="font-semibold">{rupees(data.spent)}</div>
              </div>
              <div className="rounded-md bg-muted/40 p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Voided</div>
                <div className="font-semibold">{rupees(data.voidedTotal)}</div>
              </div>
              <div className="rounded-md bg-muted/40 p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">In revenue</div>
                <div className="font-semibold">{rupees(data.countedInRevenue)}</div>
              </div>
            </div>
            {data.excludedBecause ? <p className="text-xs text-muted-foreground">{EXCLUDED_TEXT[data.excludedBecause] || ""}</p> : null}
            {data.available === false ? <p className="text-xs text-amber-700">Voiding needs the latest database update.</p> : null}

            {(data.installments || []).filter((item) => item.isPaid).length ? (
              <ul className="space-y-1.5">
                {(data.installments || [])
                  .filter((item) => item.isPaid)
                  .map((item) => {
                    const voided = voidsByInstallment.get(Number(item.sequence));
                    return (
                      <li key={item.sequence} className="flex items-start justify-between gap-2 rounded-md border p-2">
                        <div className="min-w-0">
                          <div className={voided ? "line-through text-muted-foreground" : ""}>
                            {item.label} · {rupees(item.amount)}
                          </div>
                          {voided ? (
                            <div className="text-xs text-muted-foreground">
                              Voided {when(voided.voidedAt)} by {voided.voidedBy?.name || "an admin"}: {voided.reason}
                            </div>
                          ) : null}
                        </div>
                        {voided ? (
                          <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => undo(voided.id)}>
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 text-xs text-destructive hover:text-destructive"
                            disabled={data.available === false}
                            onClick={() => setTarget({ installment: item.sequence, label: item.label, amount: item.amount })}
                          >
                            <Ban className="h-3.5 w-3.5" /> Void
                          </Button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            ) : null}

            {freeVoids.length ? (
              <ul className="space-y-1.5">
                {freeVoids.map((row) => (
                  <li key={row.id} className="flex items-start justify-between gap-2 rounded-md border border-dashed p-2">
                    <div className="min-w-0">
                      <div className="line-through text-muted-foreground">
                        {row.label || "Payment"} · {rupees(row.amount)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Voided {when(row.voidedAt)} by {row.voidedBy?.name || "an admin"}: {row.reason}
                        {row.undoneAt ? ` · undone ${when(row.undoneAt)} by ${row.undoneBy?.name || "an admin"}` : ""}
                      </div>
                    </div>
                    {row.undoneAt ? (
                      <Badge variant="outline" className="text-[10px]">
                        Undone
                      </Badge>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => undo(row.id)}>
                        <Undo2 className="h-3.5 w-3.5" /> Undo
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}

            {left > 0 && data.available !== false ? (
              <Button type="button" variant="outline" size="sm" className="w-full gap-2" onClick={() => setTarget({ free: true })}>
                <Ban className="h-4 w-4" /> Void another amount
              </Button>
            ) : null}
          </>
        )}
      </CardContent>

      <Dialog open={Boolean(target)} onOpenChange={(next) => (next ? null : closeDialog())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Void a payment</DialogTitle>
            <DialogDescription>
              {target?.free
                ? `Up to ${rupees(left)} (before GST). The money stays recorded; it is only left out of revenue.`
                : `${target?.label || "Payment"} · ${rupees(target?.amount)}. The money stays recorded; it is only left out of revenue.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {target?.free ? (
              <div className="space-y-1.5">
                <Label htmlFor="void-amount">Amount (₹, before GST)</Label>
                <Input id="void-amount" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d,]/g, ""))} />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="void-reason">Reason</Label>
              <Textarea id="void-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: test payment by our team" />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDialog} disabled={saving}>
              Back
            </Button>
            <Button type="button" variant="destructive" onClick={submitVoid} disabled={saving || reason.trim().length < 3 || (target?.free && !(Number(String(amount).replace(/,/g, "")) >= 1))}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Void payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};

export default AdminProjectPaymentsCard;
