import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import FileText from "lucide-react/dist/esm/icons/file-text";
import Send from "lucide-react/dist/esm/icons/send";
import Ban from "lucide-react/dist/esm/icons/ban";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";

// Beside a WhatsApp Inbox chat (GET /admin/whatsapp/conversations/:phone/lead): every proposal of this client,
// newest first, each with its own options, amount and payment links (sent, paid, failed...), so a new proposal
// never shows an older one's payment. Resend link sends that proposal's link again (a new one for the same
// price when it expired or was cancelled); Cancel link cancels an open link at Razorpay (never a paid one).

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
  none: { label: "No link yet", className: "border-muted-foreground/30 text-muted-foreground" },
};

const INSTALLMENT_STATES = {
  PAID: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700",
  DUE: "border-amber-500/30 bg-amber-500/10 text-amber-700",
  UPCOMING: "border-muted-foreground/30 text-muted-foreground",
};

// Why a resent link did not reach the chat, in plain words.
const NOT_SENT = {
  not_delivered: "WhatsApp did not deliver it.",
  send_failed: "Sending failed.",
  no_sender: "WhatsApp sending is not set up on this server.",
};
const notSentText = (reason) =>
  NOT_SENT[reason] ||
  "The client last wrote more than 24 hours ago and no approved template went out. Pick a payment reminder template in Admin → Sales Bot → Follow-ups, or copy the link and send it yourself.";

