/**
 * /app/cart/success?checkout=<id>: "You're in" with each course, its batch and start date, receipts and "Start learning".
 * GET /api/checkouts/:id → { checkout, orders }. Offline checkouts that are still being checked show that instead.
 */
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, CalendarDays, CheckCircle2, Clock, Receipt, ShoppingBag } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { CalmCover } from "@/components/learning/Cover";
import { OrderStatusBadge } from "@/components/payments/shared";
import { batchStartLabel } from "@/components/cart/batch";
import { invalidateAfterPayment } from "@/components/cart/useCart";

function SuccessSkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Skeleton className="mx-auto size-12 rounded-full" />
      <Skeleton className="mx-auto h-10 w-48" />
      <Skeleton className="mx-auto h-5 w-72" />
      <Skeleton className="mt-8 h-32 rounded-2xl" />
    </div>
  );
}

export default function CartSuccess() {
  const [params] = useSearchParams();
  const id = params.get("checkout");
  const qc = useQueryClient();
  const { refreshUser } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["checkout", id],
    queryFn: () => api.get(`/api/checkouts/${id}`),
    enabled: Boolean(id),
    retry: (n, e) => e?.status !== 404 && n < 2,
  });

  const paid = data?.checkout?.status === "PAID";
  useEffect(() => {
    if (!paid) return;
    invalidateAfterPayment(qc);
    refreshUser?.().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paid]);

  if (!id || error?.status === 404)
    return (
      <EmptyState
        icon={ShoppingBag}
        title="No payment to show"
        description="We couldn't find this checkout. Your payments and receipts are always on the Payments page."
        action={
          <Button variant="outline" to="/app/payments">
            View payments
          </Button>
        }
      />
    );
  if (isLoading) return <SuccessSkeleton />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const { checkout, orders = [] } = data;
  const pending = checkout.status === "PENDING";

  if (!paid && !pending)
    return (
      <EmptyState
        icon={ShoppingBag}
        title="This payment didn't go through"
        description="No money was taken for this attempt. Your courses are still in your cart."
        action={<Button to="/app/cart">Back to cart</Button>}
      />
    );

  return (
    <div className="mx-auto max-w-2xl">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="text-center">
        <span className={pending ? "mx-auto flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted" : "mx-auto flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary"}>
          {pending ? <Clock className="size-5" strokeWidth={1.75} /> : <CheckCircle2 className="size-6" strokeWidth={1.75} />}
        </span>
        <h1 className="mt-5 text-3xl leading-[1.1] font-medium tracking-tight sm:text-5xl">
          {pending ? (
            <>
              Almost <em className="accent">there</em>
            </>
          ) : (
            <>
              You're <em className="accent">in</em>
            </>
          )}
        </h1>
        <p className="mx-auto mt-4 max-w-md text-base text-balance text-muted">
          {pending
            ? "We're checking your bank or UPI payment. This takes up to one working day. We'll notify you when your courses unlock."
            : `${formatINR(checkout.totalINR)} paid. Your seat${orders.length === 1 ? " is" : "s are"} booked and your course${orders.length === 1 ? " is" : "s are"} unlocked.`}
        </p>
      </motion.div>

      <ul className="mt-10 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {orders.map((o) => (
          <li key={o.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <CalmCover slug={o.course?.track?.slug || o.course?.serviceKey || o.course?.slug} size="sm" className="size-14 shrink-0 rounded-xl border border-line" />
              <div className="min-w-0">
                <p className="line-clamp-2 font-medium tracking-tight">{o.course?.title || "Course"}</p>
                {o.batch && (
                  <p className="mt-0.5 flex items-start gap-1.5 text-sm text-muted">
                    <CalendarDays className="mt-[3px] size-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                    <span className="min-w-0">
                      {o.batch.name}
                      {o.batch.startDate ? ` · ${batchStartLabel(o.batch)}` : ""}
                    </span>
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <OrderStatusBadge order={o} />
                  {o.receiptNo && <span className="tabular-nums">{o.receiptNo}</span>}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {o.receiptNo && (
                <Button size="sm" variant="outline" leftIcon={Receipt} to={`/app/payments?receipt=${o.id}`}>
                  Receipt
                </Button>
              )}
              {o.status === "PAID" && (
                <Button size="sm" rightIcon={ArrowRight} to={`/app/courses/${o.courseId || o.course?.id}`}>
                  Start learning
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:justify-center">
        {pending ? (
          <>
            <Button variant="outline" to="/app/payments">
              View payments
            </Button>
            <Button variant="ghost" to="/app/help">
              Get help
            </Button>
          </>
        ) : (
          <>
            <Button variant="brandOutline" to="/app/learn">
              Go to my learning
            </Button>
            <Button variant="ghost" to="/app/catalog">
              Explore more courses
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
