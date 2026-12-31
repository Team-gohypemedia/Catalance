import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import format from "date-fns/format";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import {
  REFUND_STATUS_LABELS,
  bankRefundPayments,
  formatInrPaise,
  keyModeLine,
  paymentAmountLabel,
  paymentReasonText,
  paymentStateLabel,
  projectRefundsApi,
  refundablePayments,
} from "@/shared/lib/project-refunds";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProjectRefundDialog } from "./ProjectRefundDialog";

const STATUS_STYLES = {
  PROCESSED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  PENDING: "border-amber-200 bg-amber-50 text-amber-700",
  CREATING: "border-amber-200 bg-amber-50 text-amber-700",
  FAILED: "border-red-200 bg-red-50 text-red-700",
};

const ROLE_LABELS = { ADMIN: "Admin", PROJECT_MANAGER: "Project manager" };

const formatWhen = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : format(date, "d MMM yyyy, h:mm a");
};

const HISTORY_PREVIEW = 4;

const formatDay = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : format(date, "d MMM yyyy");
};

/**
 * "Refunds" card for the admin project page and the PM project page (ADMIN or this project's PM only; others see
 * nothing). Payments with what can still be refunded, the Refund button, and the history with reasons and status.
 * ?refund=1 in the URL opens the refund window (link used by the AI PM decision buttons).
 */
