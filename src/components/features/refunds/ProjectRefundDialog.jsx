import { useEffect, useMemo, useState } from "react";
import format from "date-fns/format";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import {
  BANK_NOTICE_NOTE,
  CLIENT_NOTICE_NOTE,
  REASON_MAX_LENGTH,
  REFUND_REASON_PRESETS,
  bankRefundPayments,
  describeRefundEffect,
  formatInrPaise,
  isBankRefundPayment,
  newRefundKey,
  paymentAmountLabel,
  paymentReasonText,
  projectRefundsApi,
  refundableAmountOf,
  refundablePayments,
  validateRefundForm,
} from "@/shared/lib/project-refunds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const formatDay = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : format(date, "d MMM yyyy");
};

const paymentLine = (payment) =>
  [paymentAmountLabel(payment), payment.installment ? `Part ${payment.installment}` : null, formatDay(payment.paidAt), payment.sourceLabel]
    .filter(Boolean)
    .join(" · ");

const blockedText = (payment) => {
  const reason = paymentReasonText(payment); // round 6 (R1): the server's own line for this payment
  if (reason) return reason;
  if (payment.inProgress) return "A refund of this payment is being processed.";
  if (Number(payment.refundablePaise || 0) <= 0) return "Already refunded in full.";
  return "Less than ₹1 left to refund.";
};

/**
 * Refund one client payment: choose the payment, full or part, the reason (the client sees it), then confirm.
 * Each opening gets its own idempotency key, so a double click or a retry never refunds twice.
 */
