/**
 * /app/cart (Learn & Earn launch): lines → totals → consents → payment method → one payment for the whole cart.
 * POST /api/me/cart/checkout → Razorpay (verify at /api/checkouts/:id/razorpay/verify) | offline reference | DEMO (demo engine).
 * Success → /app/cart/success?checkout=<id>. A 409 (a batch filled or closed meanwhile) refetches the cart so the line shows its problem.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Clock, Compass, Lock, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { api, IS_DEMO } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Skeleton, Spinner } from "@/components/ui/primitives";
import { EmptyState, ErrorState, PageHeader } from "@/components/ui/campus";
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
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-muted">
          Subtotal ({cart.count ?? cart.items.length} {(cart.count ?? cart.items.length) === 1 ? "course" : "courses"})
        </dt>
        <dd className="tabular-nums">{formatINR(cart.subtotalINR)}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-muted">GST ({cart.gstPercent ?? 18}%)</dt>
        <dd className="tabular-nums">{formatINR(cart.gstINR)}</dd>
      </div>
      <div className="flex justify-between gap-4 border-t border-line pt-2 text-base font-medium">
        <dt>Total</dt>
        <dd className="tabular-nums">{formatINR(cart.totalINR)}</dd>
      </div>
    </dl>
  );
}

function CartSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        <CartLineSkeleton />
        <CartLineSkeleton />
      </ul>
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  );
}

function PendingState({ reference }) {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-line bg-surface p-6 text-center sm:p-8" role="status">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-surface-2 text-muted">
        <Clock className="size-5" strokeWidth={1.75} />
      </span>
      <h2 className="mt-4 text-xl font-medium tracking-tight">We're checking your payment</h2>
      <p className="mt-2 text-sm text-muted">
        {reference ? `Reference ${reference}. ` : ""}This takes up to one working day. We'll notify you when your courses unlock, and your seats are held for you once it's confirmed.
      </p>
      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
        <Button variant="outline" to="/app/payments">
          View payments
        </Button>
        <Button variant="ghost" to="/app/help">
          Get help
        </Button>
      </div>
    </div>
  );
}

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

  const header = <PageHeader eyebrow="Checkout" title="Your cart" description="Pick your batches, pay once, and your seats are yours." />;

  if (stage === "pending")
    return (
      <div>
        {header}
        <PendingState reference={checkout?.offlineReference || orders.find((o) => o.offlineReference)?.offlineReference || reference} />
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
        <EmptyState
          icon={ShoppingBag}
          title="Your cart is empty"
          description="Pick a course and a batch to get started. Every course is ₹1,999 + GST."
          action={
            <Button to="/app/catalog" leftIcon={Compass}>
              Explore courses
            </Button>
          }
        />
      </div>
    );

  const blocked = items.some((l) => l.available === false);
  const busy = stage === "processing" || pay.isPending || verify.isPending;

  return (
    <div>
      {header}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <section aria-label="Courses in your cart" className="min-w-0">
          {items.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {items.map((l) => (
                <CartLine key={l.id} line={l} onRemove={(line) => remove.mutate(line.id)} removing={remove.isPending && remove.variables === l.id} disabled={busy || stage === "offline"} />
              ))}
            </ul>
          ) : null}
          <p className="mt-4 text-xs text-muted">
            Seats are confirmed when your payment is. If a batch fills up before you pay, we'll ask you to pick another one.
          </p>
        </section>

        <aside className="lg:sticky lg:top-24">
          <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
            {stage === "offline" && checkout ? (
              <form
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reference.trim().length < 4) return toast.error("Enter the UTR or reference number.");
                  submitRef.mutate();
                }}
              >
                <div>
                  <h2 className="text-lg font-medium tracking-tight">Pay by bank transfer or UPI</h2>
                  <p className="mt-1 text-sm text-muted">
                    Amount to pay <span className="font-medium text-fg tabular-nums">{formatINR(checkout.totalINR)}</span>
                  </p>
                </div>
                <div className="text-sm">
                  <p className="font-medium">How to pay</p>
                  <p className="mt-1 text-muted">{payments.offlineInstructions}</p>
                  <p className="mt-2 text-muted">
                    Add <span className="font-medium break-all text-fg">{checkout.id}</span> in the payment note.
                  </p>
                </div>
                <Field label="UTR or reference number" htmlFor="cart-offline-ref" hint="You'll find it in your bank or UPI app after paying.">
                  <Input id="cart-offline-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. 412598730021" autoComplete="off" maxLength={80} />
                </Field>
                <Button type="submit" size="lg" className="w-full" loading={submitRef.isPending}>
                  Submit reference
                </Button>
                <button
                  type="button"
                  className="w-full cursor-pointer text-center text-xs text-muted underline-offset-4 hover:underline"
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
              <div className="space-y-6">
                <div>
                  <h2 className="mb-4 text-lg font-medium tracking-tight">Order summary</h2>
                  <TotalRows cart={data} />
                  <p className="mt-3 text-xs text-muted">
                    100% advance. Your courses unlock once payment is confirmed. Refunds follow the{" "}
                    <a href="/legal/refund" target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
                      refund policy
                    </a>
                    .
                  </p>
                </div>

                {failure && (
                  <p className="flex items-start gap-2 rounded-xl bg-danger-soft px-3.5 py-3 text-sm text-danger" role="alert">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {failure}
                  </p>
                )}

                {methods.length ? (
                  <div>
                    <p className="mb-2 text-sm font-medium">Payment method</p>
                    <MethodPicker methods={methods} value={method} onChange={setMethod} disabled={busy} />
                  </div>
                ) : (
                  <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-sm text-muted">Payment isn't available right now. Please contact support.</p>
                )}

                <ConsentCheckboxes purposes={REQUIRED} value={consents} onChange={setConsents} showError={tried} disabled={busy} />

                <div className="space-y-2">
                  {stage === "processing" ? (
                    <div className="flex flex-col items-center py-3 text-center" role="status" aria-live="polite">
                      <Spinner className="size-6" />
                      <p className="mt-2 text-xs text-muted">Processing payment. Don't close this window.</p>
                    </div>
                  ) : (
                    <Button size="lg" className="w-full" onClick={() => onPay()} disabled={!methods.length || blocked} leftIcon={method === "OFFLINE" ? undefined : Lock} rightIcon={method === "OFFLINE" ? ArrowRight : undefined}>
                      {method === "OFFLINE" ? "Continue" : `Pay ${formatINR(data.totalINR)}`}
                    </Button>
                  )}
                  {blocked && <p className="text-center text-xs text-warning">Remove or change the highlighted course to continue.</p>}
                  {IS_DEMO && method === "DEMO" && stage !== "processing" && !blocked && (
                    <button type="button" className="w-full cursor-pointer text-center text-xs text-muted underline-offset-4 hover:underline" onClick={() => onPay("fail")}>
                      Demo: simulate a failed payment
                    </button>
                  )}
                </div>
                <NoGuarantee />
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
