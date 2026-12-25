import React, { useEffect, useState, useSyncExternalStore } from "react";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/shared/lib/currency";
import {
  getPaymentMethodChoiceRequest,
  registerPaymentMethodChooserHost,
  resolvePaymentMethodChoice,
  subscribePaymentMethodChoice,
} from "@/shared/lib/payment-method-choice";

const GST_RATE = 0.18;

const dialogContentClassName =
  "border border-border bg-background text-foreground shadow-[0_28px_84px_-48px_rgba(0,0,0,0.4)] dark:shadow-[0_28px_84px_-48px_rgba(0,0,0,1)] sm:max-w-md rounded-[24px]";
const secondaryButtonClassName =
  "rounded-full border border-border bg-background text-foreground hover:bg-muted hover:text-foreground dark:border-white/12 dark:bg-white/[0.03] dark:text-white dark:hover:bg-white/[0.06]";
const optionClassName =
  "group flex w-full items-center gap-3 rounded-[16px] border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";

const ChooserBody = ({ details }) => {
  const [step, setStep] = useState("choose");
  const installment = details?.installment || null;
  const projectTitle = String(details?.projectTitle || "").trim();
  const amount = Math.max(0, Math.round(Number(installment?.amount) || 0));
  const gstAmount = Math.round(amount * GST_RATE);
  const label = installment?.label || "Payment due";
  const startsProject = Number(installment?.sequence) === 1;
  const subject = projectTitle ? `${label} for "${projectTitle}"` : label;

  if (step === "confirm") {
    return (
      <>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg font-semibold text-foreground">
            Mark as received without Razorpay?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
            No money will be collected.{" "}
            {amount > 0 ? `${formatINR(amount)} (${subject})` : subject} will be marked as paid
            {startsProject ? " and the project will start." : "."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-300">
          Subadmin only. Your name is saved with this payment in the admin log.
        </p>
        <AlertDialogFooter className="mt-2 gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            className={secondaryButtonClassName}
            onClick={() => setStep("choose")}
          >
            Back
          </Button>
          <Button
            type="button"
            className="rounded-full bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={() => resolvePaymentMethodChoice("manual")}
          >
            <CheckCircle2 className="h-4 w-4" />
            Mark as received
          </Button>
        </AlertDialogFooter>
      </>
    );
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="text-lg font-semibold text-foreground">
          How do you want to pay?
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm leading-6 text-muted-foreground">
          {projectTitle ? `${projectTitle} · ${label}` : label}
          {amount > 0 ? ` · ${formatINR(amount)} + GST` : ""}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <div className="space-y-2.5">
        <button type="button" className={optionClassName} onClick={() => resolvePaymentMethodChoice("razorpay")}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CreditCard className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">Pay with Razorpay</span>
            <span className="block text-xs leading-5 text-muted-foreground">
              {amount > 0
                ? `Normal checkout: ${formatINR(amount + gstAmount)} incl. 18% GST.`
                : "Normal checkout with 18% GST."}
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </button>

        <button type="button" className={optionClassName} onClick={() => setStep("confirm")}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
            <CheckCircle2 className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-foreground">Without Razorpay</span>
            <span className="block text-xs leading-5 text-muted-foreground">
              No payment is taken.{" "}
              {amount > 0 ? `${formatINR(amount)} is marked as received.` : "The due payment is marked as received."}
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>

      <AlertDialogFooter className="mt-2">
        <Button
          type="button"
          variant="outline"
          className={secondaryButtonClassName}
          onClick={() => resolvePaymentMethodChoice(null)}
        >
          Cancel
        </Button>
      </AlertDialogFooter>
    </>
  );
};

/** Mounted once (main.jsx). Shows the subadmin "with / without Razorpay" choice. */
const PaymentMethodChooser = () => {
  const request = useSyncExternalStore(
    subscribePaymentMethodChoice,
    getPaymentMethodChoiceRequest,
    () => null,
  );

  useEffect(() => registerPaymentMethodChooserHost(), []);

  return (
    <AlertDialog
      open={Boolean(request)}
      onOpenChange={(open) => {
        if (!open) resolvePaymentMethodChoice(null);
      }}
    >
      <AlertDialogContent className={dialogContentClassName}>
        {request ? <ChooserBody key={request.id} details={request.details} /> : null}
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default PaymentMethodChooser;
