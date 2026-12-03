/**
 * /app/cart/success?checkout=<id>: a calm confirmation with each course, its batch and start date, receipts and "Start learning".
 * GET /api/checkouts/:id → { checkout, orders }. Offline checkouts that are still being checked show that instead.
 */
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, Check, Clock, Receipt, ShoppingBag } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { OrderStatusBadge } from "@/components/payments/shared";
import { batchStartLabel } from "@/components/cart/batch";
import { invalidateAfterPayment } from "@/components/cart/useCart";
import { CheckoutSteps } from "@/components/cart/CheckoutParts";

function SuccessSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Skeleton className="h-24 rounded-xl" />
      <Skeleton className="h-32 rounded-xl" />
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

  const one = orders.length === 1;
  const firstStart = orders
    .map((o) => o.batch)
    .filter((b) => b?.startDate)
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate))[0];

  const next = pending
    ? [
        { title: "We check your payment", text: "This takes up to one working day." },
        { title: "We notify you", text: "You get a notification when your courses unlock." },
        { title: "Start learning", text: "Your seat is held for you once it's confirmed." },
      ]
    : [
        { title: "Start your first lesson", text: "Your course is open now. Begin any time." },
        { title: "Learn with your batch", text: firstStart ? `${batchStartLabel(firstStart)}. Keep up with the plan.` : "Follow the day-by-day plan." },
        { title: "Pass and get verified", text: "Submit your final project. Pass to verify your skill." },
      ];

  return (
    <div className="mx-auto max-w-3xl">
      <CheckoutSteps step={pending ? 1 : 3} className="mb-6" />

      <motion.section
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
        className="flex flex-col items-start gap-4 border-b border-line pb-6 sm:flex-row sm:items-center"
        aria-labelledby="success-title"
      >
        <span
          className={`flex size-12 shrink-0 items-center justify-center rounded-full ${pending ? "bg-warning-soft text-warning" : "bg-success text-white"}`}
          aria-hidden="true"
        >
          {pending ? <Clock className="size-6" strokeWidth={2} /> : <Check className="size-6" strokeWidth={3} />}
        </span>
        <div className="min-w-0">
          <h1 id="success-title" className="font-display text-2xl leading-tight font-bold sm:text-3xl">
            {pending ? "Almost there" : "Payment successful. You're in."}
          </h1>
          <p className="mt-1 text-[15px] text-muted">
            {pending
              ? "We're checking your bank or UPI payment. This takes up to one working day. We'll notify you when your courses unlock."
              : `${formatINR(checkout.totalINR)} paid. Your seat${one ? " is" : "s are"} booked and your course${one ? " is" : "s are"} unlocked.`}
          </p>
        </div>
      </motion.section>

      <h2 className="font-display mt-8 mb-3 text-lg font-bold">{one ? "Your course" : "Your courses"}</h2>
      <ul className="rounded-xl border border-line bg-surface px-4 sm:px-6">
        {orders.map((o) => (
          <li key={o.id} className="flex flex-col gap-4 border-b border-line py-5 last:border-b-0 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 gap-4">
              <CoursePoster course={o.course || {}} size="thumb" className="size-16 rounded-md sm:hidden" />
              <CoursePoster course={o.course || {}} className="hidden w-32 rounded-md sm:block" />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-base leading-snug font-bold">{o.course?.title || "Course"}</p>
                {o.batch && (
                  <p className="mt-1 text-[13px] text-muted">
                    <span className="font-medium text-fg">{o.batch.name}</span>
                    {o.batch.startDate ? ` · ${batchStartLabel(o.batch)}` : null}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <OrderStatusBadge order={o} />
                  {o.receiptNo && (
                    <span className="tabular-nums">
                      Receipt <span className="font-semibold text-fg">{o.receiptNo}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
            {(o.receiptNo || o.status === "PAID") && (
              <div className="flex shrink-0 flex-col-reverse gap-2 sm:flex-row">
                {o.receiptNo && (
                  <Button variant="outline" leftIcon={Receipt} to={`/app/payments?receipt=${o.id}`}>
                    View receipt
                  </Button>
                )}
                {o.status === "PAID" && (
                  <Button className="font-semibold" rightIcon={ArrowRight} to={`/app/courses/${o.courseId || o.course?.id}`}>
                    Start learning
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <section className="mt-8" aria-labelledby="next-title">
        <h2 id="next-title" className="font-display text-lg font-bold">
          What happens next
        </h2>
        <ol className="mt-3 grid gap-4 sm:grid-cols-3">
          {next.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line-strong text-xs font-semibold tabular-nums" aria-hidden="true">
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{s.title}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-8 flex flex-col gap-2 border-t border-line pt-6 sm:flex-row">
        {pending ? (
          <>
            <Button variant="outline" size="lg" to="/app/payments">
              View payments
            </Button>
            <Button variant="ghost" size="lg" to="/app/help">
              Get help
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="lg" to="/app/learn">
              Go to my learning
            </Button>
            <Button variant="ghost" size="lg" to="/app/catalog">
              Explore more courses
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
