/**
 * Presentation pieces for the cart / checkout pages (calm, Udemy-checkout-like): page header with a 3-step progress bar, trust notes,
 * empty cart (with real course suggestions from /api/courses) and the "payment being checked" state.
 */
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, Check, Clock, Lock, ReceiptText, ShoppingBag } from "lucide-react";
import { api } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CourseCard, CourseCardSkeleton } from "@/components/learning/CourseCard";
import { nextOpenBatch } from "./batch";

const STEPS = ["Cart", "Payment", "Start learning"];

/** step: 0 cart, 1 payment, 2 done */
export function CheckoutSteps({ step = 0, className }) {
  return (
    <ol className={cn("flex items-center gap-2 text-xs font-semibold sm:gap-3 sm:text-sm", className)} aria-label="Checkout progress">
      {STEPS.map((s, i) => {
        const done = i < step;
        const on = i === step;
        return (
          <li key={s} className="flex items-center gap-2 sm:gap-3" aria-current={on ? "step" : undefined}>
            <span className={cn("flex items-center gap-2", on ? "text-fg" : done ? "text-success" : "text-subtle")}>
              <span
                className={cn(
                  "flex size-6 items-center justify-center rounded-full text-[11px] font-semibold",
                  on ? "bg-fg text-bg" : done ? "bg-success text-white" : "bg-surface text-subtle ring-1 ring-line-strong",
                )}
                aria-hidden="true"
              >
                {done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
              </span>
              {s}
            </span>
            {i < STEPS.length - 1 && <span className={cn("h-px w-5 sm:w-10", done ? "bg-success" : "bg-line-strong")} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

export function CheckoutHeader({ title = "Your cart", description, step = 0, count }) {
  return (
    <div className="mb-6 flex flex-col gap-4 border-b border-line pb-5 sm:mb-8 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-[1.75rem] leading-tight font-bold sm:text-4xl">
          {title}
          {count ? <span className="ml-2 align-middle text-base font-medium text-muted">({count} {count === 1 ? "course" : "courses"})</span> : null}
        </h1>
        {description && <p className="mt-1 max-w-2xl text-[15px] text-muted">{description}</p>}
      </div>
      <CheckoutSteps step={step} />
    </div>
  );
}

export function TrustNotes({ online = false, className }) {
  const items = [
    online
      ? { icon: Lock, text: "Secure payment through Razorpay. We never see your card details." }
      : { icon: Lock, text: "Safe checkout. Your seat is confirmed with your payment." },
    { icon: ReceiptText, text: "A receipt for every course, with GST shown separately." },
    { icon: CalendarCheck, text: "Your seat in the batch is held once payment is confirmed." },
  ];
  return (
    <ul className={cn("space-y-2.5", className)}>
      {items.map((it) => (
        <li key={it.text} className="flex items-start gap-2.5 text-xs leading-snug text-muted">
          <it.icon className="mt-px size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
          {it.text}
        </li>
      ))}
    </ul>
  );
}

/** Empty cart: friendly message + up to 3 open courses to pick from. */
export function EmptyCart() {
  const all = useQuery({ queryKey: ["courses", {}], queryFn: () => api.get("/api/courses"), staleTime: 300_000 });
  const picks = (Array.isArray(all.data) ? all.data : all.data?.items || []).filter((c) => !c.enrollment && c.enrolmentOpen !== false && !c.isFree && nextOpenBatch(c)).slice(0, 3);
  return (
    <div>
      <div className="rounded-xl border border-line bg-surface px-6 py-12 text-center sm:py-14">
        <ShoppingBag className="mx-auto size-10 text-subtle" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="font-display mt-4 text-xl font-bold sm:text-2xl">Your cart is empty</h2>
        <p className="mx-auto mt-2 max-w-md text-[15px] text-muted">Pick a course and a batch to get started. Every course is ₹1,999 + GST, paid once.</p>
        <Button to="/app/catalog" size="lg" className="mt-6 rounded-lg font-semibold">
          Explore courses
        </Button>
      </div>
      {(all.isLoading || picks.length > 0) && (
        <section className="mt-10" aria-labelledby="cart-suggest">
          <h2 id="cart-suggest" className="font-display mb-4 text-xl font-bold sm:text-2xl">
            Batches open now
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {all.isLoading ? [0, 1, 2].map((i) => <CourseCardSkeleton key={i} />) : picks.map((c, i) => <CourseCard key={c.id} course={c} index={i} />)}
          </div>
        </section>
      )}
    </div>
  );
}

export function PendingPayment({ reference }) {
  return (
    <div className="mx-auto max-w-xl rounded-xl border border-line bg-surface text-center" role="status">
      <div className="px-6 pt-8">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-warning-soft text-warning" aria-hidden="true">
          <Clock className="size-6" strokeWidth={2} />
        </span>
        <h2 className="font-display mt-4 text-2xl font-bold">We're checking your payment</h2>
        {reference && (
          <p className="mt-2 text-sm text-muted">
            Reference <span className="font-bold text-fg tabular-nums">{reference}</span>
          </p>
        )}
      </div>
      <div className="px-6 pt-3 pb-8 sm:px-8">
        <p className="text-[15px] text-muted">This takes up to one working day. We'll notify you when your courses unlock, and your seats are held for you once it's confirmed.</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button variant="outline" size="lg" to="/app/payments">
            View payments
          </Button>
          <Button variant="ghost" size="lg" to="/app/help">
            Get help
          </Button>
        </div>
      </div>
    </div>
  );
}
