// Payments tab of the PM project page: the price with "Change price", the payment tracker with its
// send / cancel link actions (AiPmPaymentTracker) and the refunds card.
import PropTypes from "prop-types";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import Info from "lucide-react/dist/esm/icons/info";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import { paidText } from "@/modules/project-manager/services/pm-project-health-api";
import { AiPmPaymentTracker } from "@/modules/project-manager/components/AiPmPaymentTracker";
import { ProjectRefundsCard } from "@/components/features/refunds/ProjectRefundsCard";
import { Button } from "@/components/ui/button";

export function ProjectPaymentsPanel({
  projectId,
  price = null,
  plan = null,
  paid = 0,
  priceDisabledReason = "",
  onChangePrice,
  onChanged,
}) {
  const withGst = Number(plan?.totalAmountWithGst);
  const bypassed = Boolean(plan?.isSubadminBypassed);
  // The same words as the payment tracker below: "Paid ₹3,600 + GST (₹4,248 in total)".
  const paidWithGst = Number(plan?.paidTotalWithGst) || null;

  return (
    <div className="space-y-5">
      <section
        aria-labelledby="pm-price-title"
        className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-5"
      >
        <div className="flex min-w-0 items-start gap-3">
          <IndianRupee className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h3 id="pm-price-title" className="text-sm font-medium text-muted-foreground">
              Project price
            </h3>
            <p className="text-lg font-semibold text-foreground">
              {price ? `${formatRupees(price)} before GST` : "No price set yet"}
            </p>
            {price && Number.isFinite(withGst) && withGst > 0 ? (
              <p className="text-xs text-muted-foreground">{formatRupees(withGst)} with GST</p>
            ) : null}
            {!bypassed && paid > 0 ? (
              <p className="text-xs text-muted-foreground">{paidText({ base: paid, total: paidWithGst })}</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button type="button" variant="outline" className="rounded-full" disabled={Boolean(priceDisabledReason)} onClick={onChangePrice}>
            Change price
          </Button>
          {priceDisabledReason ? <p className="text-xs text-muted-foreground">{priceDisabledReason}</p> : null}
        </div>
      </section>

      <p className="flex items-start gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>Payment links need the server&apos;s AI PM switch on. Ask an admin if sending fails.</span>
      </p>

      <AiPmPaymentTracker projectId={projectId} onChanged={onChanged} />

      <ProjectRefundsCard projectId={projectId} onSpentChange={onChanged} className="rounded-2xl border border-border/70 shadow-xs" />
    </div>
  );
}

ProjectPaymentsPanel.propTypes = {
  projectId: PropTypes.string.isRequired,
  price: PropTypes.number,
  plan: PropTypes.object,
  paid: PropTypes.number,
  priceDisabledReason: PropTypes.string,
  onChangePrice: PropTypes.func.isRequired,
  onChanged: PropTypes.func,
};

export default ProjectPaymentsPanel;
