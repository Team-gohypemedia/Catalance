/**
 * Cart icon with a count badge for the app top bar and the public navbar. Renders nothing for guests.
 * Also finishes an "Add to cart" a guest started before signing in (useResumePendingCart).
 */
import { NavLink } from "react-router-dom";
import { ShoppingBag } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { useCart, useResumePendingCart } from "./useCart";

export function CartButton({ className }) {
  const { isAuthed } = useAuth();
  useResumePendingCart();
  const { data } = useCart();
  if (!isAuthed) return null;
  const count = data?.count ?? data?.items?.length ?? 0;
  return (
    <NavLink
      to="/app/cart"
      aria-label={count ? `Cart, ${count} ${count === 1 ? "course" : "courses"}` : "Cart"}
      title="Cart"
      className={({ isActive }) =>
        cn(
          "relative flex size-9 items-center justify-center rounded-full transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none",
          isActive ? "text-primary" : "text-muted",
          className,
        )
      }
    >
      <ShoppingBag className="size-[18px]" strokeWidth={1.75} />
      {count > 0 && (
        <span className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-fg tabular-nums ring-2 ring-bg" aria-hidden="true">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </NavLink>
  );
}

export default CartButton;
