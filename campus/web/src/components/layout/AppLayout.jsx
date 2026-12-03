import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BadgeCheck, Bell, ChevronDown, ChevronRight, Coins, ExternalLink, Flame, LogOut, Menu, Moon, Search, Settings, Shield, Sun, User, X, Zap,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { api, IS_DEMO } from "@/lib/api/client";
import { CATALANCE_URL, DIVISIONS, cn, formatCompact } from "@/lib/utils";
import { Logo } from "@/components/brand/Logo";
import { Avatar, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/overlays";
import { DivisionBadge } from "@/components/ui/campus";
import { APP_NAV, MENTOR_NAV_ITEM, MOBILE_NAV } from "./nav-config";
import { CartButton } from "@/components/cart/CartButton";
import { isStaff, navItemVisible, staffHome, usePlatformConfig } from "@/lib/platform";

function SidebarNav({ onNavigate }) {
  const { user } = useAuth();
  const { flags } = usePlatformConfig();
  const allGroups = user?.role === "MENTOR" || user?.role === "ADMIN" ? [...APP_NAV, { label: "Mentor", items: [MENTOR_NAV_ITEM] }] : APP_NAV;
  const groups = allGroups
    .map((g) => ({ ...g, items: g.items.filter((item) => navItemVisible(item, user, flags)) }))
    .filter((g) => g.items.length);
  return (
    <nav className="flex flex-col gap-4" aria-label="Main">
      {groups.map((group, gi) => (
        <div key={gi}>
          {group.label && <p className="mb-1 px-3 text-xs font-medium text-subtle">{group.label}</p>}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      "group relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      isActive ? "bg-primary-soft font-semibold text-primary" : "font-medium text-fg/75 hover:bg-surface-2 hover:text-fg",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={cn("size-[18px] shrink-0", isActive ? "text-primary" : "text-subtle group-hover:text-fg")} strokeWidth={isActive ? 2.1 : 1.8} aria-hidden="true" />
                      <span className="flex-1">{item.label}</span>
                      {item.badge && (
                        <span className={cn("rounded-full px-1.5 py-px text-[10px] font-bold", isActive ? "bg-surface text-primary" : "bg-surface-2 text-muted")}>{item.badge}</span>
                      )}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SeasonCard({ onNavigate }) {
  const { user } = useAuth();
  if (!user) return null;
  const order = Object.keys(DIVISIONS);
  const cur = DIVISIONS[user.division] || DIVISIONS.BRONZE;
  const nextKey = order[order.indexOf(user.division) + 1];
  const next = nextKey ? DIVISIONS[nextKey] : null;
  const pct = next ? Math.min(100, Math.max(4, Math.round((((user.seasonPoints || 0) - cur.min) / (next.min - cur.min)) * 100))) : 100;
  return (
    <NavLink to="/app/leaderboard" onClick={onNavigate} className="group block rounded-2xl border border-line bg-bg p-3.5 transition-colors hover:border-line-strong">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted">Season rank</span>
        <DivisionBadge division={user.division} size="sm" />
      </div>
      <p className="mt-1.5 text-lg font-semibold">
        {formatCompact(user.seasonPoints || 0)} <span className="text-sm font-medium text-muted">pts</span>
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 flex items-center justify-between text-[11px] text-subtle">
        {next ? `${formatCompact(next.min - (user.seasonPoints || 0))} pts to ${next.label}` : "Top division"}
        <ChevronRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </p>
    </NavLink>
  );
}

/** Sidebar footer: a quiet reminder of the Learn & Earn path (no numbers, no promises). */
function PathCard({ onNavigate }) {
  return (
    <Link
      to="/app/skills"
      onClick={onNavigate}
      className="group block rounded-xl border border-line bg-surface-2 p-3.5 transition-colors hover:border-line-strong"
    >
      <p className="flex items-center gap-2 text-sm font-semibold text-fg">
        <BadgeCheck className="size-4 text-primary" aria-hidden="true" />
        Get verified
      </p>
      <p className="mt-1 text-xs leading-relaxed text-muted">Pass a course assessment to become eligible for real Catalance projects.</p>
      <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary">
        My skills <ChevronRight className="size-3.5" aria-hidden="true" />
      </span>
    </Link>
  );
}

function NotificationBell() {
  const { data = [] } = useQuery({ queryKey: ["notifications"], queryFn: () => api.get("/api/notifications"), staleTime: 30_000, retry: false });
  const unread = Array.isArray(data) ? data.filter((n) => !n.read).length : 0;
  return (
    <Tooltip content="Notifications">
      <NavLink
        to="/app/notifications"
        className="relative flex size-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none aria-[current=page]:text-primary"
        aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}
      >
        <Bell className="size-[19px]" strokeWidth={1.9} />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-none font-bold text-white tabular-nums ring-2 ring-bg" aria-hidden="true">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </NavLink>
    </Tooltip>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const firstName = user?.name?.split(" ")[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="ml-0.5 flex cursor-pointer items-center gap-2 rounded-full p-0.5 outline-none hover:bg-surface-2 focus-visible:ring-4 focus-visible:ring-[var(--ring)] sm:pr-2.5"
        aria-label="Account menu"
      >
        <Avatar name={user?.name} src={user?.avatarUrl} size="sm" className="size-9" />
        <span className="hidden max-w-28 truncate text-sm font-semibold text-fg xl:block">{firstName}</span>
        <ChevronDown className="hidden size-4 text-subtle sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel>
          <span className="flex items-center gap-3">
            <Avatar name={user?.name} src={user?.avatarUrl} size="md" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-fg">{user?.name}</span>
              <span className="block truncate">{user?.email}</span>
            </span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/app/profile")}><User className="size-4" /> Profile</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate(`/u/${user?.username}`)}><Zap className="size-4" /> Public passport</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/app/settings")}><Settings className="size-4" /> Settings</DropdownMenuItem>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); toggleTheme(); }}>
          {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />} {theme === "dark" ? "Light mode" : "Dark mode"}
        </DropdownMenuItem>
        {isStaff(user) && <DropdownMenuItem onSelect={() => navigate(staffHome(user))}><Shield className="size-4" /> {user.role === "ADMIN" ? "Admin panel" : "Staff console"}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => { window.location.href = CATALANCE_URL; }}><ExternalLink className="size-4" /> Go to Catalance</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => { logout(); navigate("/"); }} className="text-danger [&_svg]:text-danger"><LogOut className="size-4" /> Log out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DemoBanner() {
  if (!IS_DEMO) return null;
  return (
    <div className="flex items-center justify-center gap-2 border-b border-line bg-surface-2 px-4 py-1 text-center text-[11px] text-muted">
      <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
      Demo mode. Data is saved in this browser only.
    </div>
  );
}

function Chip({ icon: Icon, children, label }) {
  return (
    <Tooltip content={label}>
      <span className="hidden h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold text-fg tabular-nums sm:inline-flex">
        <Icon className="size-3.5 text-primary" strokeWidth={2} aria-hidden="true" />
        {children}
      </span>
    </Tooltip>
  );
}

/** Big top-bar search. Submits to the catalogue (same behaviour as before). */
function SearchBox({ className, autoFocus = false, onDone }) {
  const navigate = useNavigate();
  return (
    <form
      className={className}
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = new FormData(e.currentTarget).get("q");
        navigate(`/app/catalog${q ? `?q=${encodeURIComponent(q)}` : ""}`);
        onDone?.();
      }}
    >
      <label className="relative block">
        <span className="sr-only">Search courses</span>
        <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-subtle" strokeWidth={2} aria-hidden="true" />
        <input
          name="q"
          type="search"
          autoFocus={autoFocus}
          placeholder="Search courses: SEO, video editing, web development"
          className="h-10 w-full rounded-lg border border-line bg-surface-2 pr-4 pl-11 text-sm font-medium text-fg transition-colors placeholder:font-normal placeholder:text-subtle hover:border-line-strong focus:border-primary focus:bg-surface focus:ring-4 focus:ring-[var(--ring)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
    </form>
  );
}

