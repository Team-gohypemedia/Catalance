// Payment tracker for one project: each installment of the plan (label, %, base, GST, total), its status
// (upcoming, due, link sent, paid, overdue), when the link went out and was paid, the reminders, and
// Send / Resend / Cancel link for staff. Used on the AI PM project page and the admin project page.
// Round 4 (F): a monthly project also lists its months (dates, fee + GST, status, link, reminder, Send).
// API: GET /api/ai-pm/projects/:projectId/payments (projectId = the Catalance project id).
// Renders nothing when the viewer may not see it (403) or the project has no tracker (404).

import { useCallback, useEffect, useRef, useState } from "react";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Copy from "lucide-react/dist/esm/icons/copy";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import Send from "lucide-react/dist/esm/icons/send";
import XCircle from "lucide-react/dist/esm/icons/x-circle";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { aiPmApi, formatDate, formatDateTime, PAYMENT_STATUS_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { moneyWithGst, paidText } from "@/modules/project-manager/services/pm-project-health-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

const STATUS_STYLES = {
  UPCOMING: "bg-slate-100 text-slate-700 border-slate-300",
  DUE: "bg-amber-100 text-amber-700 border-amber-300",
  LINK_SENT: "bg-blue-100 text-blue-700 border-blue-300",
  PAID: "bg-emerald-100 text-emerald-700 border-emerald-300",
  OVERDUE: "bg-rose-100 text-rose-700 border-rose-300",
  CANCELLED: "bg-slate-100 text-slate-500 border-slate-200",
};

// Round 4 (F): the months of a monthly service (social media, SEO, ads), after month 1 (the plan above).
const MONTH_STATUS_LABELS = { UPCOMING: "Upcoming", DUE: "Due", LINK_SENT: "Link sent", PAID: "Paid", OVERDUE: "Waiting for payment", CANCELLED: "Cancelled" };
const MONTH_SENDABLE = new Set(["UPCOMING", "DUE", "LINK_SENT", "OVERDUE"]);

function MonthRow({ month, available, busy, onSend, onAskCancel, onCopy }) {
  const [showLinks, setShowLinks] = useState(false);
  const status = String(month.status || "UPCOMING").toUpperCase();
  const links = asArray(month.links);
  const openLink = month.openLink || null;
  const showSend = available && month.canSend && MONTH_SENDABLE.has(status);
  const showCancel = available && month.canCancel && Boolean(openLink?.id);
  const sending = busy === `month:${month.periodNumber}`;
  const meta = [];
  if (month.linkGoesOutOn) meta.push(`Link goes out ${formatDate(month.linkGoesOutOn)}`);
  if (month.linkSentAt) meta.push(`Link sent ${formatDateTime(month.linkSentAt)}`);
  if (month.reminderGoesOutOn) meta.push(`Reminder ${formatDate(month.reminderGoesOutOn)} if unpaid`);
  if (month.remindedAt) meta.push(`Reminder sent ${formatDateTime(month.remindedAt)}`);
  if (month.overdueAt) meta.push(`Client told the month waits ${formatDateTime(month.overdueAt)}`);
  if (month.paidAt) meta.push(`Paid ${formatDateTime(month.paidAt)}`);
  if (month.planStartedAt) meta.push(`Month's plan started ${formatDate(month.planStartedAt)}`);
  if (month.workCheckedAt) meta.push(`Work checked ${formatDate(month.workCheckedAt)}`);

  return (
    <div className="rounded-2xl border border-border/60 bg-muted/20 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{month.label || `Month ${month.periodNumber}`}</p>
          <p className="text-xs text-muted-foreground">
            {formatDate(month.startsOn)} to {formatDate(month.endsOn)}
          </p>
        </div>
        <Badge variant="outline" className={STATUS_STYLES[status] || STATUS_STYLES.UPCOMING}>
          {MONTH_STATUS_LABELS[status] || status}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {money(month.baseAmount)} + GST {money(month.gstAmount)} ={" "}
        <span className="font-semibold text-foreground">{money(month.totalAmount)}</span>
      </p>
      {month.statusText ? <p className="text-xs text-muted-foreground">{month.statusText}</p> : null}
      {meta.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {meta.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      ) : null}
      {status !== "PAID" && status !== "CANCELLED" ? <OpenLink link={openLink} onCopy={onCopy} /> : null}
      {links.length ? (
        <div className="space-y-1">
          <Toggle open={showLinks} onClick={() => setShowLinks((value) => !value)}>
            All links ({links.length})
          </Toggle>
          {showLinks ? (
            <ul className="space-y-1">
              {links.map((link) => (
                <li key={link.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <Badge variant="outline" className="text-[10px]">
                    {LINK_STATUS_LABELS[link.status] || link.status}
                  </Badge>
                  {link.totalAmount != null ? <span>{money(link.totalAmount)}</span> : null}
                  {link.createdAt ? <span>made {formatDateTime(link.createdAt)}</span> : null}
                  {link.paidAt ? <span>paid {formatDateTime(link.paidAt)}</span> : null}
                  {link.razorpayPaymentId ? <span className="font-mono">{link.razorpayPaymentId}</span> : null}
                  {link.note ? <span>{link.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {showSend || showCancel ? (
        <div className="flex flex-wrap justify-end gap-2">
          {showCancel ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => onAskCancel({ label: month.label, openLink })}
              className="rounded-full border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <XCircle className="mr-1 h-3.5 w-3.5" />
              Cancel link
            </Button>
          ) : null}
          {showSend ? (
            <Button type="button" size="sm" disabled={Boolean(busy)} onClick={() => onSend(month)} className="rounded-full">
              <Send className="mr-1 h-3.5 w-3.5" />
              {sending ? "Sending..." : month.linkSentAt || openLink ? "Resend link" : "Send link"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// Round 5 (P5): paid extra work the client asked for (AI PM Control, Rules, The AI prices extra work).
const EXTRA_STATUS_LABELS = {
  quoted: "Price sent",
  link_sent: "Link sent",
  paid: "Paid",
  done: "Approved",
  expired: "Price ended",
  replaced: "Replaced",
  closed: "Link closed",
  failed: "Needs a person",
};
const EXTRA_STATUS_STYLES = {
  quoted: STATUS_STYLES.UPCOMING,
  link_sent: STATUS_STYLES.LINK_SENT,
  paid: STATUS_STYLES.PAID,
  done: STATUS_STYLES.PAID,
  expired: STATUS_STYLES.CANCELLED,
  replaced: STATUS_STYLES.CANCELLED,
  closed: STATUS_STYLES.CANCELLED,
  failed: STATUS_STYLES.OVERDUE,
};

function ExtraRow({ extra, onCopy }) {
  const status = String(extra.status || "quoted");
  const meta = [];
  if (extra.optionLabel) meta.push(`${extra.optionLabel} price`);
  if (extra.usualTime) meta.push(`Usual time ${extra.usualTime}`);
  if (extra.quotedAt) meta.push(`Price sent ${formatDateTime(extra.quotedAt)}`);
  if (extra.expiresAt) meta.push(`Price ends ${formatDate(extra.expiresAt)}`);
  if (extra.paidAt) meta.push(`Paid ${formatDateTime(extra.paidAt)}`);
  if (extra.dueDate) meta.push(`Work due ${formatDate(extra.dueDate)}`);
  if (extra.approvedAt) meta.push(`Approved ${formatDate(extra.approvedAt)}`);
  if (extra.countedInRevenue === false) meta.push("Counted in revenue once the plan is fully paid");
  return (
    <div className="rounded-2xl border border-border/60 bg-muted/20 p-4 space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 text-sm font-semibold text-foreground">Extra: {extra.work}</p>
        <Badge variant="outline" className={EXTRA_STATUS_STYLES[status] || STATUS_STYLES.UPCOMING}>
          {EXTRA_STATUS_LABELS[status] || status}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {money(extra.baseAmount)} + GST {money(extra.gstAmount)} ={" "}
        <span className="font-semibold text-foreground">{money(extra.totalAmount)}</span>
      </p>
      {extra.statusText ? <p className="text-xs text-muted-foreground">{extra.statusText}</p> : null}
      {meta.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {meta.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      ) : null}
      {status === "link_sent" ? <OpenLink link={extra.openLink} onCopy={onCopy} /> : null}
    </div>
  );
}

const LINK_STATUS_LABELS = { CREATED: "Open", PAID: "Paid", CANCELLED: "Cancelled", EXPIRED: "Expired", FAILED: "Failed" };
const PAID_VIA_LABELS = { LINK: "with the payment link", WEBSITE: "on the website" };
const SENDABLE = new Set(["DUE", "LINK_SENT", "OVERDUE"]);
const HIDDEN_STATUSES = new Set([403, 404]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const safeUrl = (value) => (typeof value === "string" && /^https?:\/\//i.test(value) ? value : null);

function Toggle({ open, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
    >
      {children}
      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
    </button>
  );
}

function OpenLink({ link, onCopy }) {
  const url = safeUrl(link?.shortUrl);
  if (!url) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-card px-3 py-2">
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground" title={url}>
        {url}
      </span>
      {link.expiresAt ? <span className="text-[11px] text-muted-foreground">Works until {formatDate(link.expiresAt)}</span> : null}
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Copy payment link" onClick={() => onCopy(url)}>
        <Copy className="h-3.5 w-3.5" />
      </Button>
      <Button asChild variant="ghost" size="icon-sm">
        <a href={url} target="_blank" rel="noreferrer" aria-label="Open payment link">
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </Button>
    </div>
  );
}

function InstallmentRow({ installment, available, reminderDays, busy, onSend, onAskCancel, onCopy }) {
  const [showReminders, setShowReminders] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const status = String(installment.status || "UPCOMING").toUpperCase();
  const reminders = asArray(installment.reminders);
  const links = asArray(installment.links);
  const openLink = installment.openLink || null;
  const showSend = available && installment.canSend && SENDABLE.has(status);
  const showCancel = available && installment.canCancel && Boolean(openLink?.id);
  const showReminderLine = reminders.length > 0 || status === "LINK_SENT" || status === "OVERDUE";
  const sending = busy === `send:${installment.sequence}`;

  const meta = [];
  if (installment.sentAt) meta.push(`Link sent ${formatDateTime(installment.sentAt)}`);
  if (status === "PAID") {
    const when = installment.paidAt ? ` ${formatDateTime(installment.paidAt)}` : "";
    const via = PAID_VIA_LABELS[installment.paidVia] ? ` ${PAID_VIA_LABELS[installment.paidVia]}` : "";
    meta.push(`Paid${when}${via}`);
  }

  return (
    <div className="rounded-2xl border border-border/60 bg-muted/20 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {installment.label || `Payment ${installment.sequence}`}
            {installment.percentage != null ? ` · ${installment.percentage}%` : ""}
          </p>
          {installment.whenDue ? <p className="text-xs text-muted-foreground">{installment.whenDue}</p> : null}
        </div>
        <Badge variant="outline" className={STATUS_STYLES[status] || STATUS_STYLES.UPCOMING}>
          {PAYMENT_STATUS_LABELS[status] || status}
        </Badge>
      </div>

      <p className="text-sm text-muted-foreground">
        {money(installment.baseAmount)} + GST {money(installment.gstAmount)} ={" "}
        <span className="font-semibold text-foreground">{money(installment.totalAmount)}</span>
      </p>

      {meta.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {meta.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      ) : null}

      {showReminderLine ? (
        <div className="space-y-1">
          {reminders.length ? (
            <Toggle open={showReminders} onClick={() => setShowReminders((value) => !value)}>
              Reminders: {reminders.length} of {reminderDays}
            </Toggle>
          ) : (
            <p className="text-xs text-muted-foreground">
              Reminders: 0 of {reminderDays}
            </p>
          )}
          {showReminders ? (
            <ul className="space-y-0.5 pl-3 text-xs text-muted-foreground">
              {reminders.map((reminder, index) => (
                <li key={`${reminder.at}-${index}`}>
                  Reminder {reminder.number ?? index + 1}: {formatDateTime(reminder.at)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {status !== "PAID" ? <OpenLink link={openLink} onCopy={onCopy} /> : null}

      {links.length ? (
        <div className="space-y-1">
          <Toggle open={showLinks} onClick={() => setShowLinks((value) => !value)}>
            All links ({links.length})
          </Toggle>
          {showLinks ? (
            <ul className="space-y-1">
              {links.map((link) => (
                <li key={link.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <Badge variant="outline" className="text-[10px]">
                    {LINK_STATUS_LABELS[link.status] || link.status}
                  </Badge>
                  {link.totalAmount != null ? <span>{money(link.totalAmount)}</span> : null}
                  {link.createdAt ? <span>made {formatDateTime(link.createdAt)}</span> : null}
                  {link.paidAt ? <span>paid {formatDateTime(link.paidAt)}</span> : null}
                  {link.cancelledAt ? <span>cancelled {formatDateTime(link.cancelledAt)}</span> : null}
                  {link.razorpayPaymentId ? <span className="font-mono">{link.razorpayPaymentId}</span> : null}
                  {link.note ? <span>{link.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {showSend || showCancel ? (
        <div className="flex flex-wrap justify-end gap-2">
          {showCancel ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => onAskCancel(installment)}
              className="rounded-full border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <XCircle className="mr-1 h-3.5 w-3.5" />
              Cancel link
            </Button>
          ) : null}
          {showSend ? (
            <Button type="button" size="sm" disabled={Boolean(busy)} onClick={() => onSend(installment)} className="rounded-full">
              <Send className="mr-1 h-3.5 w-3.5" />
              {sending ? "Sending..." : status === "DUE" ? "Send link" : "Resend link"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function AiPmPaymentTracker({ projectId, onChanged }) {
  const { authFetch } = useAuth();
  const [tracker, setTracker] = useState(null);
  const [state, setState] = useState("loading"); // loading | ready | hidden | error
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [cancelTarget, setCancelTarget] = useState(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!projectId) return false;
    const requestId = ++requestRef.current;
    try {
      const data = await aiPmApi.getPayments(authFetch, projectId);
      if (requestId !== requestRef.current) return true;
      setTracker(data);
      setState(data ? "ready" : "hidden");
      setError("");
      return true;
    } catch (err) {
      if (requestId !== requestRef.current) return false;
      if (HIDDEN_STATUSES.has(err?.status)) {
        setState("hidden");
        return false;
      }
      setError(err?.message || "Could not load the payments.");
      setState((current) => (current === "ready" ? current : "error"));
      return false;
    }
  }, [authFetch, projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    if (busy) return;
    setBusy("refresh");
    const ok = await load();
    setBusy("");
    if (!ok && state === "ready") toast.error("Could not refresh the payments.");
  };

  const applyTracker = async (result) => {
    if (result?.tracker) setTracker(result.tracker);
    else await load();
  };

  const send = async (installment) => {
    if (busy) return;
    setBusy(`send:${installment.sequence}`);
    try {
      const result = await aiPmApi.sendPaymentLink(authFetch, projectId, installment.sequence);
      await applyTracker(result);
      const messageStatus = String(result?.message?.status || "").toUpperCase();
      if (messageStatus === "DRAFT") toast.success("Payment link saved as a draft for you to check and send.");
      else if (messageStatus === "BLOCKED" || messageStatus === "FAILED")
        toast.warning("The link is ready but the message did not go out. Copy the link and send it yourself.");
      else toast.success("Payment link sent to the client.");
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || "Could not send the payment link.");
    } finally {
      setBusy("");
    }
  };

  const sendMonth = async (month) => {
    if (busy) return;
    setBusy(`month:${month.periodNumber}`);
    try {
      const result = await aiPmApi.sendMonthLink(authFetch, projectId, month.periodNumber);
      await applyTracker(result);
      const messageStatus = String(result?.message?.status || "").toUpperCase();
      if (messageStatus === "BLOCKED" || messageStatus === "FAILED")
        toast.warning("The link is ready but the message did not go out. Copy the link and send it yourself.");
      else toast.success("The month's payment link was sent to the client.");
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || "Could not send the month's payment link.");
    } finally {
      setBusy("");
    }
  };

  const confirmCancel = async () => {
    const target = cancelTarget;
    if (!target?.openLink?.id || busy) return;
    setBusy(`cancel:${target.openLink.id}`);
    try {
      const result = await aiPmApi.cancelPaymentLink(authFetch, projectId, target.openLink.id);
      await applyTracker(result);
      toast.success("Payment link cancelled.");
      setCancelTarget(null);
      onChanged?.();
    } catch (err) {
      toast.error(err?.message || "Could not cancel the payment link.");
    } finally {
      setBusy("");
    }
  };

  const copy = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it yourself.");
    }
  };

  if (state === "hidden") return null;

  const installments = asArray(tracker?.installments);
  const billing = tracker?.billing || null;
  const months = asArray(billing?.months);
  const extras = asArray(tracker?.extras); // round 5 (P5)
  const totals = tracker?.totals || null;
  const available = Boolean(tracker?.available);
  const reminderDays = Number(tracker?.reminderDays) || 0;
  const cancelling = busy.startsWith("cancel:");

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-base">Payments</CardTitle>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Refresh payments"
          disabled={Boolean(busy) || state === "loading"}
          onClick={refresh}
        >
          <RefreshCcw className={`h-4 w-4 ${busy === "refresh" ? "animate-spin" : ""}`} />
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {state === "loading" ? <p className="text-sm text-muted-foreground">Loading payments...</p> : null}

        {state === "error" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
            <span>{error}</span>
            <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={Boolean(busy)} onClick={refresh}>
              Try again
            </Button>
          </div>
        ) : null}

        {state === "ready" && tracker ? (
          <>
            {tracker.isSubadminBypassed ? (
              <p className="rounded-2xl border border-border/60 bg-muted/20 p-3 text-sm text-muted-foreground">
                No client payments on this project (set up by a subadmin).
              </p>
            ) : (
              <div className="space-y-1">
                {tracker.planSummary ? <p className="text-sm text-muted-foreground">{tracker.planSummary}</p> : null}
                {totals ? (
                  <>
                    {/* The same words as the project page's price card: "Paid ₹3,600 + GST (₹4,248 in total)". */}
                    <p className="text-sm font-semibold text-foreground">
                      {paidText({ base: totals.paidBase, total: totals.paidTotal })}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Price {moneyWithGst(totals.base, totals.total)}.
                      {tracker.isFullyPaid
                        ? " Fully paid."
                        : ` Left to pay: ${moneyWithGst(totals.remainingBase, totals.remainingTotal)}.`}
                    </p>
                  </>
                ) : null}
              </div>
            )}

            {!available ? (
              <p className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                Payment links need the latest database update. You can see the plan here, but links cannot be sent yet.
              </p>
            ) : null}
            {available && tracker.razorpayReady === false ? (
              <p className="text-xs text-muted-foreground">
                Razorpay is not set up on this server, so the client gets their project page link to pay instead.
              </p>
            ) : null}
            {available && tracker.aiPmRunning === false && !tracker.isSubadminBypassed ? (
              <p className="text-xs text-muted-foreground">
                The AI project manager is not running here. A link you send reaches the client as a Catalance notification.
              </p>
            ) : null}

            {!tracker.isSubadminBypassed && installments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments to show yet.</p>
            ) : null}

            {!tracker.isSubadminBypassed
              ? installments.map((installment) => (
                  <InstallmentRow
                    key={installment.sequence}
                    installment={installment}
                    available={available}
                    reminderDays={reminderDays}
                    busy={busy}
                    onSend={send}
                    onAskCancel={setCancelTarget}
                    onCopy={copy}
                  />
                ))
              : null}

            {billing && !tracker.isSubadminBypassed ? (
              <div className="space-y-2 pt-1">
                <p className="text-sm font-semibold text-foreground">Monthly billing</p>
                <p className="text-xs text-muted-foreground">
                  The plan above is month 1. Each next month: the link for the full monthly fee + GST goes out{" "}
                  {billing.linkDaysBefore} day{billing.linkDaysBefore === 1 ? "" : "s"} before it starts, one reminder{" "}
                  {billing.reminderAfterDays} day{billing.reminderAfterDays === 1 ? "" : "s"} later if unpaid, and the new month&apos;s plan starts after the payment.
                </p>
                {!billing.available ? (
                  <p className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                    Monthly billing needs the latest database update. The months show here once it runs.
                  </p>
                ) : null}
                {billing.available && months.length === 0 ? (
                  <p className="text-sm text-muted-foreground">The next month shows here once month 1 has started.</p>
                ) : null}
                {months.map((month) => (
                  <MonthRow
                    key={month.periodNumber}
                    month={month}
                    available={available && Boolean(billing.available)}
                    busy={busy}
                    onSend={sendMonth}
                    onAskCancel={setCancelTarget}
                    onCopy={copy}
                  />
                ))}
              </div>
            ) : null}

            {extras.length ? (
              <div className="space-y-2 pt-1">
                <p className="text-sm font-semibold text-foreground">Extras</p>
                <p className="text-xs text-muted-foreground">
                  Work the client added after a price from the price table. Each is paid with its own link before its tasks start.
                </p>
                {extras.map((extra) => (
                  <ExtraRow key={extra.id} extra={extra} onCopy={copy} />
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>

      <AlertDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open && !cancelling) setCancelTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel the link for {cancelTarget?.label || "this payment"}?</AlertDialogTitle>
            <AlertDialogDescription>
              The client can no longer pay with this link. You can send a new one any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Keep the link</AlertDialogCancel>
            <AlertDialogAction
              disabled={cancelling}
              onClick={(event) => {
                event.preventDefault();
                confirmCancel();
              }}
            >
              {cancelling ? "Cancelling..." : "Cancel link"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export default AiPmPaymentTracker;
