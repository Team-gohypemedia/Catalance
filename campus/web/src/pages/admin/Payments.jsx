/**
 * Finance console for course payments (ADMIN | FINANCE).
 * Summary tiles + by-course / by-batch tables (GET /api/admin/payments/summary), every order with batch and filters
 * (GET /api/admin/orders?status&provider&q&courseId&batchId&from&to), deep link `?order=<id>` from the "Payment received"
 * alert, and the finance actions: verify an offline payment, mark failed, refund. Every action is audited by the API.
 * Polls every 45 s so new payments show up without a reload.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck, CalendarDays, CircleSlash, FilterX, IndianRupee, Layers, ReceiptText, RefreshCw, Undo2 } from "lucide-react";
import { api, qs } from "@/lib/api/client";
import { cn, formatDate, formatINR, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Skeleton, Textarea } from "@/components/ui/primitives";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { DataTable, Segmented } from "@/components/admin/DataTable";
import { AdminHeader, Drawer, KV, Kpi, KpiGrid, Panel, SectionLabel } from "@/components/admin/kit";
import { SeatsMeter } from "@/components/admin/batches/BatchesPanel";
import { fromDateInput } from "@/components/admin/batches/meta";
import { OrderStatusBadge, PROVIDER_LABEL, PriceRows, ReceiptView } from "@/components/payments/shared";

const STATUSES = ["PENDING", "PAID", "FAILED", "REFUNDED", "CANCELLED"];
const REFRESH_MS = 45_000;
const SHORT = { day: "numeric", month: "short" };
const DAY = { day: "numeric", month: "short", year: "numeric" };

function ReceiptPanel({ orderId }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["receipt", orderId], queryFn: () => api.get(`/api/orders/${orderId}/receipt`) });
  if (isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  return <ReceiptView receipt={data} className="p-5 sm:p-6" />;
}

/** One dialog for the three finance actions. kind: verify | fail | refund */
function ActionDialog({ action, onClose }) {
  const qc = useQueryClient();
  const order = action?.order;
  const refundable = order ? order.totalINR - (order.refundINR || 0) : 0;
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const kind = action?.kind;

  const run = useMutation({
    mutationFn: () => {
      if (kind === "verify") return api.post(`/api/admin/orders/${order.id}/verify-offline`, { note: note.trim() || undefined });
      if (kind === "fail") return api.post(`/api/admin/orders/${order.id}/fail`, { reason: note.trim() });
      return api.post(`/api/admin/orders/${order.id}/refund`, { amountINR: Number(amount || refundable), reason: note.trim() });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "orders"] });
      qc.invalidateQueries({ queryKey: ["admin", "payments"] });
      qc.invalidateQueries({ queryKey: ["receipt", order.id] });
      if (order.batchId || order.batch) qc.invalidateQueries({ queryKey: ["admin", "batches"] });
      toast.success({ verify: "Payment verified. The student is enrolled.", fail: "Marked as failed. The student was told how to retry.", refund: "Refund recorded." }[kind]);
      setNote("");
      setAmount("");
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });

  if (!order) return null;
  const amountNum = Number(amount || refundable);
  const invalidAmount = kind === "refund" && (!Number.isInteger(amountNum) || amountNum < 1 || amountNum > refundable);
  const needsReason = kind !== "verify" && note.trim().length < 3;
  const copy = {
    verify: {
      t: "Verify offline payment",
      d: order.checkoutId
        ? "Only verify after you see the money in the bank account. This verifies every course paid together in the same checkout."
        : "Only verify after you see the money in the bank account. The student is enrolled at once.",
      cta: "Verify payment",
    },
    fail: { t: "Mark payment failed", d: "Use when no money arrived. The student gets retry and help steps.", cta: "Mark failed" },
    refund: {
      t: "Refund payment",
      d: order.provider === "RAZORPAY" ? "The refund is sent through Razorpay. A full refund ends course access and frees the batch seat." : "Send the money back yourself, then record it here. A full refund ends course access and frees the batch seat.",
      cta: "Refund",
    },
  }[kind];

  return (
    <Dialog open={Boolean(action)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={copy.t} description={copy.d} size="sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalidAmount && !needsReason) run.mutate();
          }}
        >
          <div className="rounded-xl border border-line p-3.5 text-sm">
            <p className="font-medium">{order.user?.name}</p>
            <p className="text-xs text-muted">
              {order.course?.title}
              {order.batch?.name ? ` · ${order.batch.name}` : ""} · {formatINR(order.totalINR)}
              {order.offlineReference ? ` · ref ${order.offlineReference}` : ""}
            </p>
          </div>
          {kind === "refund" && (
            <Field label="Amount (₹)" htmlFor="refund-amount" hint={order.refundINR ? `Up to ${formatINR(refundable)} left (${formatINR(order.refundINR)} already refunded).` : `Up to ${formatINR(order.totalINR)} (fee + GST).`} error={amount && invalidAmount ? "Enter a whole amount within the total." : null}>
              <Input id="refund-amount" inputMode="numeric" value={amount} placeholder={String(refundable)} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} />
            </Field>
          )}
          <Field label={kind === "verify" ? "Note (optional)" : "Reason"} htmlFor="order-note">
            <Textarea id="order-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={kind === "verify" ? "e.g. Seen in HDFC statement" : kind === "fail" ? "e.g. No transfer received after 3 days" : "e.g. Requested within 7 days"} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={kind === "verify" ? "primary" : "danger"} loading={run.isPending} disabled={invalidAmount || needsReason}>
              {copy.cta}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OrderActions({ order, onAction, size = "sm" }) {
  const pending = order.status === "PENDING";
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      {pending && order.provider === "OFFLINE" && (
        <Button size={size} leftIcon={BadgeCheck} onClick={() => onAction({ kind: "verify", order })}>
          Verify
        </Button>
      )}
      {pending && (
        <Button size={size} variant="ghost" leftIcon={CircleSlash} onClick={() => onAction({ kind: "fail", order })}>
          Mark failed
        </Button>
      )}
      {order.status === "PAID" && (
        <Button size={size} variant="outline" leftIcon={Undo2} onClick={() => onAction({ kind: "refund", order })}>
          Refund
        </Button>
      )}
    </div>
  );
}