export default function AppLayout() {
  const { user } = useAuth();
  // spec §2: XP, coins, streaks and divisions are part of gamification, hidden unless the flag is on
  const { flags } = usePlatformConfig();
  const gamified = flags.gamification;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  // lesson player & tutor use the full height without the page padding
  const immersive = /\/app\/courses\/[^/]+\/learn\//.test(location.pathname);

  // close the mobile search when the route changes
  useEffect(() => setSearchOpen(false), [location.pathname]);

  return (
    <div className="min-h-dvh bg-bg">
      <DemoBanner />
      <div className="flex">
        {/* Desktop sidebar */}
        <aside className={cn("sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line bg-surface", !immersive && "lg:flex")}>
          <div className="flex h-16 items-center px-5">
            <Logo to="/app" />
          </div>
          <div className="scrollbar-none flex-1 overflow-y-auto px-3 pt-2 pb-4">
            <SidebarNav />
          </div>
          <div className="space-y-3 p-3 [@media(max-height:820px)]:hidden">
            {gamified ? <SeasonCard /> : <PathCard />}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top bar */}
          <header className="sticky top-0 z-30 border-b border-line bg-surface">
            <div className="flex h-16 items-center gap-2 px-4 sm:px-6 lg:px-8">
              <button
                className={cn("-ml-1.5 flex size-10 items-center justify-center rounded-full text-fg hover:bg-surface-2", !immersive && "lg:hidden")}
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
              >
                <Menu className="size-[22px]" strokeWidth={1.9} />
              </button>
              <div className={cn(!immersive && "lg:hidden")}>
                <Logo to="/app" compact className="sm:hidden" />
                <Logo to="/app" className="hidden sm:inline-flex" />
              </div>
              <SearchBox className={cn("ml-6 hidden max-w-xl flex-1 md:block", !immersive && "lg:ml-0")} />
              <div className="ml-auto flex items-center gap-0.5 sm:gap-1.5">
                <button
                  type="button"
                  onClick={() => setSearchOpen((v) => !v)}
                  className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg md:hidden"
                  aria-label={searchOpen ? "Close search" : "Search courses"}
                  aria-expanded={searchOpen}
                >
                  {searchOpen ? <X className="size-[19px]" strokeWidth={1.9} /> : <Search className="size-[19px]" strokeWidth={1.9} />}
                </button>
                {gamified && <Chip icon={Flame} label={`${user?.streak ?? 0}-day streak`}>{user?.streak ?? 0}</Chip>}
                {gamified && <Chip icon={Coins} label="Campus coins">{formatCompact(user?.coins ?? 0)}</Chip>}
                <CartButton className="size-10" />
                <NotificationBell />
                <UserMenu />
              </div>
            </div>
            <AnimatePresence initial={false}>
              {searchOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden md:hidden"
                >
                  <SearchBox className="px-4 pb-3" autoFocus onDone={() => setSearchOpen(false)} />
                </motion.div>
              )}
            </AnimatePresence>
          </header>

          <main className={cn("flex-1 pb-28 lg:pb-14", immersive ? "" : "px-4 pt-5 sm:px-6 sm:pt-8 lg:px-8")}>
            <div className={cn(!immersive && "mx-auto w-full max-w-[2200px]")}>
              <Outlet />
            </div>
          </main>
        </div>
      </div>

      {/* Mobile bottom tab bar */}
      {!immersive && (
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Quick">
          <ul className="grid grid-cols-5">
            {MOBILE_NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn("flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold transition-colors", isActive ? "text-primary" : "text-subtle hover:text-fg")
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className="flex h-7 w-12 items-center justify-center">
                        <item.icon className="size-5" strokeWidth={isActive ? 2.3 : 1.9} aria-hidden="true" />
                      </span>
                      <span className="max-w-full truncate">{item.label}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div className={cn("fixed inset-0 z-40 bg-black/45", !immersive && "lg:hidden")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileOpen(false)} />
            <motion.aside
              className={cn("fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-xs flex-col border-r border-line bg-surface", !immersive && "lg:hidden")}
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "tween", ease: [0.22, 1, 0.36, 1], duration: 0.3 }}
              role="dialog"
              aria-label="Menu"
            >
              <div className="flex h-16 items-center justify-between px-5">
                <Logo to="/app" />
                <button onClick={() => setMobileOpen(false)} className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-surface-2" aria-label="Close menu">
                  <X className="size-5" strokeWidth={1.9} />
                </button>
              </div>
              <Link
                to="/app/profile"
                onClick={() => setMobileOpen(false)}
                className="mx-4 mb-4 flex items-center gap-3 rounded-xl border border-line p-3"
              >
                <Avatar name={user?.name} src={user?.avatarUrl} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-fg">{user?.name}</span>
                  <span className="block truncate text-xs text-muted">View profile</span>
                </span>
                <ChevronRight className="size-4 text-subtle" aria-hidden="true" />
              </Link>
              {gamified && (
                <div className="flex gap-2 px-5 pb-4">
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium"><Flame className="size-3.5 text-primary" /> {user?.streak ?? 0} days</span>
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium"><Coins className="size-3.5 text-primary" /> {formatCompact(user?.coins ?? 0)}</span>
                </div>
              )}
              <div className="flex-1 overflow-y-auto px-3 pb-4">
                <SidebarNav onNavigate={() => setMobileOpen(false)} />
              </div>
              {gamified && (
                <div className="border-t border-line p-3">
                  <SeasonCard onNavigate={() => setMobileOpen(false)} />
                </div>
              )}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