export const ProjectRefundsCard = ({ projectId, onSpentChange, className = "" }) => {
  const { authFetch } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const openedFromLink = useRef(false);
  const lastSpent = useRef(null);
  // The page may pass a new function on every render: keep it in a ref so loading does not re-run.
  const onSpentChangeRef = useRef(onSpentChange);
  useEffect(() => {
    onSpentChangeRef.current = onSpentChange;
  });

  const applyOverview = useCallback((next) => {
    if (!next) return;
    setOverview(next);
    const spent = Number(next?.project?.spent);
    if (Number.isFinite(spent)) {
      if (lastSpent.current !== null && lastSpent.current !== spent) onSpentChangeRef.current?.(spent);
      lastSpent.current = spent;
    }
  }, []);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      applyOverview(await projectRefundsApi.get(authFetch, projectId));
      setLoadError(null);
    } catch (error) {
      if (error?.status === 401 || error?.status === 403 || error?.status === 404) setHidden(true);
      else setLoadError(error?.message || "Refunds could not load.");
    }
  }, [applyOverview, authFetch, projectId]);

  useEffect(() => {
    setHidden(false);
    setOverview(null);
    lastSpent.current = null;
    load();
  }, [load]);

  // ?refund=1 opens the refund window once the payments are loaded.
  const wantsDialog = searchParams.get("refund") === "1";
  useEffect(() => {
    if (wantsDialog && overview && !openedFromLink.current) {
      openedFromLink.current = true;
      setDialogOpen(true);
    }
  }, [wantsDialog, overview]);

  const setOpen = (next) => {
    setDialogOpen(next);
    if (!next && searchParams.get("refund")) {
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          params.delete("refund");
          return params;
        },
        { replace: true }
      );
    }
  };

  const checkStatus = async () => {
    if (checking) return;
    setChecking(true);
    try {
      applyOverview(await projectRefundsApi.sync(authFetch, projectId));
      toast.success("Checked with Razorpay.");
    } catch (error) {
      toast.error(error?.message || "Could not check with Razorpay.");
    } finally {
      setChecking(false);
    }
  };

  if (hidden || !projectId) return null;

  if (!overview) {
    if (!loadError) return null;
    return (
      <Card className={className}>
        <CardContent className="flex items-center justify-between gap-3 p-5">
          <p className="text-xs text-muted-foreground">Refunds: {loadError}</p>
          <Button variant="outline" size="sm" className="rounded-full" onClick={load}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const payments = overview.payments || [];
  const refunds = overview.refunds || [];
  // round 6 (R1): a payment Razorpay no longer refunds can still be recorded as refunded by bank transfer.
  const canRefundNow = refundablePayments(overview).length > 0 || bankRefundPayments(overview).length > 0;
  const unfinished = refunds.some((refund) => refund.status === "CREATING" || refund.status === "PENDING");
  const keysLine = keyModeLine(overview);
  const paidPaise = Number(overview.totals?.paidPaise || 0);
  const fromRecordsPaise = Number(overview.totals?.fromRecordsPaise || 0);
  const shown = showAll ? refunds : refunds.slice(0, HISTORY_PREVIEW);
  const released = Number(overview.expertPayouts?.payments || 0) + Number(overview.expertPayouts?.payoutRequests || 0);

  return (
    <Card className={className}>
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <RotateCcw className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-foreground">Refunds</h3>
              <p className="text-xs text-muted-foreground">
                Paid {formatInrPaise(paidPaise)}
                {fromRecordsPaise > 0 ? (fromRecordsPaise >= paidPaise ? " (our records)" : ` (${formatInrPaise(fromRecordsPaise)} from our records)`) : ""}
                {" · "}Refunded {formatInrPaise(overview.totals?.refundedPaise)}
                {Number(overview.totals?.inProgressPaise || 0) > 0 ? ` · Processing ${formatInrPaise(overview.totals.inProgressPaise)}` : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {unfinished && (
              <Button variant="ghost" size="sm" className="rounded-full" onClick={checkStatus} disabled={checking} title="Check status with Razorpay">
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                <span className="sr-only">Check status</span>
              </Button>
            )}
            <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen(true)} disabled={!canRefundNow}>
              Refund
            </Button>
          </div>
        </div>
        {!canRefundNow && payments.length > 0 && (
          <p className="text-[11px] text-muted-foreground">Refund is off: no payment here can be refunded right now. The reason is under each payment.</p>
        )}

        {overview.hints?.noExpertAfter48h && (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            No expert is assigned 48 hours after the payment. Our rule: the 20% is refunded in full.
          </p>
        )}
        {fromRecordsPaise > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {"Amounts marked \"our records\" come from Catalance's own payment records. Razorpay did not confirm them, so they can't be refunded here."}
          </p>
        )}
        {payments.length === 0 && <p className="text-xs text-muted-foreground">No online payment on this project yet.</p>}
        {payments.length > 0 && (
          <div className="space-y-2">
            {payments.map((payment) => {
              // round 6 (R1): each payment says why it can't be refunded (its own reason, Razorpay's words below it).
              const reason = paymentReasonText(payment);
              return (
                <div key={payment.key} className="space-y-0.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-muted-foreground">
                      {[
                        paymentAmountLabel(payment),
                        payment.installment ? `Part ${payment.installment}` : null,
                        formatDay(payment.paidAt) || null,
                        payment.sourceLabel,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="shrink-0 font-medium text-foreground">{paymentStateLabel(payment)}</span>
                  </div>
                  {reason && <p className={payment.problem ? "text-[11px] text-amber-700 dark:text-amber-400" : "text-[11px] text-muted-foreground"}>{reason}</p>}
                  {payment.problem && payment.problemDetail && (
                    <p className="text-[11px] text-muted-foreground">Razorpay said: {payment.problemDetail}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {keysLine && (
          <div className="space-y-0.5 text-[11px] text-muted-foreground">
            <p>{keysLine}</p>
            {overview.razorpayKeys?.note && <p>{overview.razorpayKeys.note}</p>}
          </div>
        )}

        {refunds.length > 0 && (
          <div className="space-y-2">
            {shown.map((refund) => (
              <div key={refund.id} className="rounded-2xl border border-border/50 bg-muted/20 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    {formatInrPaise(refund.amountPaise)}
                    <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">{refund.kind === "PARTIAL" ? "part" : "full"}</span>
                  </span>
                  <Badge variant="outline" className={STATUS_STYLES[refund.status] || ""}>
                    {refund.checking ? "Checking with Razorpay" : REFUND_STATUS_LABELS[refund.status] || refund.status}
                  </Badge>
                </div>
                {refund.reason && <p className="mt-1 line-clamp-2 text-xs text-foreground">{refund.reason}</p>}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {[
                    refund.requestedBy?.name
                      ? `${refund.requestedBy.name}${ROLE_LABELS[refund.requestedBy.role] ? ` (${ROLE_LABELS[refund.requestedBy.role]})` : ""}`
                      : null,
                    formatWhen(refund.createdAt),
                    refund.method === "BANK_TRANSFER"
                      ? `Bank transfer${refund.bankReference ? ` (ref ${refund.bankReference})` : ""}`
                      : refund.sourceLabel,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {refund.status === "FAILED" && refund.failureReason && <p className="mt-1 text-[11px] text-red-600">{refund.failureReason}</p>}
                {Number(refund.spentDelta || 0) > 0 && (
                  <p className="mt-1 text-[11px] text-muted-foreground">Paid total lowered by {formatInrPaise(refund.spentDelta * 100)}.</p>
                )}
              </div>
            ))}
            {refunds.length > HISTORY_PREVIEW && (
              <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => setShowAll((value) => !value)}>
                {showAll ? "Show less" : `Show all ${refunds.length} refunds`}
              </button>
            )}
          </div>
        )}

        {released > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Expert payouts already released: {formatInrPaise(released * 100)}. Refunds never change them.
          </p>
        )}
      </CardContent>

      <ProjectRefundDialog
        open={dialogOpen}
        onOpenChange={setOpen}
        projectId={projectId}
        overview={overview}
        onDone={(data) => {
          if (data?.overview) applyOverview(data.overview);
          else load();
        }}
      />
    </Card>
  );
};

export default ProjectRefundsCard;