function StateBadge({ state }) {
  const view = LINK_STATES[state] || { label: state || "Unknown", className: "" };
  return (
    <Badge variant="outline" className={`shrink-0 text-[10px] ${view.className}`}>
      {view.label}
    </Badge>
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

function LinkRow({ entry, busy, onCancel }) {
  return (
    <div className="space-y-1 rounded-md border px-2.5 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{entry.installment > 1 ? `Part ${entry.installment}` : "First payment"}</span>
        <StateBadge state={entry.status} />
      </div>
      <p>
        {inr(entry.totalAmount)} with GST
        {entry.clientPrice ? <span className="text-muted-foreground"> · of {inr(entry.clientPrice)}</span> : null}
      </p>
      <p className="text-muted-foreground">
        Sent {when(entry.sentAt)}
        {entry.paidAt ? ` · paid ${when(entry.paidAt)}` : ""}
        {entry.cancelledByTeam ? " · cancelled by the team" : ""}
      </p>
      {entry.url || entry.canCancel ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {entry.url ? (
            <a href={entry.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
              <ExternalLink className="size-3" />
              Open link
            </a>
          ) : null}
          {entry.canCancel ? (
            <Button variant="outline" size="sm" className="ml-auto h-7 px-2 text-xs" disabled={busy} onClick={onCancel}>
              {busy ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Ban className="mr-1 size-3" />}
              Cancel link
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProposalCard({ proposal, busyKey, onResend, onCancel }) {
  const payment = proposal.payment || {};
  const links = payment.links || [];
  const installments = payment.installments || null;
  return (
    <div className={`space-y-2 rounded-lg border p-2.5 ${proposal.current ? "border-primary/40 bg-primary/5" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium leading-snug">{proposal.title || proposal.service || "Proposal"}</p>
          <p className="text-xs text-muted-foreground">
            {[proposal.service, proposal.engine === "sales_bot" ? "Sales Bot" : proposal.engine === "bot_control" ? "Bot Control" : null, when(proposal.madeAt)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {proposal.current ? (
            <Badge variant="outline" className="border-primary/40 text-[10px] text-primary">
              Now
            </Badge>
          ) : null}
          <StateBadge state={payment.state} />
        </div>
      </div>

      <OptionRow id="recommended" option={proposal.options?.recommended} chosen={proposal.chosenOption} />
      <OptionRow id="basic" option={proposal.options?.basic} chosen={proposal.chosenOption} />
      {proposal.amount ? (
        <p className="text-xs">
          Amount: <span className="font-semibold">{inr(proposal.amount)}</span>
          {proposal.unit === "month" ? " a month" : ""} + 18% GST
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">No option picked yet.</p>
      )}
      {proposal.status ? <p className="text-xs text-muted-foreground">Project: {String(proposal.status).toLowerCase().replace(/_/g, " ")}</p> : null}

      {links.map((entry) => (
        <LinkRow key={entry.id} entry={entry} busy={busyKey === `cancel:${entry.id}`} onCancel={() => onCancel(proposal, entry)} />
      ))}
      {!links.length ? <p className="text-xs text-muted-foreground">No payment link sent for this proposal.</p> : null}
      {payment.canResend ? (
        <Button variant="outline" size="sm" className="h-7 w-full text-xs" disabled={busyKey === `resend:${payment.resendId}`} onClick={() => onResend(proposal)}>
          {busyKey === `resend:${payment.resendId}` ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Send className="mr-1 size-3" />}
          Resend link
        </Button>
      ) : null}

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
    </div>
  );
}

export default function InboxLeadPanel({ lead, loading, error, onRefresh, className = "" }) {
  const { authFetch } = useAuth();
  const [busyKey, setBusyKey] = useState("");
  const [confirm, setConfirm] = useState(null); // { title, description, action, destructive, run }
  const proposals = Array.isArray(lead?.proposals) ? lead.proposals : [];
  const phone = lead?.phone || "";

  const post = async (prepaymentId, action) => {
    const res = await authFetch(`/admin/whatsapp/conversations/${encodeURIComponent(phone)}/payments/${encodeURIComponent(prepaymentId)}/${action}`, { method: "POST" });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.message || "That didn't work. Try again in a moment.");
    return data.data || {};
  };

  const run = async (key, work) => {
    setBusyKey(key);
    try {
      await work();
    } catch (err) {
      toast.error(err.message || "That didn't work.");
    } finally {
      setBusyKey("");
      onRefresh?.();
    }
  };

  const askResend = (proposal) => {
    const id = proposal.payment?.resendId;
    if (!id) return;
    setConfirm({
      title: "Send this proposal's payment link again?",
      description: `${proposal.title || "This proposal"}: the client gets its payment link on WhatsApp now. If the last link expired, failed or was cancelled, a new link for the same amount is made first. Other proposals are not changed.`,
      action: "Send link",
      run: () =>
        run(`resend:${id}`, async () => {
          const result = await post(id, "resend");
          if (result.sent) toast.success(result.via === "template" ? "Link sent with a WhatsApp template" : "Link sent on WhatsApp");
          else toast.warning(`The link is ready but it was not sent. ${notSentText(result.reason)}`);
        }),
    });
  };

  const askCancel = (proposal, entry) => {
    setConfirm({
      title: "Cancel this payment link?",
      description: `${proposal.title || "This proposal"}: the client can no longer pay ${inr(entry.totalAmount)} with this link. If they ask for it, the bot tells them the team will send it, and you get an alert. Use Resend link when it should be paid.`,
      action: "Cancel link",
      destructive: true,
      run: () =>
        run(`cancel:${entry.id}`, async () => {
          const result = await post(entry.id, "cancel");
          toast.success(result.status === "CANCELLED" ? "Link cancelled" : `The link was already ${String(result.status || "").toLowerCase()}`);
        }),
    });
  };

  return (
    <div className={`flex min-h-0 flex-col overflow-y-auto bg-card ${className}`}>
      <div className="flex items-center justify-between border-b p-3">
        <span className="text-sm font-semibold">Lead</span>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onRefresh} disabled={loading} aria-label="Refresh the lead">
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
        </Button>
      </div>

      <div className="space-y-3 p-3">
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <FileText className="size-3.5" />
          {proposals.length > 1 ? `Proposals (${proposals.length})` : "Proposal"}
        </p>
        {!proposals.length ? <p className="text-xs text-muted-foreground">{loading ? "Loading…" : "No proposal yet."}</p> : null}
        {proposals.map((proposal) => (
          <ProposalCard key={proposal.projectId} proposal={proposal} busyKey={busyKey} onResend={askResend} onCancel={askCancel} />
        ))}
      </div>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep as it is</AlertDialogCancel>
            <AlertDialogAction
              className={confirm?.destructive ? "bg-destructive text-white hover:bg-destructive/90" : ""}
              onClick={() => {
                const work = confirm?.run;
                setConfirm(null);
                if (work) void work();
              }}
            >
              {confirm?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
