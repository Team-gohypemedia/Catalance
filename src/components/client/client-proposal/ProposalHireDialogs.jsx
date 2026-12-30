import React, { memo } from "react";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/shared/lib/currency";
import { resolveKickoffAmount } from "@/shared/lib/project-pricing";
import { resolveProposalTitle } from "./proposal-utils.js";

export const PAYMENT_GUARANTEE_COPY =
  "Your project is protected by our money-back guarantee. Pay the rest only after you approve.";

const dialogContentClassName =
  "border border-border bg-background text-foreground shadow-[0_28px_84px_-48px_rgba(0,0,0,0.4)] dark:shadow-[0_28px_84px_-48px_rgba(0,0,0,1)] sm:max-w-md rounded-[24px]";
const cancelClassName =
  "border border-border bg-background text-foreground hover:bg-muted hover:text-foreground dark:border-white/12 dark:bg-white/[0.03] dark:text-white dark:hover:bg-white/[0.06] dark:hover:text-white rounded-full";

const resolveClientPrice = (proposal = {}) => {
  const candidates = [proposal?.clientPrice, proposal?.budget, proposal?.amount];
  for (const candidate of candidates) {
    const value = Number(String(candidate ?? "").replace(/[^0-9.]/g, ""));
    if (Number.isFinite(value) && value > 0) return Math.round(value);
  }
  return 0;
};

const AmountRow = ({ label, amount, emphasize = false }) => (
  <div className="flex items-center justify-between gap-3 text-sm">
    <span className="text-muted-foreground">{label}</span>
    <span className={emphasize ? "font-semibold text-foreground" : "font-medium text-foreground"}>
      {amount > 0 ? `${formatINR(amount)} + 18% GST` : "To be confirmed"}
    </span>
  </div>
);

export const HireQuoteDialog = memo(function HireQuoteDialog({
  candidate,
  isHiring,
  onOpenChange,
  onConfirm,
}) {
  const invitee = candidate?.invitee || null;
  const clientPrice = Number(invitee?.clientPrice) || 0;

  return (
    <AlertDialog open={Boolean(invitee)} onOpenChange={onOpenChange}>
      <AlertDialogContent className={dialogContentClassName}>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg font-semibold text-foreground">
            Hire {invitee?.name || "this expert"}?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
            {invitee?.name || "This expert"} will deliver{" "}
            {resolveProposalTitle(candidate?.proposal || {}) || "your project"}. You pay a
            small first payment to start.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2 rounded-[16px] border border-border/70 bg-muted/30 p-3.5">
          <AmountRow label="Project price" amount={clientPrice} emphasize />
          <AmountRow label="First payment" amount={resolveKickoffAmount(clientPrice, candidate?.proposal?.project || candidate?.proposal || null)} />
        </div>
        <AlertDialogFooter className="gap-2 sm:gap-0 mt-2">
          <AlertDialogCancel className={cancelClassName} disabled={isHiring}>
            Cancel
          </AlertDialogCancel>
          <Button
            type="button"
            className="rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
            disabled={isHiring}
            onClick={onConfirm}
          >
            {isHiring ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Hire Now
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
});

export const PayAndStartDialog = memo(function PayAndStartDialog({
  proposal,
  isProcessing,
  onOpenChange,
  onPay,
}) {
  const clientPrice = resolveClientPrice(proposal || {});
  // The project's own first part when the proposal carries its plan, else 20%.
  const kickoffAmount = resolveKickoffAmount(clientPrice, proposal?.project || proposal || null);
  const expertName = proposal?.recipientName || "";

  return (
    <AlertDialog open={Boolean(proposal)} onOpenChange={onOpenChange}>
      <AlertDialogContent className={dialogContentClassName}>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg font-semibold text-foreground">
            {resolveProposalTitle(proposal || {}) || "Start your project"}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
            {expertName ? `${expertName} is ready to start. ` : ""}
            {PAYMENT_GUARANTEE_COPY}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2 rounded-[16px] border border-border/70 bg-muted/30 p-3.5">
          <AmountRow label="Project price" amount={clientPrice} />
          <AmountRow label="Pay now" amount={kickoffAmount} emphasize />
        </div>
        <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>Money-back guarantee</span>
        </div>
        <AlertDialogFooter className="gap-2 sm:gap-0 mt-2">
          <AlertDialogCancel className={cancelClassName} disabled={isProcessing}>
            Cancel
          </AlertDialogCancel>
          <Button
            type="button"
            className="rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
            disabled={isProcessing}
            onClick={() => onPay?.(proposal)}
          >
            {isProcessing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Pay &amp; Start
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
});
