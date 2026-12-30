import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import FileText from "lucide-react/dist/esm/icons/file-text";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";

// Beside a WhatsApp Inbox chat (GET /admin/whatsapp/conversations/:phone/lead): the proposal the bot
// made (title, the two options, the one picked, the amount) and how the payment stands (the 20% link
// sent, paid or failed; the project's installments once there is a project with an accepted proposal).

const inr = (amount) => (Number.isFinite(Number(amount)) ? `₹${Math.round(Number(amount)).toLocaleString("en-IN")}` : "");
const when = (value) => (value ? new Date(value).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

const OPTION_LABELS = { recommended: "Recommended", basic: "Smaller start", custom: "Custom" };

const LINK_STATES = {
  sent: { label: "Link sent", className: "border-sky-500/30 bg-sky-500/10 text-sky-700" },
  paid: { label: "Paid", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700" },
  failed: { label: "Failed", className: "border-red-500/30 bg-red-500/10 text-red-700" },
  expired: { label: "Expired", className: "border-amber-500/30 bg-amber-500/10 text-amber-700" },
  cancelled: { label: "Cancelled", className: "border-muted-foreground/30 text-muted-foreground" },
  refund_pending: { label: "Refund pending", className: "border-amber-500/30 bg-amber-500/10 text-amber-700" },
  refunded: { label: "Refunded", className: "border-muted-foreground/30 text-muted-foreground" },
};

const INSTALLMENT_STATES = {
  PAID: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700",
  DUE: "border-amber-500/30 bg-amber-500/10 text-amber-700",
  UPCOMING: "border-muted-foreground/30 text-muted-foreground",
};

function Section({ icon: Icon, title, children }) {
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
      </p>
      {children}
    </div>
  );
}

function OptionRow({ id, option, chosen }) {
  if (!option) return null;
  const picked = chosen === id;
  return (
    <div className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs ${picked ? "border-emerald-500/50 bg-emerald-500/10" : ""}`}>
      <span className={picked ? "font-semibold" : ""}>
        {OPTION_LABELS[id] || id}
        {picked ? " (picked)" : ""}
      </span>
      <span className="font-medium">
        {inr(option.amount)}
        {option.unit === "month" ? " a month" : ""} + GST
      </span>
    </div>
  );
}

export default function InboxLeadPanel({ lead, loading, error, onRefresh, className = "" }) {
  const proposal = lead?.proposal || null;
  const prepayments = lead?.payment?.prepayments || [];
  const installments = lead?.payment?.installments || null;

  return (
    <div className={`flex min-h-0 flex-col overflow-y-auto bg-card ${className}`}>
      <div className="flex items-center justify-between border-b p-3">
        <span className="text-sm font-semibold">Lead</span>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onRefresh} disabled={loading} aria-label="Refresh the lead">
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
        </Button>
      </div>

      <div className="space-y-5 p-3">
        {error ? <p className="text-xs text-red-600">{error}</p> : null}

        <Section icon={FileText} title="Proposal">
          {!proposal ? (
            <p className="text-xs text-muted-foreground">{loading ? "Loading…" : "No proposal yet."}</p>
          ) : (
            <div className="space-y-2">
              <div>
                <p className="text-sm font-medium leading-snug">{proposal.title || proposal.service || "Proposal"}</p>
                <p className="text-xs text-muted-foreground">
                  {[proposal.service, proposal.engine === "sales_bot" ? "Sales Bot" : proposal.engine === "bot_control" ? "Bot Control" : null, when(proposal.madeAt)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <OptionRow id="recommended" option={proposal.options?.recommended} chosen={proposal.chosenOption} />
              <OptionRow id="basic" option={proposal.options?.basic} chosen={proposal.chosenOption} />
              {proposal.amount ? (
                <p className="text-xs">
                  Amount: <span className="font-semibold">{inr(proposal.amount)}</span> + 18% GST
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">No option picked yet.</p>
              )}
              {proposal.projectStatus ? <p className="text-xs text-muted-foreground">Project: {String(proposal.projectStatus).toLowerCase().replace(/_/g, " ")}</p> : null}
            </div>
          )}
        </Section>

        <Section icon={CreditCard} title="Payment">
          {!prepayments.length && !installments ? (
            <p className="text-xs text-muted-foreground">{loading ? "Loading…" : "No payment link sent yet."}</p>
          ) : null}
          {prepayments.map((entry, index) => {
            const state = LINK_STATES[entry.status] || { label: entry.status || "Unknown", className: "" };
            return (
              <div key={`${entry.projectId}-${entry.sentAt}-${index}`} className="space-y-1 rounded-md border px-2.5 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">20% advance{entry.installment > 1 ? ` (part ${entry.installment})` : ""}</span>
                  <Badge variant="outline" className={`text-[10px] ${state.className}`}>
                    {state.label}
                  </Badge>
                </div>
                <p>
                  {inr(entry.totalAmount)} with GST
                  {entry.clientPrice ? <span className="text-muted-foreground"> · of {inr(entry.clientPrice)}</span> : null}
                </p>
                <p className="text-muted-foreground">
                  Sent {when(entry.sentAt)}
                  {entry.paidAt ? ` · paid ${when(entry.paidAt)}` : ""}
                </p>
              </div>
            );
          })}
          {installments ? (
            <div className="space-y-1.5">
              <p className="text-xs">
                Paid {inr(installments.paid)} of {inr(installments.total)}
              </p>
              {installments.summary ? <p className="text-xs text-muted-foreground">{installments.summary}</p> : null}
              {installments.list.map((entry) => (
                <div key={entry.sequence} className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs">
                  <span className="min-w-0 truncate">
                    {entry.percentage}% · {inr(entry.totalWithGst)}
                    {entry.label ? <span className="text-muted-foreground"> · {entry.label}</span> : null}
                  </span>
                  <Badge variant="outline" className={`shrink-0 text-[10px] ${INSTALLMENT_STATES[entry.status] || ""}`}>
                    {String(entry.status || "").toLowerCase()}
                  </Badge>
                </div>
              ))}
            </div>
          ) : null}
        </Section>
      </div>
    </div>
  );
}
