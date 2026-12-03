/**
 * B: the student's course payments (spec §5.1 step 6, §14.2): orders and statuses, printable receipts (?receipt=<orderId>),
 * pending offline payments (add the UTR), failed payments (try again) and refunds.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Clock, Receipt, ReceiptText } from "lucide-react";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { formatDate, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState, PageHeader } from "@/components/ui/campus";
import { usePlatformConfig } from "@/lib/platform";
import { OrderStatusBadge, PROVIDER_LABEL, ReceiptView } from "@/components/payments/shared";
import { useMyOrders } from "@/components/payments/EnrolButton";
import { batchStartLabel } from "@/components/cart/batch";

function ReceiptPage({ orderId }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["receipt", orderId], queryFn: () => api.get(`/api/orders/${orderId}/receipt`) });
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow="Payments" title="Receipt" actions={<Button variant="ghost" leftIcon={ArrowLeft} to="/app/payments">All payments</Button>} />
      {isLoading ? (
        <Skeleton className="h-[28rem] rounded-2xl" />
      ) : error ? (
        error.status === 404 ? (
          <EmptyState icon={ReceiptText} title="No receipt" description={error.message} action={<Button variant="outline" to="/app/payments">Back to payments</Button>} />
        ) : (
          <ErrorState error={error} onRetry={refetch} />
        )
      ) : (
        <ReceiptView receipt={data} />
      )}
    </div>
  );
}

function OfflineReference({ order }) {
  const qc = useQueryClient();
  const { payments } = usePlatformConfig();
  const [ref, setRef] = useState("");
  const save = useMutation({
    mutationFn: () => api.post(`/api/orders/${order.id}/offline-reference`, { reference: ref.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-orders"] });
      toast.success("Reference sent. We'll confirm within one working day.");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <form
      className="mt-4 space-y-2.5 rounded-lg border border-warning/30 bg-warning-soft/50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ref.trim().length < 4) return toast.error("Enter the UTR or reference number.");
        save.mutate();
      }}
    >
      <p className="text-sm text-muted">{payments?.offlineInstructions || "Pay by UPI or bank transfer, then enter the UTR here."} Add {order.id} in the payment note.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input aria-label="UTR or reference number" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UTR or reference number" maxLength={80} />
        <Button type="submit" loading={save.isPending}>
          Submit
        </Button>
      </div>
    </form>
  );
}

function OrderCard({ order }) {
  const pendingOffline = order.status === "PENDING" && order.provider === "OFFLINE";
  return (
    <li className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex gap-4">
        <Link to={`/app/courses/${order.courseId}`} tabIndex={-1} aria-hidden="true" className="shrink-0">
          <CoursePoster course={order.course || {}} size="thumb" className="size-14 rounded-md sm:hidden" />
          <CoursePoster course={order.course || {}} className="hidden w-28 rounded-md sm:block" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <Link to={`/app/courses/${order.courseId}`} className="min-w-0 text-base leading-snug font-bold hover:text-primary">
              {order.course?.title || "Course"}
            </Link>
            <OrderStatusBadge order={order} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {formatDate(order.createdAt)} · {PROVIDER_LABEL[order.provider] || order.provider}
            {order.receiptNo ? (
              <>
                {" · "}
                <span className="font-semibold text-fg tabular-nums">{order.receiptNo}</span>
              </>
            ) : null}
          </p>
          {order.batch && (
            <p className="mt-1 text-xs text-muted">
              <span className="font-medium text-fg">{order.batch.name}</span>
              {order.batch.startDate ? ` · ${batchStartLabel(order.batch)}` : null}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-4">
        <div>
          <p className="font-display text-xl leading-none font-bold tabular-nums">{formatINR(order.totalINR)}</p>
          <p className="mt-1 text-xs text-muted">
            {formatINR(order.amountINR)} + {formatINR(order.gstINR)} GST
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {order.receiptNo && (
            <Button variant="outline" leftIcon={Receipt} to={`/app/payments?receipt=${order.id}`}>
              View receipt
            </Button>
          )}
          {order.status === "FAILED" && (
            <Button className="font-semibold" rightIcon={ArrowRight} to={`/app/courses/${order.courseId}`}>
              Try again
            </Button>
          )}
        </div>
      </div>

      {order.status === "FAILED" && <p className="mt-3 rounded-lg bg-danger-soft px-4 py-2.5 text-xs text-danger">{order.failureReason || "The payment didn't go through."} No money was taken for this attempt.</p>}
      {order.refundINR > 0 && (
        <p className="mt-3 rounded-lg bg-surface-2 px-4 py-2.5 text-xs text-muted">
          {formatINR(order.refundINR)} refunded{order.refundedAt ? ` on ${formatDate(order.refundedAt)}` : ""}. Refunds take 5–7 working days to reach your account.
        </p>
      )}
      {pendingOffline && order.offlineReference && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft px-4 py-2.5 text-xs text-warning">
          <Clock className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          We're checking your payment (ref {order.offlineReference}). This takes up to one working day.
        </p>
      )}
      {pendingOffline && !order.offlineReference && <OfflineReference order={order} />}
    </li>
  );
}

function Totals({ orders }) {
  const paid = orders.filter((o) => o.status === "PAID");
  const pending = orders.filter((o) => o.status === "PENDING");
  const total = paid.reduce((s, o) => s + (o.totalINR || 0), 0);
  const stats = [
    { label: "Courses paid", value: paid.length },
    { label: "Total paid", value: formatINR(total) },
    { label: "Pending", value: pending.length },
  ];
  return (
    <dl className="mb-6 grid grid-cols-3 overflow-hidden rounded-xl border border-line bg-surface">
      {stats.map((s, i) => (
        <div key={s.label} className={i ? "border-l border-line px-4 py-4 sm:px-6" : "px-4 py-4 sm:px-6"}>
          <dt className="text-xs text-muted">{s.label}</dt>
          <dd className="font-display mt-1 text-lg font-bold tabular-nums sm:text-xl">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function Payments() {
  const [params] = useSearchParams();
  const receiptId = params.get("receipt");
  const { data, isLoading, error, refetch } = useMyOrders(!receiptId);

  if (receiptId) return <ReceiptPage orderId={receiptId} />;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 border-b border-line pb-5 sm:mb-8">
        <h1 className="font-display text-[1.75rem] leading-tight font-bold sm:text-4xl">Payments</h1>
        <p className="mt-1 text-[15px] text-muted">Your course payments and receipts. Fees are paid in full before a course starts.</p>
      </div>
      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !data?.length ? (
        <EmptyState icon={ReceiptText} title="No payments yet" description="When you pay for a course, your receipt shows up here." action={<Button to="/app/catalog">Explore courses</Button>} />
      ) : (
        <>
          <Totals orders={data} />
          <ul className="space-y-3">
            {data.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
