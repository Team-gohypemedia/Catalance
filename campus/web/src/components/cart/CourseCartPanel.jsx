/**
 * Course page purchase panel for batch courses: batch picker → price → "Add to cart" / "Go to cart" / "Change batch".
 * Guests are sent through sign-in (`?next=`) and the item is added when they come back (sessionStorage intent).
 * Props: { course } (course detail with `batches`). Enrolled students never see this (the course page shows progress).
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Clock } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { usePlatformConfig } from "@/lib/platform";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { priceBreakdown } from "@/components/payments/shared";
import { useMyOrders } from "@/components/payments/EnrolButton";
import { BatchPicker } from "./BatchPicker";
import { batchAvailable } from "./batch";
import { lineForCourse, savePendingAdd, useAddToCart, useCart } from "./useCart";

/** "₹1,999 + 18% GST · ₹2,359 total" */
export function CoursePriceBlock({ course, className }) {
  const { pricing } = usePlatformConfig();
  const gst = course.gstPercent ?? pricing?.gstPercent ?? 18;
  const total = course.priceWithGstINR ?? priceBreakdown(course.priceINR, gst).totalINR;
  return (
    <div className={className}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p className="font-display text-[2rem] leading-none font-bold tabular-nums">{formatINR(course.priceINR)}</p>
        <span className="text-sm text-muted">+ {gst}% GST</span>
      </div>
      <p className="mt-1.5 text-[13px] text-muted">
        <span className="font-semibold text-fg tabular-nums">{formatINR(total)}</span> total with GST. Pay once, before your batch starts.
      </p>
    </div>
  );
}

export function CourseCartPanel({ course, idPrefix = "batch" }) {
  const { isAuthed } = useAuth();
  const navigate = useNavigate();
  const cart = useCart();
  const orders = useMyOrders(isAuthed);
  const add = useAddToCart();
  const line = lineForCourse(cart.data, course.id);
  const batches = course.batches || [];
  const firstOpen = batches.find(batchAvailable)?.id || null;
  const [batchId, setBatchId] = useState(line?.batch?.id || firstOpen);

  // once the cart loads, select the batch already in it
  useEffect(() => {
    if (line?.batch?.id) setBatchId(line.batch.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line?.batch?.id]);

  const selected = batches.find((b) => b.id === batchId) || null;
  const selectedOk = selected && batchAvailable(selected);
  const pendingOrder = (orders.data || []).find((o) => o.courseId === course.id && o.status === "PENDING" && o.provider === "OFFLINE" && o.offlineReference);

  const addToCart = () => {
    if (!selectedOk) return toast.error("Pick a batch first.");
    if (!isAuthed) {
      savePendingAdd({ courseId: course.id, batchId });
      return navigate(`/login?next=${encodeURIComponent(`/app/courses/${course.id}`)}`);
    }
    add.mutate(
      { courseId: course.id, batchId },
      {
        onSuccess: () => {
          if (line) toast.success(`Batch changed to ${selected.name}`);
          else toast.success("Added to your cart", { action: { label: "Go to cart", onClick: () => navigate("/app/cart") } });
        },
      },
    );
  };

  const inCartSame = line && line.batch?.id === batchId;

  return (
    <div>
      <CoursePriceBlock course={course} />
      <div className="mt-5">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <p id={`${idPrefix}-label`} className="text-sm font-semibold">
            Choose your batch
          </p>
          <span className="text-xs text-subtle">Limited seats</span>
        </div>
        {isAuthed && cart.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 rounded-lg" />
            <Skeleton className="h-20 rounded-lg" />
          </div>
        ) : (
          <BatchPicker batches={batches} value={batchId} onChange={setBatchId} inCartBatchId={line?.batch?.id} disabled={add.isPending} />
        )}
      </div>

      <div className="mt-5 space-y-2">
        {pendingOrder ? (
          <>
            <Button size="xl" variant="outline" className="w-full rounded-lg" leftIcon={Clock} to="/app/payments">
              Payment being checked
            </Button>
            <p className="text-center text-xs text-muted">We're confirming your bank or UPI payment. Your course unlocks when it's verified.</p>
          </>
        ) : !line ? (
          <Button size="xl" className="w-full rounded-lg font-semibold" onClick={addToCart} loading={add.isPending} disabled={!batches.some(batchAvailable)}>
            Add to cart
          </Button>
        ) : inCartSame ? (
          <Button size="xl" className="w-full rounded-lg font-semibold" to="/app/cart" rightIcon={ArrowRight}>
            Go to cart
          </Button>
        ) : (
          <>
            <Button size="xl" className="w-full rounded-lg font-semibold" onClick={addToCart} loading={add.isPending} disabled={!selectedOk}>
              Change batch
            </Button>
            <Button size="lg" variant="brandOutline" className="w-full rounded-lg" to="/app/cart" rightIcon={ArrowRight}>
              Go to cart
            </Button>
          </>
        )}
        {!pendingOrder && !batches.some(batchAvailable) && <p className="text-center text-xs text-muted">Every batch is full or closed right now. New batches open regularly.</p>}
      </div>
    </div>
  );
}

export default CourseCartPanel;