/* ── summary ── */
function SummaryTiles({ summary }) {
  if (summary.error) return <ErrorState error={summary.error} onRetry={summary.refetch} className="mb-6" />;
  if (summary.isLoading)
    return (
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-28 rounded-2xl" />
        ))}
      </div>
    );
  const s = summary.data || {};
  const tile = (key, label, icon) => {
    const v = s[key] || { count: 0, totalINR: 0 };
    return <Kpi key={key} icon={icon} label={label} value={formatINR(v.totalINR || 0)} hint={`${formatNumber(v.count || 0)} ${v.count === 1 ? "payment" : "payments"}`} />;
  };
  return (
    <KpiGrid className="mb-6">
      {tile("today", "Today", IndianRupee)}
      {tile("last7Days", "Last 7 days", CalendarDays)}
      {tile("thisMonth", "This month", CalendarDays)}
      {tile("allTime", "All time", ReceiptText)}
    </KpiGrid>
  );
}

function MiniTable({ head, rows, empty, loading, error, onRetry }) {
  if (error) return <div className="p-5"><ErrorState error={error} onRetry={onRetry} /></div>;
  if (loading)
    return (
      <div className="space-y-2 p-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-9 rounded-lg" />
        ))}
      </div>
    );
  if (!rows.length) return <div className="p-5"><EmptyState {...empty} className="border-0 py-8" /></div>;
  return (
    <div className="max-h-96 overflow-auto">
      <table className="w-full min-w-[420px] border-collapse text-sm">
        <thead className="sticky top-0 bg-surface">
          <tr className="border-b border-line text-xs text-muted">
            {head.map((h, i) => (
              <th key={i} scope="col" className={cn("h-9 px-3 font-medium first:pl-5 last:pr-5", h.right ? "text-right" : "text-left")}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}

export default function AdminPayments() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = STATUSES.includes(params.get("status")) ? params.get("status") : "";
  const courseId = params.get("course") || "";
  const batchId = params.get("batch") || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const orderParam = params.get("order") || "";
  const setParam = (patch) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );

  const [provider, setProvider] = useState("");
  const [q, setQ] = useState("");
  const [action, setAction] = useState(null);
  const ordersRef = useRef(null);

  const filters = {
    status,
    provider,
    q: q.trim(),
    courseId,
    batchId,
    from: from ? fromDateInput(from) : "",
    to: to ? fromDateInput(to, true) : "",
  };
  const poll = { refetchInterval: REFRESH_MS, refetchIntervalInBackground: false };
  const summary = useQuery({ queryKey: ["admin", "payments", "summary"], queryFn: () => api.get("/api/admin/payments/summary"), ...poll });
  const list = useQuery({ queryKey: ["admin", "orders", filters], queryFn: () => api.get(`/api/admin/orders${qs(filters)}`), ...poll });
  const all = useQuery({ queryKey: ["admin", "orders", "all"], queryFn: () => api.get("/api/admin/orders"), ...poll });

  // filter options come from the orders themselves (works for FINANCE, who can't read /api/admin/courses)
  const options = useMemo(() => {
    const courses = new Map();
    const batches = new Map();
    for (const o of all.data || []) {
      if (o.course?.id || o.courseId) courses.set(o.course?.id || o.courseId, o.course?.title || o.courseId);
      if (o.batch?.id) batches.set(o.batch.id, { ...o.batch, courseId: o.course?.id || o.courseId });
    }
    for (const c of summary.data?.byCourse || []) if (!courses.has(c.courseId)) courses.set(c.courseId, c.title);
    return {
      courses: [...courses.entries()].map(([id, title]) => ({ id, title })).sort((a, b) => String(a.title).localeCompare(String(b.title))),
      batches: [...batches.values()].filter((b) => !courseId || b.courseId === courseId).sort((a, b) => new Date(a.startDate) - new Date(b.startDate)),
    };
  }, [all.data, summary.data, courseId]);

  const toVerify = useMemo(() => (all.data || []).filter((o) => o.status === "PENDING" && o.provider === "OFFLINE" && o.offlineReference).length, [all.data]);
  const count = (s) => (all.data ? all.data.filter((o) => o.status === s).length : undefined);
  const filtered = Boolean(courseId || batchId || from || to || provider || q.trim());

  // ?order=<id> (from the "Payment received" alert): open that order; refetch once if it's newer than our cache
  const selected = useMemo(() => {
    if (!orderParam) return null;
    return (all.data || []).find((o) => o.id === orderParam) || (list.data || []).find((o) => o.id === orderParam) || null;
  }, [orderParam, all.data, list.data]);
  const tried = useRef("");
  useEffect(() => {
    if (!orderParam || selected || !all.data || all.isFetching) return;
    if (tried.current !== orderParam) {
      tried.current = orderParam;
      all.refetch();
      return;
    }
    toast.error("That payment wasn't found. It may have been removed.");
    setParam({ order: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderParam, selected, all.data, all.isFetching]);

  const openOrder = (o) => setParam({ order: o.id });
  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["admin", "orders"] });
    qc.invalidateQueries({ queryKey: ["admin", "payments"] });
  };
  const focusOrders = (patch) => {
    setParam(patch);
    requestAnimationFrame(() => ordersRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const columns = [
    {
      id: "student",
      header: "Student",
      sortValue: (o) => o.user?.name || "",
      cell: (o) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{o.user?.name || "Unknown"}</p>
          <p className="truncate text-xs text-muted">{o.user?.email}</p>
        </div>
      ),
    },
    { id: "course", header: "Course", sortValue: (o) => o.course?.title || "", cell: (o) => <span className="line-clamp-2 md:min-w-36 md:max-w-52">{o.course?.title}</span> },
    {
      id: "batch",
      header: "Batch",
      sortValue: (o) => (o.batch?.startDate ? new Date(o.batch.startDate).getTime() : 0),
      cell: (o) =>
        o.batch ? (
          <span className="block min-w-0">
            <span className="block truncate md:max-w-40">{o.batch.name}</span>
            {o.batch.startDate && <span className="block text-xs text-subtle">Starts {formatDate(o.batch.startDate, SHORT)}</span>}
          </span>
        ) : (
          <span className="text-subtle">—</span>
        ),
    },
    {
      id: "total",
      header: "Total",
      align: "right",
      sortValue: (o) => o.totalINR,
      cell: (o) => (
        <span className="block whitespace-nowrap">
          <span className="block tabular-nums">{formatINR(o.totalINR)}</span>
          <span className="block text-xs text-subtle">{PROVIDER_LABEL[o.provider] || o.provider}</span>
        </span>
      ),
    },
    { id: "status", header: "Status", sortValue: (o) => o.status, cell: (o) => <OrderStatusBadge order={o} /> },
    {
      id: "ref",
      header: "Receipt / ref",
      hideOnMobile: true,
      sortValue: (o) => o.receiptNo || o.offlineReference || "",
      cell: (o) => <span className="text-xs whitespace-nowrap text-muted tabular-nums">{o.receiptNo || o.offlineReference || "—"}</span>,
    },
    {
      id: "date",
      header: "Date",
      align: "right",
      sortValue: (o) => new Date(o.paidAt || o.createdAt).getTime(),
      cell: (o) => <span className="whitespace-nowrap text-muted tabular-nums">{formatDate(o.paidAt || o.createdAt, SHORT)}</span>,
    },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", mobileLabel: "Actions", cell: (o) => <OrderActions order={o} onAction={setAction} /> },
  ];

  const byCourse = [...(summary.data?.byCourse || [])].sort((a, b) => (b.totalINR || 0) - (a.totalINR || 0));
  const byBatch = [...(summary.data?.byBatch || [])].sort((a, b) => (b.totalINR || 0) - (a.totalINR || 0));
  const updated = summary.dataUpdatedAt ? new Date(summary.dataUpdatedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : null;

  return (
    <>
      <AdminHeader
        title="Course payments"
        description="Every course payment with its batch. New payments appear on their own; verify offline payments, follow up failures and record refunds. Every change is logged."
        actions={
          <Button size="sm" variant="outline" leftIcon={RefreshCw} loading={summary.isFetching || all.isFetching} onClick={refreshAll}>
            Refresh
          </Button>
        }
      />

      <SummaryTiles summary={summary} />
      {updated && <p className="-mt-4 mb-6 text-xs text-subtle">Paid orders, net of refunds, incl. GST. Updated {updated}; refreshes every 45 seconds.</p>}

      {toVerify > 0 && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2.5 text-sm">
            <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
            <span>
              <span className="font-medium">{toVerify} offline {toVerify === 1 ? "payment" : "payments"}</span> <span className="text-muted">waiting for you to check the bank and verify.</span>
            </span>
          </p>
          <Button size="sm" variant="outline" onClick={() => { setProvider("OFFLINE"); focusOrders({ status: "PENDING" }); }}>
            Review now
          </Button>
        </div>
      )}

      <div className="mb-6 grid gap-5 lg:grid-cols-2">
        <Panel title="By course" description="Paid orders per course" flush>
          <MiniTable
            loading={summary.isLoading}
            error={summary.error}
            onRetry={summary.refetch}
            empty={{ icon: ReceiptText, title: "No paid orders yet", description: "Courses appear here after their first payment." }}
            head={[{ label: "Course" }, { label: "Paid", right: true }, { label: "Total", right: true }]}
            rows={byCourse.map((c) => (
              <tr key={c.courseId} className="border-b border-line last:border-0">
                <td className="px-3 py-2.5 pl-5">
                  <button type="button" onClick={() => focusOrders({ course: c.courseId, batch: "" })} className="cursor-pointer text-left text-fg transition-colors hover:text-primary">
                    {c.title}
                  </button>
                </td>
                <td className="px-3 py-2.5 text-right text-muted tabular-nums">{formatNumber(c.count)}</td>
                <td className="px-3 py-2.5 pr-5 text-right whitespace-nowrap tabular-nums">{formatINR(c.totalINR)}</td>
              </tr>
            ))}
          />
        </Panel>
        <Panel title="By batch" description="Seats taken of seats, and money collected" flush>
          <MiniTable
            loading={summary.isLoading}
            error={summary.error}
            onRetry={summary.refetch}
            empty={{ icon: Layers, title: "No batch payments yet", description: "Batches appear here once students pay for them." }}
            head={[{ label: "Batch" }, { label: "Seats" }, { label: "Total", right: true }]}
            rows={byBatch.map((b) => (
              <tr key={b.batchId} className="border-b border-line last:border-0">
                <td className="px-3 py-2.5 pl-5">
                  <button type="button" onClick={() => focusOrders({ batch: b.batchId, course: "" })} className="cursor-pointer text-left transition-colors hover:text-primary">
                    <span className="block text-fg">{b.name}</span>
                    <span className="block text-xs text-muted">{b.courseTitle}</span>
                  </button>
                </td>
                <td className="px-3 py-2.5">
                  <SeatsMeter taken={b.seatsTaken || 0} seats={b.seats || 0} />
                </td>
                <td className="px-3 py-2.5 pr-5 text-right whitespace-nowrap tabular-nums">
                  {formatINR(b.totalINR)}
                  <span className="block text-xs text-subtle">{formatNumber(b.count)} paid</span>
                </td>
              </tr>
            ))}
          />
        </Panel>
      </div>

      <div ref={ordersRef} className="scroll-mt-24">
        <SectionLabel className="mb-3">All orders</SectionLabel>
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Select aria-label="Course" value={courseId} onChange={(e) => setParam({ course: e.target.value, batch: "" })} className="h-9">
            <option value="">All courses</option>
            {options.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
          <Select aria-label="Batch" value={batchId} onChange={(e) => setParam({ batch: e.target.value })} className="h-9">
            <option value="">All batches</option>
            {batchId && !options.batches.some((b) => b.id === batchId) && <option value={batchId}>Selected batch</option>}
            {options.batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.startDate ? ` · ${formatDate(b.startDate, SHORT)}` : ""}
              </option>
            ))}
          </Select>
          <div className="flex items-center gap-2">
            <label htmlFor="pay-from" className="w-10 shrink-0 text-xs text-muted">From</label>
            <Input id="pay-from" type="date" value={from} max={to || undefined} onChange={(e) => setParam({ from: e.target.value })} className="h-9" />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="pay-to" className="w-10 shrink-0 text-xs text-muted">To</label>
            <Input id="pay-to" type="date" value={to} min={from || undefined} onChange={(e) => setParam({ to: e.target.value })} className="h-9" />
          </div>
        </div>

        <DataTable
          data={list.data}
          loading={list.isLoading}
          error={list.error}
          onRetry={list.refetch}
          columns={columns}
          initialSort={{ id: "date", desc: true }}
          pageSize={15}
          onRowClick={openOrder}
          rowClassName={(o) => (o.id === orderParam ? "bg-primary-soft/40" : undefined)}
          search={{ placeholder: "Search name, email, course, receipt or UTR…", value: q, onChange: setQ }}
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                value={status}
                onChange={(v) => setParam({ status: v })}
                label="Status"
                options={[
                  { value: "", label: "All", count: all.data?.length },
                  { value: "PENDING", label: "Pending", count: count("PENDING") },
                  { value: "PAID", label: "Paid", count: count("PAID") },
                  { value: "FAILED", label: "Failed", count: count("FAILED") },
                  { value: "REFUNDED", label: "Refunded", count: count("REFUNDED") },
                ]}
              />
              <Select aria-label="Payment method" value={provider} onChange={(e) => setProvider(e.target.value)} className="h-9 w-auto">
                <option value="">All methods</option>
                <option value="RAZORPAY">Online (Razorpay)</option>
                <option value="OFFLINE">Bank / UPI</option>
                <option value="DEMO">Demo</option>
              </Select>
              {filtered && (
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={FilterX}
                  onClick={() => {
                    setProvider("");
                    setQ("");
                    setParam({ course: "", batch: "", from: "", to: "" });
                  }}
                >
                  Clear
                </Button>
              )}
            </div>
          }
          empty={{
            icon: ReceiptText,
            title: status === "PENDING" ? "Nothing to verify" : filtered ? "No orders match these filters" : "No orders",
            description: status === "PENDING" ? "Offline payments appear here once a student checks out." : filtered ? "Try another course, batch or date range." : "Course orders appear here when students check out.",
          }}
        />
      </div>

      <Drawer
        open={Boolean(selected)}
        onOpenChange={(o) => !o && setParam({ order: "" })}
        title={selected?.course?.title || "Order"}
        description={selected ? `${selected.user?.name || "Student"} · ${selected.receiptNo || selected.id}` : undefined}
        size="lg"
        footer={selected ? <OrderActions order={selected} onAction={setAction} size="md" /> : null}
      >
        {selected && (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-3">
              <OrderStatusBadge order={selected} />
              <span className="text-xs text-muted">{formatDate(selected.createdAt)}</span>
            </div>
            <div className="rounded-xl border border-line p-4">
              <PriceRows price={selected} />
            </div>
            <div>
              <SectionLabel>Details</SectionLabel>
              <div className="divide-y divide-line rounded-xl border border-line px-4">
                <KV label="Student">{selected.user?.email}</KV>
                <KV label="Batch">{selected.batch ? `${selected.batch.name}${selected.batch.startDate ? ` · starts ${formatDate(selected.batch.startDate, DAY)}` : ""}` : "No batch"}</KV>
                <KV label="Method">{PROVIDER_LABEL[selected.provider] || selected.provider}</KV>
                {selected.offlineReference && <KV label="Reference">{selected.offlineReference}</KV>}
                {selected.checkoutId && <KV label="Cart checkout">{selected.checkoutId}</KV>}
                {selected.paidAt && <KV label="Paid">{new Date(selected.paidAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</KV>}
                {selected.failureReason && <KV label="Failure">{selected.failureReason}</KV>}
                {selected.refundINR > 0 && (
                  <KV label={selected.status === "REFUNDED" ? "Refunded" : "Partly refunded"}>
                    {(selected.refunds?.length ? selected.refunds : [{ amountINR: selected.refundINR, reason: selected.refundReason }]).map((r, i) => (
                      <span key={i} className="block">{`${formatINR(r.amountINR)} · ${r.reason || ""}`}</span>
                    ))}
                  </KV>
                )}
              </div>
            </div>
            {selected.receiptNo && (
              <div>
                <SectionLabel>Receipt</SectionLabel>
                <ReceiptPanel orderId={selected.id} />
              </div>
            )}
          </div>
        )}
      </Drawer>

      <ActionDialog key={action ? `${action.kind}-${action.order.id}` : "none"} action={action} onClose={() => setAction(null)} />
    </>
  );
}