export const ProjectRefundDialog = ({ open, onOpenChange, projectId, overview, onDone }) => {
  const { authFetch } = useAuth();
  const payments = useMemo(() => (Array.isArray(overview?.payments) ? overview.payments : []), [overview]);
  // round 6 (R1): + payments Razorpay no longer refunds (older than 180 days), recorded as a bank transfer
  const refundable = useMemo(() => [...refundablePayments(overview), ...bankRefundPayments(overview)], [overview]);
  const blocked = useMemo(() => payments.filter((payment) => !refundable.includes(payment)), [payments, refundable]);

  const [step, setStep] = useState("form");
  const [paymentKey, setPaymentKey] = useState("");
  const [mode, setMode] = useState("full");
  const [amountText, setAmountText] = useState("");
  const [reason, setReason] = useState("");
  const [bankReference, setBankReference] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refundKey, setRefundKey] = useState(() => newRefundKey());

  useEffect(() => {
    if (!open) return;
    setStep("form");
    setPaymentKey((current) => (refundable.some((payment) => payment.key === current) ? current : refundable[0]?.key || ""));
    setMode("full");
    setAmountText("");
    setReason("");
    setBankReference("");
    setError("");
    setRefundKey(newRefundKey());
    // Only when the dialog opens: later overview refreshes keep what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const payment = refundable.find((entry) => entry.key === paymentKey) || null;
  const bank = isBankRefundPayment(payment);
  const left = refundableAmountOf(payment);
  const check = validateRefundForm({ payment, mode, amountText, reason, bankReference });
  const effect = check.ok ? describeRefundEffect({ payment, amountPaise: check.amountPaise }) : "";

  const review = () => {
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError("");
    setStep("confirm");
  };

  const submit = async () => {
    if (!check.ok || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const data = await projectRefundsApi.create(authFetch, projectId, {
        paymentKey: payment.key,
        full: check.full,
        amount: check.full ? null : check.amountPaise / 100,
        reason: check.reason,
        idempotencyKey: refundKey,
        ...(check.bank ? { method: "BANK_TRANSFER", bankReference: check.bankReference } : {}),
      });
      const refund = data?.refund || {};
      if (refund.status === "FAILED") {
        setRefundKey(newRefundKey());
        setError(refund.failureReason || "The refund failed. Nothing was refunded.");
        setStep("form");
        onDone?.(data, { closed: false });
        return;
      }
      if (refund.status === "PROCESSED" && refund.method === "BANK_TRANSFER") {
        toast.success(`Bank transfer of ${formatInrPaise(refund.amountPaise)} recorded. The client has been told.`);
      } else if (refund.status === "PROCESSED") toast.success(`Refunded ${formatInrPaise(refund.amountPaise)}. The client has been told.`);
      else if (refund.status === "PENDING") toast.success(`Refund of ${formatInrPaise(refund.amountPaise)} sent to Razorpay. It is being processed.`);
      else toast.warning("Razorpay has not answered yet. We keep checking: refresh in a minute and do not refund again.");
      onDone?.(data, { closed: true });
      onOpenChange(false);
    } catch (requestError) {
      // A 4xx answer is final: the next try is a new refund. No answer / 5xx: keep the key (a retry is safe).
      if (requestError?.status && requestError.status < 500) setRefundKey(newRefundKey());
      setError(requestError?.message || "The refund could not be sent. Please try again.");
      setStep("form");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!submitting ? onOpenChange(next) : null)}>
      <DialogContent className="max-w-xl rounded-2xl">
        <DialogHeader>
          <DialogTitle>{step === "confirm" ? (bank ? "Confirm the bank transfer record" : "Confirm the refund") : "Refund the client"}</DialogTitle>
          <DialogDescription>
            {step === "confirm"
              ? bank
                ? "This records a bank transfer you have already sent. Nothing goes through Razorpay. This can't be undone."
                : "The money goes back through Razorpay. This can't be undone."
              : "Refund a payment in full or in part. Talk to the client first; write the reason they will see."}
          </DialogDescription>
        </DialogHeader>

        {step === "form" ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Payment</Label>
              {refundable.length === 0 ? (
                <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">No payment can be refunded right now.</p>
              ) : (
                <div className="space-y-2" role="radiogroup" aria-label="Payment to refund">
                  {refundable.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      role="radio"
                      aria-checked={entry.key === paymentKey}
                      onClick={() => {
                        setPaymentKey(entry.key);
                        if (entry.fullOnly) setMode("full");
                      }}
                      className={`w-full rounded-xl border p-3 text-left transition-colors ${
                        entry.key === paymentKey ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">{paymentLine(entry)}</span>
                        {entry.refundRequested && (
                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">
                            Refund asked
                          </Badge>
                        )}
                        {isBankRefundPayment(entry) && (
                          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-700">
                            Bank transfer
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {isBankRefundPayment(entry) ? "Can record" : "Can refund"} {formatInrPaise(refundableAmountOf(entry))}
                        {Number(entry.refundedPaise || 0) > 0 ? ` · already refunded ${formatInrPaise(entry.refundedPaise)}` : ""}
                      </p>
                      {isBankRefundPayment(entry) && (
                        <p className="mt-1 text-[11px] text-muted-foreground">{paymentReasonText(entry)}</p>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {blocked.length > 0 && (
                <div className="space-y-1">
                  {blocked.map((entry) => (
                    <p key={entry.key} className="text-xs text-muted-foreground">
                      {paymentLine(entry)}: {blockedText(entry)}
                    </p>
                  ))}
                </div>
              )}
            </div>

            {payment && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">How much</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={mode === "full" ? "default" : "outline"}
                    className="rounded-xl"
                    onClick={() => setMode("full")}
                  >
                    Full ({formatInrPaise(left)})
                  </Button>
                  <Button
                    type="button"
                    variant={mode === "partial" ? "default" : "outline"}
                    className="rounded-xl"
                    disabled={payment.fullOnly}
                    onClick={() => setMode("partial")}
                  >
                    Part
                  </Button>
                </div>
                {payment.fullOnly && (
                  <p className="text-xs text-muted-foreground">A WhatsApp 20% paid before the hire can only be refunded in full.</p>
                )}
                {mode === "partial" && !payment.fullOnly && (
                  <div className="space-y-1">
                    <Input
                      inputMode="decimal"
                      placeholder={`Amount in ₹ (up to ${formatInrPaise(left)})`}
                      value={amountText}
                      onChange={(event) => setAmountText(event.target.value)}
                      aria-label="Amount to refund in rupees"
                    />
                    <p className="text-xs text-muted-foreground">Includes GST, the same way the client paid.</p>
                  </div>
                )}
              </div>
            )}

            {bank && (
              <div className="space-y-2">
                <Label htmlFor="refund-bank-reference" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Bank transfer reference (UTR)
                </Label>
                <Input
                  id="refund-bank-reference"
                  value={bankReference}
                  maxLength={60}
                  onChange={(event) => setBankReference(event.target.value)}
                  placeholder="For example: NEFT or IMPS reference from your bank"
                />
                <p className="text-xs text-muted-foreground">Send the money from the bank first, then record it here.</p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="refund-reason" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Reason (the client sees this)
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {REFUND_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReason(preset)}
                    className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <Textarea
                id="refund-reason"
                value={reason}
                maxLength={REASON_MAX_LENGTH}
                onChange={(event) => setReason(event.target.value)}
                placeholder="For example: We could not assign an expert in time"
                rows={3}
              />
            </div>

            {effect && <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">{effect}</p>}
            {error && (
              <p className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {error}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-border bg-muted/30 p-4">
              <p className="text-2xl font-bold text-foreground">{formatInrPaise(check.amountPaise)}</p>
              <p className="mt-1 text-xs text-muted-foreground">from {payment ? paymentLine(payment) : ""}</p>
              {bank && check.bankReference && <p className="mt-1 text-xs text-muted-foreground">Bank transfer reference: {check.bankReference}</p>}
              <p className="mt-3 text-sm text-foreground">“{check.reason}”</p>
            </div>
            {effect && <p className="text-xs text-muted-foreground">{effect}</p>}
            <p className="text-xs text-muted-foreground">{bank ? BANK_NOTICE_NOTE : CLIENT_NOTICE_NOTE}</p>
          </div>
        )}

        <DialogFooter className="gap-2">
          {step === "form" ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={review} disabled={!payment}>
                Review refund
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep("form")} disabled={submitting}>
                Back
              </Button>
              <Button variant="destructive" onClick={submit} disabled={submitting || !check.ok}>
                {submitting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                {submitting
                  ? bank
                    ? "Recording..."
                    : "Refunding..."
                  : bank
                    ? `Record bank refund of ${formatInrPaise(check.amountPaise)}`
                    : `Confirm refund of ${formatInrPaise(check.amountPaise)}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ProjectRefundDialog;
