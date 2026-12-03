/**
 * /app/cart (Learn & Earn launch): lines → totals → consents → payment method → one payment for the whole cart.
 * POST /api/me/cart/checkout → Razorpay (verify at /api/checkouts/:id/razorpay/verify) | offline reference | DEMO (demo engine).
 * Success → /app/cart/success?checkout=<id>. A 409 (a batch filled or closed meanwhile) refetches the cart so the line shows its problem.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Building2, CalendarCheck, Lock, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, IS_DEMO } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatINR, appPath } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Skeleton, Spinner } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/campus";
import { CheckoutHeader, EmptyCart, PendingPayment, TrustNotes } from "@/components/cart/CheckoutParts";
import { ConsentCheckboxes, allAccepted } from "@/components/legal/ConsentCheckboxes";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { MethodPicker, loadRazorpay, usePaymentMethods } from "@/components/payments/CheckoutDialog";
import { CartLine, CartLineSkeleton } from "@/components/cart/CartLine";
import { invalidateAfterPayment, useCart, useRemoveFromCart } from "@/components/cart/useCart";

const REQUIRED = ["TERMS", "PRIVACY", "REFUND"];
const CHECKOUT_KEY = "campus_cart_checkout";

const store = {
  get: () => {
    try {
      return sessionStorage.getItem(CHECKOUT_KEY);
    } catch {
      return null;
    }
  },
  set: (id) => {
    try {
      sessionStorage.setItem(CHECKOUT_KEY, id);
    } catch {
      /* storage unavailable */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(CHECKOUT_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

function TotalRows({ cart }) {
  const n = cart.count ?? cart.items.length;
  return (
    <dl className="space-y-2.5 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-muted">
          Subtotal ({n} {n === 1 ? "course" : "courses"})
        </dt>
        <dd className="font-semibold tabular-nums">{formatINR(cart.subtotalINR)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-muted">GST ({cart.gstPercent ?? 18}%)</dt>
        <dd className="font-semibold tabular-nums">{formatINR(cart.gstINR)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t border-line pt-3">
        <dt className="font-bold">Total</dt>
        <dd className="font-display text-2xl font-bold tabular-nums">{formatINR(cart.totalINR)}</dd>
      </div>
    </dl>
  );
}

function CartSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
      <ul className="rounded-xl border border-line bg-surface p-5">
        <CartLineSkeleton />
        <CartLineSkeleton />
      </ul>
      <Skeleton className="h-[28rem] rounded-xl" />
    </div>
  );
}

const NEXT_STEPS = [
  { title: "Pay once", text: "One payment for every course in your cart." },
  { title: "Get your receipt", text: "Receipts appear on your Payments page." },
  { title: "Start learning", text: "Courses unlock as soon as payment is confirmed." },
];

export default function Cart() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { user, refreshUser } = useAuth();
  const cart = useCart();
  const remove = useRemoveFromCart();
  const { methods, payments } = usePaymentMethods();

  const [stage, setStage] = useState("review"); // review | processing | offline | pending
  const [method, setMethod] = useState(methods[0]?.id || null);
  const [consents, setConsents] = useState({});
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState(null);
  const [checkout, setCheckout] = useState(null);
  const [orders, setOrders] = useState([]);
  const [reference, setReference] = useState("");
  const lastError = useRef(null);

  useEffect(() => {
    if (!method && methods[0]) setMethod(methods[0].id);
  }, [method, methods]);

  // resume an offline checkout started earlier in this tab
  const storedId = store.get();
  const resume = useQuery({ queryKey: ["checkout", storedId], queryFn: () => api.get(`/api/checkouts/${storedId}`), enabled: Boolean(storedId), retry: false });
  useEffect(() => {
    const r = resume.data;
    if (!r?.checkout) return;
    if (r.checkout.status === "PAID") {
      store.clear();
      navigate(`/app/cart/success?checkout=${r.checkout.id}`, { replace: true });
    } else if (r.checkout.status === "PENDING" && r.checkout.provider === "OFFLINE") {
      setCheckout(r.checkout);
      setOrders(r.orders || []);
      setStage(r.checkout.offlineReference || (r.orders || []).some((o) => o.offlineReference) ? "pending" : "offline");
    } else store.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume.data]);

  const finish = (id) => {
    store.clear();
    invalidateAfterPayment(qc);
    refreshUser?.().catch(() => {});
    navigate(`/app/cart/success?checkout=${id}`);
  };
  const fail = (message) => {
    setFailure(message || "The payment didn't go through.");
    setStage("review");
    qc.invalidateQueries({ queryKey: ["my-orders"] });
  };

  const verify = useMutation({
    mutationFn: ({ id, response }) => api.post(`/api/checkouts/${id}/razorpay/verify`, response),
    onMutate: () => setStage("processing"),
    onSuccess: (res, { id }) => finish(res?.checkout?.id || id),
    onError: (e) => fail(`${e.message} If money left your account, contact support with your payment details.`),
  });

  async function openRazorpay(co, rp) {
    let Razorpay;
    try {
      Razorpay = await loadRazorpay();
    } catch (e) {
      return fail(e.message);
    }
    lastError.current = null;
    const n = cart.data?.items?.length || 0;
    const rzp = new Razorpay({
      key: rp.keyId,
      order_id: rp.orderId,
      amount: rp.amount,
      currency: rp.currency,
      name: "Catalance Campus",
      description: n === 1 ? cart.data.items[0].course?.title || "Course" : `${n} courses`,
      prefill: { name: user?.name || "", email: user?.email || "" },
      theme: { color: getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() || "#D9692A" },
      handler: (response) => verify.mutate({ id: co.id, response }),
      modal: {
        ondismiss: () => {
          if (lastError.current) fail(lastError.current);
          else {
            setStage("review");
            toast("Payment cancelled. You can try again.");
          }
        },
      },
    });
    rzp.on("payment.failed", (resp) => {
      lastError.current = resp?.error?.description || "The bank declined the payment.";
    });
    rzp.open();
  }

  const pay = useMutation({
    mutationFn: ({ simulate } = {}) => api.post("/api/me/cart/checkout", { provider: method, consents: REQUIRED, ...(simulate ? { simulate } : {}) }),
    onMutate: () => {
      setFailure(null);
      setStage("processing");
    },
    onSuccess: (res) => {
      const co = res.checkout;
      setCheckout(co);
      setOrders(res.orders || []);
      if (co.status === "PAID") return finish(co.id);
      if (co.status === "FAILED") return fail(res.orders?.[0]?.failureReason);
      if (co.provider === "OFFLINE") {
        store.set(co.id);
        return setStage(co.offlineReference || (res.orders || []).some((o) => o.offlineReference) ? "pending" : "offline");
      }
      if (co.provider === "RAZORPAY" && res.razorpay) return openRazorpay(co, res.razorpay);
      setStage("review");
    },
    onError: (e) => {
      setStage("review");
      if (e.status === 409) {
        cart.refetch();
        toast.error(e.message || "Something in your cart changed. Check the highlighted course.");
      } else if (e.status === 400) toast.error(e.message);
      else fail(e.message);
    },
  });

  const submitRef = useMutation({
    mutationFn: () => api.post(`/api/checkouts/${checkout.id}/offline-reference`, { reference: reference.trim() }),
    onSuccess: () => {
      setOrders((os) => os.map((o) => ({ ...o, offlineReference: reference.trim() })));
      setStage("pending");
      invalidateAfterPayment(qc);
    },
    onError: (e) => toast.error(e.message),
  });

  const onPay = (simulate) => {
    setTried(true);
    if (!allAccepted(consents, REQUIRED)) return;
    if (!method) return toast.error("No payment method is available right now. Contact support.");
    pay.mutate({ simulate });
  };

  const count = cart.data?.count ?? cart.data?.items?.length ?? 0;
  const header = (
    <CheckoutHeader
      step={stage === "pending" ? 2 : stage === "offline" || stage === "processing" ? 1 : 0}
      count={count}
      description="Pick your batches, pay once, and your seats are yours."
    />
  );

  if (stage === "pending")
    return (
      <div>
        {header}
        <PendingPayment reference={checkout?.offlineReference || orders.find((o) => o.offlineReference)?.offlineReference || reference} />
      </div>
    );

  if (cart.isLoading || (storedId && resume.isLoading))
    return (
      <div>
        {header}
        <CartSkeleton />
      </div>
    );
  if (cart.error)
    return (
      <div>
        {header}
        <ErrorState error={cart.error} onRetry={cart.refetch} />
      </div>
    );

  const data = cart.data || { items: [] };
  const items = data.items || [];
  if (!items.length && stage !== "offline")
    return (
      <div>
        {header}
        <EmptyCart />
      </div>
    );

  const blocked = items.some((l) => l.available === false);
  const busy = stage === "processing" || pay.isPending || verify.isPending;

  const online = methods.some((m) => m.id === "RAZORPAY");
  const payLabel = method === "OFFLINE" ? "Continue" : `Pay ${formatINR(data.totalINR)}`;
  // mobile pay bar: same action as the main button; if consents are missing it takes you to them
  const payFromBar = () => {
    if (!allAccepted(consents, REQUIRED)) {
      setTried(true);
      document.getElementById("checkout-summary")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    onPay();
  };

  return (
    <div className="pb-28 lg:pb-0">
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-8">
        <section aria-label="Courses in your cart" className="min-w-0">
          {items.length > 0 ? (
            <ul className="rounded-xl border border-line bg-surface p-4 sm:p-6">
              {items.map((l) => (
                <CartLine key={l.id} line={l} onRemove={(line) => remove.mutate(line.id)} removing={remove.isPending && remove.variables === l.id} disabled={busy || stage === "offline"} />
              ))}
            </ul>
          ) : null}
          <p className="mt-3 flex items-start gap-2 px-1 text-xs leading-relaxed text-muted">
            <CalendarCheck className="mt-px size-4 shrink-0" aria-hidden="true" />
            Seats are confirmed when your payment is. If a batch fills up before you pay, we'll ask you to pick another one.
          </p>
          {stage !== "offline" && (
            <Button to="/app/catalog" variant="outline" className="mt-4" leftIcon={Plus}>
              Add another course
            </Button>
          )}

          <div className="mt-8 hidden border-t border-line pt-6 sm:block">
            <p className="font-display text-lg font-bold">What happens next</p>
            <ol className="mt-3 grid gap-4 sm:grid-cols-3">
              {NEXT_STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line-strong text-xs font-semibold tabular-nums" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">
                      {s.title}
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted">{s.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <aside id="checkout-summary" className="scroll-mt-24 lg:sticky lg:top-24">
          <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
            {stage === "offline" && checkout ? (
              <form
                className="space-y-5 p-5 sm:p-6"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reference.trim().length < 4) return toast.error("Enter the UTR or reference number.");
                  submitRef.mutate();
                }}
              >
                <div>
                  <h2 className="font-display flex items-center gap-2 text-xl font-bold">
                    <Building2 className="size-5 text-muted" aria-hidden="true" /> Pay by bank transfer or UPI
                  </h2>
                  <div className="mt-3 flex items-baseline justify-between gap-3 rounded-lg border border-line px-4 py-3">
                    <span className="text-sm text-muted">Amount to pay</span>
                    <span className="font-display text-2xl font-bold tabular-nums">{formatINR(checkout.totalINR)}</span>
                  </div>
                </div>
                <ol className="space-y-3 text-sm">
                  <li className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line-strong text-[11px] font-semibold">1</span>
                    <span className="text-muted">{payments.offlineInstructions}</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line-strong text-[11px] font-semibold">2</span>
                    <span className="min-w-0 text-muted">
                      Add <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs font-semibold break-all text-fg">{checkout.id}</span> in the payment note.
                    </span>
                  </li>
                </ol>
                <Field label="UTR or reference number" htmlFor="cart-offline-ref" hint="You'll find it in your bank or UPI app after paying.">
                  <Input id="cart-offline-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. 412598730021" autoComplete="off" maxLength={80} />
                </Field>
                <Button type="submit" size="xl" className="w-full rounded-lg font-semibold" loading={submitRef.isPending}>
                  Submit reference
                </Button>
                <button
                  type="button"
                  className="min-h-10 w-full cursor-pointer text-center text-sm text-muted underline-offset-4 hover:text-fg hover:underline"
                  onClick={() => {
                    store.clear();
                    setCheckout(null);
                    setStage("review");
                  }}
                >
                  Choose another payment method
                </button>
              </form>
            ) : (
              <>
                <div className="space-y-6 p-5 sm:p-6">
                  <div>
                    <h2 className="font-display mb-4 text-xl font-bold">Order summary</h2>
                    <TotalRows cart={data} />
                    <p className="mt-3 text-xs leading-relaxed text-muted">
                      100% advance. Your courses unlock once payment is confirmed. Refunds follow the{" "}
                      <a href={appPath("/legal/refund")} target="_blank" rel="noreferrer" className="font-semibold text-primary underline-offset-4 hover:underline">
                        refund policy
                      </a>
                      .
                    </p>
                  </div>

                  {failure && (
                    <p className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {failure}
                    </p>
                  )}

                  {methods.length ? (
                    <div>
                      <p className="mb-2.5 text-sm font-semibold">Payment method</p>
                      <MethodPicker methods={methods} value={method} onChange={setMethod} disabled={busy} />
                    </div>
                  ) : (
                    <p className="rounded-lg bg-surface-2 px-4 py-3 text-sm text-muted">Payment isn't available right now. Please contact support.</p>
                  )}

                  <ConsentCheckboxes purposes={REQUIRED} value={consents} onChange={setConsents} showError={tried} disabled={busy} />

                  <div className="space-y-2">
                    {stage === "processing" ? (
                      <div className="flex flex-col items-center rounded-lg bg-surface-2 py-4 text-center" role="status" aria-live="polite">
                        <Spinner className="size-6" />
                        <p className="mt-2 text-xs text-muted">Processing payment. Don't close this window.</p>
                      </div>
                    ) : (
                      <Button
                        size="xl"
                        className="w-full rounded-lg font-semibold"
                        onClick={() => onPay()}
                        disabled={!methods.length || blocked}
                        leftIcon={method === "OFFLINE" ? undefined : Lock}
                        rightIcon={method === "OFFLINE" ? ArrowRight : undefined}
                      >
                        {payLabel}
                      </Button>
                    )}
                    {blocked && <p className="text-center text-xs text-warning">Remove or change the highlighted course to continue.</p>}
                    {IS_DEMO && method === "DEMO" && stage !== "processing" && !blocked && (
                      <button type="button" className="min-h-9 w-full cursor-pointer text-center text-xs text-muted underline-offset-4 hover:underline" onClick={() => onPay("fail")}>
                        Demo: simulate a failed payment
                      </button>
                    )}
                  </div>
                </div>
                <div className="space-y-4 border-t border-line px-5 py-5 sm:px-6">
                  <TrustNotes online={online} />
                  <NoGuarantee />
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile sticky pay bar */}
      {stage !== "offline" && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-surface px-4 py-3 shadow-[0_-4px_12px_-6px_rgb(0_0_0/0.12)] lg:hidden">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold text-muted">Total with GST</p>
              <p className="font-display text-xl leading-tight font-bold tabular-nums">{formatINR(data.totalINR)}</p>
            </div>
            <Button
              size="lg"
              className="rounded-lg font-semibold"
              onClick={payFromBar}
              loading={busy}
              disabled={!methods.length || blocked}
              leftIcon={method === "OFFLINE" ? undefined : Lock}
              rightIcon={method === "OFFLINE" ? ArrowRight : undefined}
            >
              {payLabel}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
