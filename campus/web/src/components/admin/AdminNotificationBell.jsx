/**
 * Notification bell for the staff console top bar. Shares the ["notifications"] query with the student app bell and the
 * Notifications page, polls every 30 s, and pops a toast when a new "Payment received" (or other payment) alert arrives
 * so admins and finance see every payment while they work in the console.
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellOff, CheckCheck, IndianRupee } from "lucide-react";
import { api } from "@/lib/api/client";
import { cn, timeAgo } from "@/lib/utils";
import { Skeleton } from "@/components/ui/primitives";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { NOTIF_META } from "@/components/community/constants";

const POLL_MS = 30_000;
/** UI copy stays emoji-free even if a notification body contains one. */
const clean = (s) => String(s || "").replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s{2,}/g, " ").trim();
const isPayment = (n) => String(n?.link || "").startsWith("/admin/payments") || /payment/i.test(n?.title || "");

export function AdminNotificationBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => api.get("/api/notifications"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 15_000,
    retry: false,
  });
  const list = Array.isArray(data) ? data : [];
  const unread = list.filter((n) => !n.read).length;

  // toast payment alerts that arrive after the console was opened (first load only records what's there)
  const seen = useRef(null);
  useEffect(() => {
    if (!Array.isArray(data)) return;
    if (seen.current === null) {
      seen.current = new Set(data.map((n) => n.id));
      return;
    }
    const fresh = data.filter((n) => !seen.current.has(n.id));
    fresh.forEach((n) => seen.current.add(n.id));
    const payments = fresh.filter((n) => !n.read && isPayment(n));
    if (!payments.length) return;
    qc.invalidateQueries({ queryKey: ["admin", "orders"] });
    qc.invalidateQueries({ queryKey: ["admin", "payments"] });
    qc.invalidateQueries({ queryKey: ["admin", "batches"] });
    payments.slice(0, 3).forEach((n) =>
      toast.success(clean(n.title) || "Payment received", {
        id: `notif-${n.id}`,
        description: clean(n.body),
        duration: 10_000,
        action: n.link ? { label: "View", onClick: () => openNotification(n) } : undefined,
      }),
    );
    if (payments.length > 3) toast(`${payments.length - 3} more payment alerts`, { description: "Open the bell to see them all." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const markLocal = (fn) => qc.setQueryData(["notifications"], (prev) => (Array.isArray(prev) ? prev.map(fn) : prev));
  const readAll = useMutation({
    mutationFn: () => api.post("/api/notifications/read-all"),
    onMutate: () => markLocal((n) => ({ ...n, read: true })),
    onError: (e) => toast.error(e.message),
    onSettled: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  function openNotification(n) {
    if (!n.read) {
      markLocal((x) => (x.id === n.id ? { ...x, read: true } : x));
      api
        .post(`/api/notifications/${n.id}/read`)
        .catch(() => {})
        .finally(() => qc.invalidateQueries({ queryKey: ["notifications"] }));
    }
    setOpen(false);
    if (n.link) navigate(n.link);
  }

  const items = list.slice(0, 8);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="relative flex size-9 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
      >
        <Bell className="size-[18px]" strokeWidth={1.75} />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-4 font-medium text-primary-fg ring-2 ring-bg tabular-nums">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[min(92vw,380px)] p-0">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <p className="text-sm font-medium">Notifications</p>
          <button
            type="button"
            disabled={!unread || readAll.isPending}
            onClick={() => readAll.mutate()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
          >
            <CheckCheck className="size-3.5" /> Mark all read
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          ) : error ? (
            <div className="p-3">
              <ErrorState error={error} onRetry={refetch} />
            </div>
          ) : !items.length ? (
            <EmptyState icon={BellOff} title="All quiet" description="Payment alerts and other updates show up here." className="border-0 py-8" />
          ) : (
            <ul className="divide-y divide-line">
              {items.map((n) => {
                const Icon = isPayment(n) ? IndianRupee : (NOTIF_META[n.type] || NOTIF_META.SYSTEM).icon;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openNotification(n)}
                      className={cn("flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2/60", !n.read && "bg-primary-soft/30")}
                    >
                      <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2", n.read ? "text-muted" : "text-primary")}>
                        <Icon className="size-3.5" strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn("text-sm", n.read ? "text-fg/80" : "font-medium")}>{clean(n.title)}</span>
                          <span className="shrink-0 text-[11px] text-subtle">{timeAgo(n.createdAt)}</span>
                        </span>
                        {n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{clean(n.body)}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="border-t border-line px-4 py-2.5">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate("/admin/notifications");
            }}
            className="cursor-pointer text-xs text-muted transition-colors hover:text-fg"
          >
            View all notifications
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
