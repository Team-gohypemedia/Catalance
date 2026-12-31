import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import Archive from "lucide-react/dist/esm/icons/archive";
import ArchiveRestore from "lucide-react/dist/esm/icons/archive-restore";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import XCircle from "lucide-react/dist/esm/icons/x-circle";

// Beside a WhatsApp Inbox chat (GET /admin/whatsapp/conversations/:phone/lead): every proposal of this client,
// newest first, each with its own options, amount and payment links (sent, paid, failed...), so a new proposal
// never shows an older one's payment. Resend link sends that proposal's link again (a new one for the same
// price when it expired or was cancelled); Cancel link cancels an open link at Razorpay (never a paid one).
// Round 4 (B2): Void a payment record that was never paid (created, expired, failed, cancelled; an open link is
// cancelled at Razorpay first), with a reason. "This number": Archive (hidden from the lists and numbers, the
// Inbox's Archived filter brings it back) and Reset this number (the bot forgets the chat: session, lead and
// takeover deleted; account, projects and payments kept), confirmed twice.

const inr = (amount) => (Number.isFinite(Number(amount)) ? `₹${Math.round(Number(amount)).toLocaleString("en-IN")}` : "");
const when = (value) => (value ? new Date(value).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

const OPTION_LABELS = { recommended: "Recommended", basic: "Smaller start", custom: "Custom", accepted: "Accepted price" };

const LINK_STATES = {
  sent: { label: "Link sent", className: "border-sky-500/30 bg-sky-500/10 text-sky-700" },
  paid: { label: "Paid", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700" },
  failed: { label: "Failed", className: "border-red-500/30 bg-red-500/10 text-red-700" },
  expired: { label: "Expired", className: "border-amber-500/30 bg-amber-500/10 text-amber-700" },
  cancelled: { label: "Cancelled", className: "border-muted-foreground/30 text-muted-foreground" },
  refund_pending: { label: "Refund pending", className: "border-amber-500/30 bg-amber-500/10 text-amber-700" },
  refunded: { label: "Refunded", className: "border-muted-foreground/30 text-muted-foreground" },
  void: { label: "Voided", className: "border-muted-foreground/30 text-muted-foreground line-through" },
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

function LinkRow({ entry, busy, voidBusy, onCancel, onVoid }) {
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
      {entry.voided ? (
        <p className="text-muted-foreground">
          Voided {when(entry.voided.at)}
          {entry.voided.reason ? `: ${entry.voided.reason}` : ""}
        </p>
      ) : null}
      {entry.url || entry.canCancel || entry.canVoid ? (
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
          {entry.canVoid ? (
            <Button variant="ghost" size="sm" className={`h-7 px-2 text-xs text-muted-foreground ${entry.canCancel ? "" : "ml-auto"}`} disabled={voidBusy} onClick={onVoid}>
              {voidBusy ? <Loader2 className="mr-1 size-3 animate-spin" /> : <XCircle className="mr-1 size-3" />}
              Void
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProposalCard({ proposal, busyKey, onResend, onCancel, onVoid }) {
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

      {/* round 4 (B1): a one-price proposal (both options at the same amount) shows one row: the accepted price */}
      {proposal.options?.recommended && proposal.options?.basic && Number(proposal.options.recommended.amount) === Number(proposal.options.basic.amount) ? (
        <OptionRow id="accepted" option={proposal.options.recommended} chosen="accepted" />
      ) : (
        <>
          <OptionRow id="recommended" option={proposal.options?.recommended} chosen={proposal.chosenOption} />
          <OptionRow id="basic" option={proposal.options?.basic} chosen={proposal.chosenOption} />
        </>
      )}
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
        <LinkRow
          key={entry.id}
          entry={entry}
          busy={busyKey === `cancel:${entry.id}`}
          voidBusy={busyKey === `void:${entry.id}`}
          onCancel={() => onCancel(proposal, entry)}
          onVoid={() => onVoid(proposal, entry)}
        />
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

export default function InboxLeadPanel({ lead, loading, error, onRefresh, archived = false, onNumberChanged, className = "" }) {
  const { authFetch } = useAuth();
  const [busyKey, setBusyKey] = useState("");
  const [confirm, setConfirm] = useState(null); // { title, description, action, destructive, run, input? }
  const [inputValue, setInputValue] = useState("");
  const proposals = Array.isArray(lead?.proposals) ? lead.proposals : [];
  const phone = lead?.phone || "";

  const postJson = async (path, body = undefined) => {
    const res = await authFetch(path, {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.message || "That didn't work. Try again in a moment.");
    return data.data || {};
  };
  const post = (prepaymentId, action, body) =>
    postJson(`/admin/whatsapp/conversations/${encodeURIComponent(phone)}/payments/${encodeURIComponent(prepaymentId)}/${action}`, body);
  const openConfirm = (next) => {
    setInputValue("");
    setConfirm(next);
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

  const askVoid = (proposal, entry) => {
    openConfirm({
      title: "Void this payment record?",
      description: `${proposal.title || "This proposal"}: the ${inr(entry.totalAmount)} record is marked void (kept for the history, never counted). ${entry.canCancel ? "The link is still open, so it is cancelled at Razorpay first; if that fails nothing changes. " : ""}A paid record can never be voided.`,
      action: "Void record",
      destructive: true,
      input: { label: "Why (required)", placeholder: "Test payment link", minLength: 3 },
      run: (reason) =>
        run(`void:${entry.id}`, async () => {
          await post(entry.id, "void", { reason });
          toast.success("Payment record voided");
        }),
    });
  };

  const setArchivedState = (next) =>
    run(`archive:${phone}`, async () => {
      await postJson(`/admin/whatsapp/conversations/${encodeURIComponent(phone)}/archive`, { archived: next });
      toast.success(next ? "Chat archived. Find it under Archived in the chat list." : "Chat restored to the chat list.");
      onNumberChanged?.({ phone, archived: next });
    });

  const askReset = () => {
    const last4 = phone.slice(-4);
    openConfirm({
      title: "Reset this number?",
      description: `The bot forgets +${phone}: its chat memory, its lead with the lead's history and any takeover are deleted, so the number starts fresh like a new client. The user account, projects, payments and the message log are kept. This can't be undone.`,
      action: "Continue",
      destructive: true,
      run: () =>
        openConfirm({
          title: "Type the last 4 digits to reset",
          description: `To confirm, type ${last4}, the last 4 digits of +${phone}.`,
          action: "Reset this number",
          destructive: true,
          input: { label: "Last 4 digits", placeholder: last4, minLength: 4, equals: last4 },
          run: (confirmText) =>
            run(`reset:${phone}`, async () => {
              const result = await postJson(`/admin/whatsapp/conversations/${encodeURIComponent(phone)}/reset`, { confirm: confirmText });
              const deleted = result.deleted || {};
              toast.success(`Number reset: ${deleted.leads || 0} lead, ${deleted.sessions || 0} chat memory, ${deleted.takeovers || 0} takeover deleted.`);
              onNumberChanged?.({ phone, reset: true });
            }),
        }),
    });
  };

  const inputOk = !confirm?.input || (inputValue.trim().length >= (confirm.input.minLength || 1) && (!confirm.input.equals || inputValue.trim() === confirm.input.equals));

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
          <ProposalCard key={proposal.projectId} proposal={proposal} busyKey={busyKey} onResend={askResend} onCancel={askCancel} onVoid={askVoid} />
        ))}

        {phone ? (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">This number</p>
            {archived ? <p className="text-xs text-muted-foreground">Archived: hidden from the chat list, the leads list and the funnel.</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busyKey === `archive:${phone}`} onClick={() => setArchivedState(!archived)}>
                {busyKey === `archive:${phone}` ? (
                  <Loader2 className="mr-1 size-3 animate-spin" />
                ) : archived ? (
                  <ArchiveRestore className="mr-1 size-3" />
                ) : (
                  <Archive className="mr-1 size-3" />
                )}
                {archived ? "Restore chat" : "Archive chat"}
              </Button>
              <Button variant="outline" size="sm" className="h-7 text-xs text-red-600 hover:text-red-700" disabled={busyKey === `reset:${phone}`} onClick={askReset}>
                {busyKey === `reset:${phone}` ? <Loader2 className="mr-1 size-3 animate-spin" /> : <RotateCcw className="mr-1 size-3" />}
                Reset this number
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          {confirm?.input ? (
            <div className="space-y-1">
              <label className="text-xs font-medium" htmlFor="inbox-confirm-input">
                {confirm.input.label}
              </label>
              <Input
                id="inbox-confirm-input"
                value={inputValue}
                placeholder={confirm.input.placeholder}
                maxLength={300}
                autoComplete="off"
                onChange={(event) => setInputValue(event.target.value)}
              />
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Keep as it is</AlertDialogCancel>
            <AlertDialogAction
              className={confirm?.destructive ? "bg-destructive text-white hover:bg-destructive/90" : ""}
              disabled={!inputOk}
              onClick={(event) => {
                const work = confirm?.run;
                const value = inputValue.trim();
                // A step that opens the next confirmation keeps the dialog open.
                event.preventDefault();
                setConfirm(null);
                if (work) void work(value);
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
