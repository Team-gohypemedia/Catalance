// Change the project price (whole rupees, before GST) with a reason the client sees.
// While the PM types, GET /pm/projects/:id/edit-preview?budget=N (400 ms after the last key) shows
// what the new price does to each part of the payment plan, which open payment links get cancelled
// and the expert's share. "Save new price" sends PATCH /pm/projects/:id/edit { budget, reason }.
// The server's own words are shown as they are when it says no.
import { useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import {
  PRICE_REASON_MAX,
  buildPriceRows,
  describeCancelledLink,
  describeExpertShare,
  paidSoFar,
  parsePriceInput,
  priceChangeBlockedMessage,
  summarizeChanges,
} from "@/modules/project-manager/lib/pm-project-price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const PREVIEW_DELAY_MS = 400;
const IDLE_PREVIEW = { status: "idle", data: null, error: "", forPrice: null };

const amountCell = (value) => (value === null || value === undefined ? "–" : formatRupees(value));

function PlanTable({ rows }) {
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-xl border border-border/70">
      <table className="w-full min-w-[420px] text-left text-xs">
        <caption className="sr-only">The parts of the payment plan before and after the new price, before GST</caption>
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Part</th>
            <th scope="col" className="px-3 py-2 font-medium">Share</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Now</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">New</th>
            <th scope="col" className="px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {rows.map((row) => (
            <tr key={row.sequence}>
              <td className="px-3 py-2 text-foreground">
                <span className="block font-medium">Part {row.sequence}</span>
                <span className="block text-muted-foreground">{row.label}</span>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.percentage === null ? "–" : `${row.percentage}%`}</td>
              <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{amountCell(row.oldAmount)}</td>
              <td className={`px-3 py-2 text-right tabular-nums ${row.changed && row.newAmount !== null ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                {amountCell(row.newAmount)}
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.statusLabel}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

PlanTable.propTypes = { rows: PropTypes.arrayOf(PropTypes.object).isRequired };

export function ChangePriceDialog({ open, onOpenChange, projectId, currentPrice = null, currentPlan = null, spent = null, onSaved, onSendLink }) {
  const { authFetch } = useAuth();
  const [priceText, setPriceText] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState(IDLE_PREVIEW);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(null);
  const requestRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setPriceText("");
    setReason("");
    setPreview(IDLE_PREVIEW);
    setSaveError("");
    setSaved(null);
  }, [open]);

  const parsed = useMemo(() => parsePriceInput(priceText), [priceText]);

  useEffect(() => {
    if (!open || saved) return undefined;
    const requestId = ++requestRef.current;
    if (!parsed.ok) {
      setPreview(IDLE_PREVIEW);
      return undefined;
    }
    setPreview((current) => ({ ...current, status: "loading", error: "", forPrice: parsed.value }));
    const timer = setTimeout(async () => {
      try {
        const data = await pmApi.previewProjectEdit(authFetch, projectId, parsed.value);
        if (requestId !== requestRef.current) return;
        setPreview({ status: "ready", data, error: "", forPrice: parsed.value });
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setPreview({ status: "error", data: null, error: err?.message || "The new price could not be checked.", forPrice: parsed.value });
      }
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [open, saved, parsed, authFetch, projectId]);

  const previewData = preview.status === "ready" ? preview.data : null;
  const beforePlan = previewData?.paymentPlanBefore || currentPlan || null;
  const afterPlan = previewData ? previewData.paymentPlan || null : null;
  const rows = useMemo(() => buildPriceRows(beforePlan, afterPlan), [beforePlan, afterPlan]);
  const paid = paidSoFar(beforePlan, spent);
  const blockedMessage = priceChangeBlockedMessage(paid);
  const willCancel = Array.isArray(previewData?.cancelledLinks) ? previewData.cancelledLinks : [];
  const shareLine = describeExpertShare(previewData?.expertShare);
  const changesCount = Array.isArray(previewData?.changes) ? previewData.changes.length : 0;
  const reasonText = reason.trim();

  const canSave =
    !saving &&
    !blockedMessage &&
    parsed.ok &&
    preview.status === "ready" &&
    preview.forPrice === parsed.value &&
    changesCount > 0 &&
    reasonText.length > 0 &&
    reasonText.length <= PRICE_REASON_MAX;

  const handleOpenChange = (next) => {
    if (saving) return;
    onOpenChange(next);
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveError("");
    try {
      const result = await pmApi.editProject(authFetch, projectId, { budget: parsed.value, reason: reasonText });
      const summary = summarizeChanges(result?.changes);
      toast.success(result?.message || "The new price is saved.", summary ? { description: summary } : undefined);
      setSaved(result || {});
      onSaved?.(result);
    } catch (err) {
      setSaveError(err?.message || "The price could not be changed.");
    } finally {
      setSaving(false);
    }
  };

  if (saved) {
    const cancelled = Array.isArray(saved.cancelledLinks) ? saved.cancelledLinks : [];
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>New price saved</DialogTitle>
            <DialogDescription>{saved.message || "The new price is saved."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {summarizeChanges(saved.changes) ? <p className="text-muted-foreground">{summarizeChanges(saved.changes)}</p> : null}
            {describeExpertShare(saved.expertShare) ? <p className="text-muted-foreground">{describeExpertShare(saved.expertShare)}</p> : null}
            {cancelled.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <p className="font-medium">These payment links were cancelled:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {cancelled.map((item) => (
                    <li key={item.id || item.installment}>{describeCancelledLink(item)}</li>
                  ))}
                </ul>
                <p className="mt-2">Send the client a fresh link when the payment is due.</p>
              </div>
            ) : null}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="rounded-full" onClick={() => handleOpenChange(false)}>
              Done
            </Button>
            {cancelled.length > 0 ? (
              <Button type="button" className="rounded-full" onClick={() => onSendLink?.()}>
                Send new payment link
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>Change price</DialogTitle>
          <DialogDescription>
            {currentPrice ? `Now ${formatRupees(currentPrice)} before GST. ` : ""}
            Type the new price to see what it changes before you save.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {blockedMessage ? (
            <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              {blockedMessage}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="pm-new-price">New price (₹, before GST)</Label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
                ₹
              </span>
              <Input
                id="pm-new-price"
                inputMode="numeric"
                autoComplete="off"
                value={priceText}
                onChange={(event) => {
                  setPriceText(event.target.value);
                  setSaveError("");
                }}
                placeholder="85000"
                className="pl-7"
                disabled={saving}
                aria-describedby="pm-new-price-hint"
              />
            </div>
            <p id="pm-new-price-hint" className="text-xs text-muted-foreground">
              {priceText && !parsed.ok ? parsed.message : "Whole rupees, at least ₹1,000. GST is added on top."}
            </p>
          </div>

          <div aria-live="polite" className="space-y-3">
            {preview.status === "loading" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Checking the new price...
              </p>
            ) : null}
            {preview.status === "error" ? (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {preview.error}
              </p>
            ) : null}
            {previewData?.message ? <p className="text-sm text-foreground">{previewData.message}</p> : null}
          </div>

          <PlanTable rows={rows} />

          {willCancel.length > 0 ? (
            <div className="rounded-xl border border-border/70 bg-muted/40 p-3 text-sm">
              <p className="font-medium text-foreground">Payment links that will be cancelled:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {willCancel.map((item) => (
                  <li key={item.id || item.installment}>{describeCancelledLink(item)}</li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-muted-foreground">You can send fresh links from the Payments tab after saving.</p>
            </div>
          ) : null}
          {previewData?.linksUnknown ? (
            <p className="text-sm text-amber-800 dark:text-amber-300">
              The open payment links could not be checked right now, so saving may not work. Try again in a minute.
            </p>
          ) : null}
          {shareLine ? <p className="text-sm text-muted-foreground">{shareLine}</p> : null}

          <div className="space-y-1.5">
            <Label htmlFor="pm-price-reason">Reason (required)</Label>
            <Textarea
              id="pm-price-reason"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setSaveError("");
              }}
              rows={3}
              maxLength={PRICE_REASON_MAX}
              disabled={saving}
              placeholder="For example: the client added online payments to the scope."
              aria-describedby="pm-price-reason-hint"
            />
            <p id="pm-price-reason-hint" className="text-xs text-muted-foreground">
              The client sees this in the project chat. {reasonText.length}/{PRICE_REASON_MAX}
            </p>
          </div>

          {saveError ? (
            <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {saveError}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="rounded-full" disabled={saving} onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className="rounded-full" disabled={!canSave} onClick={save}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {saving ? "Saving..." : "Save new price"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

ChangePriceDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  projectId: PropTypes.string.isRequired,
  currentPrice: PropTypes.number,
  currentPlan: PropTypes.object,
  spent: PropTypes.number,
  onSaved: PropTypes.func,
  onSendLink: PropTypes.func,
};

export default ChangePriceDialog;
