/**
 * Cart (Learn & Earn launch, API_CONTRACT "Batches, cart & payment alerts").
 * One query key for the whole app: ["cart"] → GET /api/me/cart.
 *   const { data: cart } = useCart();            // { items, count, subtotalINR, gstPercent, gstINR, totalINR }
 *   const add = useAddToCart();  add.mutate({ courseId, batchId })
 *   const remove = useRemoveFromCart();  remove.mutate(itemId)
 * Guests: `savePendingAdd({ courseId, batchId })` before sending them to sign in; `useResumePendingCart()` (mounted in
 * the cart icon) adds the item once they are back and signed in.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";

export const CART_KEY = ["cart"];
const PENDING_KEY = "campus_pending_cart";

/** Query keys a paid or submitted checkout changes. */
export function invalidateAfterPayment(qc) {
  for (const key of [CART_KEY, ["me"], ["enrollments"], ["my-orders"], ["dashboard"], ["notifications"], ["courses"], ["course"], ["checkout"]]) qc.invalidateQueries({ queryKey: key });
}

export function useCart({ enabled = true } = {}) {
  const { isAuthed } = useAuth();
  return useQuery({
    queryKey: CART_KEY,
    queryFn: () => api.get("/api/me/cart"),
    enabled: Boolean(isAuthed && enabled),
    staleTime: 15_000,
    retry: (n, e) => e?.status !== 404 && e?.status !== 401 && n < 1,
  });
}

/** Cart line for a course, or null. */
export const lineForCourse = (cart, courseId) => (cart?.items || []).find((l) => l.course?.id === courseId) || null;

export function useAddToCart({ silent = false } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ courseId, batchId }) => api.post("/api/me/cart", { courseId, batchId }),
    onSuccess: (cart) => {
      if (cart && Array.isArray(cart.items)) qc.setQueryData(CART_KEY, cart);
      qc.invalidateQueries({ queryKey: CART_KEY });
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: CART_KEY });
      if (!silent) toast.error(e.message);
    },
  });
}

export function useRemoveFromCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId) => api.delete(`/api/me/cart/${itemId}`),
    onSuccess: (cart) => {
      if (cart && Array.isArray(cart.items)) qc.setQueryData(CART_KEY, cart);
      qc.invalidateQueries({ queryKey: CART_KEY });
    },
    onError: (e) => toast.error(e.message),
  });
}

export function savePendingAdd({ courseId, batchId }) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ courseId, batchId, at: Date.now() }));
  } catch {
    /* storage unavailable: they pick the batch again after signing in */
  }
}

function takePendingAdd() {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_KEY);
    const v = JSON.parse(raw);
    // stale intents (older than a day) are dropped
    if (!v?.courseId || !v?.batchId || Date.now() - (v.at || 0) > 86_400_000) return null;
    return v;
  } catch {
    return null;
  }
}

let resuming = false;
/** Adds the item a guest chose before signing in. Safe to mount more than once. */
export function useResumePendingCart() {
  const { isAuthed } = useAuth();
  const navigate = useNavigate();
  const add = useAddToCart({ silent: true });
  useEffect(() => {
    if (!isAuthed || resuming) return;
    const pending = takePendingAdd();
    if (!pending) return;
    resuming = true;
    add.mutate(pending, {
      onSuccess: () => toast.success("Added to your cart", { action: { label: "Go to cart", onClick: () => navigate("/app/cart") } }),
      onError: (e) => toast.error(`We couldn't add that course to your cart. ${e.message}`),
      onSettled: () => {
        resuming = false;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthed]);
}
