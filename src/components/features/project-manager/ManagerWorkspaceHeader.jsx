"use client";

import React, { memo, useMemo } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import Bell from "lucide-react/dist/esm/icons/bell";
import Plus from "lucide-react/dist/esm/icons/plus";
import Check from "lucide-react/dist/esm/icons/check";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import House from "lucide-react/dist/esm/icons/house";
import BriefcaseBusiness from "lucide-react/dist/esm/icons/briefcase-business";
import CalendarDays from "lucide-react/dist/esm/icons/calendar-days";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Bot from "lucide-react/dist/esm/icons/bot";
import ShieldAlert from "lucide-react/dist/esm/icons/shield-alert";
import UserSearch from "lucide-react/dist/esm/icons/user-search";
import GraduationCap from "lucide-react/dist/esm/icons/graduation-cap";
import FileSpreadsheet from "lucide-react/dist/esm/icons/file-spreadsheet";
import CalendarClock from "lucide-react/dist/esm/icons/calendar-clock";
import UserRound from "lucide-react/dist/esm/icons/user-round";
import History from "lucide-react/dist/esm/icons/history";
import Globe from "lucide-react/dist/esm/icons/globe";
import Store from "lucide-react/dist/esm/icons/store";
import Layers from "lucide-react/dist/esm/icons/layers";
import PhoneCall from "lucide-react/dist/esm/icons/phone-call";
import Menu from "lucide-react/dist/esm/icons/menu";
import X from "lucide-react/dist/esm/icons/x";
import LogOut from "lucide-react/dist/esm/icons/log-out";
import Repeat2 from "lucide-react/dist/esm/icons/repeat-2";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import ThemeToggle from "@/components/common/ThemeToggle";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import WorkspaceProfileDropdown from "@/components/layout/WorkspaceProfileDropdown";
import logo from "@/assets/logos/logo.svg";
import { useNotifications } from "@/shared/context/NotificationContext";
import { useAuth } from "@/shared/context/AuthContext";
import { useDashboardSwitcher } from "@/shared/hooks/use-dashboard-switcher";
import { cn } from "@/shared/lib/utils";
// round 8 (W1): the website links follow the page switches in Admin → Website content.
import { useSiteInfo } from "@/shared/hooks/use-site-info";
import { filterSiteNavItems } from "@/shared/lib/site-info";

// The Catalance website, kept small so the PM menu below is the main one.
const marketingNavItems = [
  { label: "Home", key: "home", to: "/", icon: House },
  { label: "Marketplace", key: "marketplace", to: "/marketplace", icon: Store },
  { label: "Services", key: "service", to: "/service", icon: Layers },
  { label: "Contact", key: "contact", to: "/contact", icon: PhoneCall },
];

// The PM menu. "Work" is the daily loop; "Tools" sit in More on desktop.
// desktopFrom: the smallest desktop width that shows a Work item in the bar ("lg" = always);
// narrower desktops put it at the top of More.
const workNavItems = [
  { label: "Home", key: "overview", to: "/project-manager", icon: House },
  { label: "Projects", key: "projects", to: "/project-manager/projects?preset=active", icon: BriefcaseBusiness },
  { label: "Meetings", key: "appointments", to: "/project-manager/appointments", icon: CalendarDays },
  { label: "Messages", key: "messages", to: "/project-manager/messages", icon: MessageSquare },
  { label: "AI Project Manager", key: "ai-pm", to: "/project-manager/ai-pm", icon: Bot, desktopFrom: "xl" },
  { label: "Disputes", key: "disputes", to: "/project-manager/disputes", icon: ShieldAlert },
];

const toolNavItems = [
  { label: "Find experts", key: "find-experts", to: "/project-manager/marketplace", icon: UserSearch },
  { label: "Campus talent", key: "campus-talent", to: "/project-manager/campus-talent", icon: GraduationCap },
  { label: "Reports", key: "reports", to: "/project-manager/reports", icon: FileSpreadsheet },
  { label: "My availability", key: "availability", to: "/project-manager/availability", icon: CalendarClock },
  { label: "My profile", key: "profile", to: "/project-manager/profile", icon: UserRound },
  { label: "Past projects", key: "history", to: "/project-manager/projects?status=Completed", icon: History },
];

const DESKTOP_TIER_RANK = { lg: 0, xl: 1, "2xl": 2 };

// Tailwind v4 breakpoints: xl = 80rem, 2xl = 96rem.
const readDesktopTier = () => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "2xl";
  if (window.matchMedia("(min-width: 96rem)").matches) return "2xl";
  if (window.matchMedia("(min-width: 80rem)").matches) return "xl";
  return "lg";
};

const useDesktopNavTier = () => {
  const [tier, setTier] = React.useState(readDesktopTier);

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const queries = [window.matchMedia("(min-width: 96rem)"), window.matchMedia("(min-width: 80rem)")];
    const update = () => setTier(readDesktopTier());
    queries.forEach((query) => query.addEventListener?.("change", update));
    update();
    return () => queries.forEach((query) => query.removeEventListener?.("change", update));
  }, []);

  return tier;
};

// Which PM menu item the current page belongs to.
const getActiveWorkspaceKey = ({ pathname: path, search }) => {
  if (path === "/project-manager" || path === "/project-manager/") return "overview";
  if (path.startsWith("/project-manager/projects")) {
    if (search.includes("preset=active")) return "projects";
    if (search.includes("status=Completed")) return "history";
    return "projects";
  }
  if (path.startsWith("/project-manager/create-project")) return "projects";
  if (path.startsWith("/project-manager/clients/")) return "projects";
  if (path.startsWith("/project-manager/appointments")) return "appointments";
  if (path.startsWith("/project-manager/availability")) return "availability";
  if (path.startsWith("/project-manager/messages")) return "messages";
  if (path.startsWith("/project-manager/ai-pm")) return "ai-pm";
  if (path.startsWith("/project-manager/disputes")) return "disputes";
  if (path.startsWith("/project-manager/campus-talent")) return "campus-talent";
  if (path.startsWith("/project-manager/marketplace")) return "find-experts";
  // /project-manager/profile/:id is an expert's profile, opened from Find experts.
  if (path.startsWith("/project-manager/profile/")) return "find-experts";
  if (path.startsWith("/project-manager/profile")) return "profile";
  if (path.startsWith("/project-manager/reports")) return "reports";
  return "overview";
};

const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const BrandMark = () => (
  <div className="flex items-center gap-2">
    <div className="flex size-8 items-center justify-center overflow-hidden rounded-full bg-primary">
      <img
        src={logo}
        alt=""
        className="h-7 w-7 object-contain invert dark:invert-0"
      />
    </div>
    <span className="text-base font-bold tracking-[-0.5px] text-foreground">
      Catalance
    </span>
  </div>
);

const NotificationSheetController = () => {
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  const {
    notifications = [],
    unreadCount = 0,
    markAsRead,
    markAllAsRead,
  } = useNotifications();

  React.useEffect(() => {
    if (typeof window === "undefined") return;

    const handleOpenNotifications = () => setOpen(true);
    window.addEventListener("pm-notifications:open", handleOpenNotifications);
    return () => window.removeEventListener("pm-notifications:open", handleOpenNotifications);
  }, []);

  const handleNotificationClick = (notification) => {
    if (!notification?.id) return;
    markAsRead(notification.id);
    setOpen(false);

    const type = String(notification?.type || "").toLowerCase();
    const projectId = notification?.data?.projectId;
    const disputeId = notification?.data?.disputeId;

    if (type === "chat") {
      navigate(projectId ? `/project-manager/messages?projectId=${projectId}` : "/project-manager/messages");
      return;
    }

    if (disputeId) {
      navigate(`/project-manager/disputes?id=${encodeURIComponent(disputeId)}`);
      return;
    }

    navigate(projectId ? `/project-manager/projects/${projectId}` : "/project-manager");
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side="right"
        className="w-[min(92vw,23rem)] border-l border-border bg-background p-0 text-foreground shadow-[0_36px_120px_-48px_rgba(0,0,0,1)] sm:max-w-[23rem]"
      >
        <div className="flex flex-1 flex-col overflow-hidden min-h-0">
          <SheetHeader className="border-b border-border p-4 pr-12">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <SheetTitle className="text-sm font-semibold text-foreground">Notifications</SheetTitle>
                {unreadCount > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-auto shrink-0 p-0 text-xs font-medium text-primary transition hover:bg-transparent hover:underline whitespace-nowrap"
                    onClick={() => markAllAsRead()}
                  >
                    Mark all as read
                  </Button>
                ) : null}
              </div>
              <SheetDescription className="text-xs text-muted-foreground truncate w-full">
                Updates on your projects, meetings and messages.
              </SheetDescription>
            </div>
          </SheetHeader>
          <ScrollArea className="flex-1 min-h-0 [&_[data-slot=scroll-area-scrollbar]]:hidden">
            {notifications.length === 0 ? (
              <div className="flex h-full min-h-52 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
                <Bell className="h-8 w-8 opacity-40" />
                <p className="text-sm">No notifications yet. New ones show up here.</p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {notifications.slice(0, 20).map((notification) => (
                  <button
                    key={notification.id}
                    type="button"
                    onClick={() => handleNotificationClick(notification)}
                    className={cn(
                      "flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-muted/50",
                      focusRing,
                      !notification.read && "bg-primary/5",
                    )}
                  >
                    <div
                      className={cn(
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        !notification.read ? "bg-primary" : "bg-muted-foreground/30",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground whitespace-normal break-words">
                        {notification.title}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground whitespace-normal break-words">
                        {notification.message}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </ScrollArea>
          <SheetFooter className="border-t border-border p-3">
            <SheetClose asChild>
              <Button type="button" variant="outline" className="w-full">
                Close
              </Button>
            </SheetClose>
          </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  );
};

const NotificationTriggerButton = ({ unreadCount = 0 }) => {
  const handleOpenNotifications = () => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("pm-notifications:open"));
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={handleOpenNotifications}
      className="relative size-9 rounded-full text-foreground transition-colors hover:bg-muted"
      aria-label={unreadCount > 0 ? `Open notifications (${unreadCount} unread)` : "Open notifications"}
    >
      <Bell className="size-4.5" />
      {unreadCount > 0 ? (
        <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary" />
      ) : null}
    </Button>
  );
};

// One item of the desktop PM menu: icon + words, soft orange when it is the current page.
const DesktopNavLink = ({ active, item }) => {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium transition-colors",
        focusRing,
        active
          ? "bg-primary/10 text-primary font-semibold"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span>{item.label}</span>
    </Link>
  );
};

const MoreMenuItem = ({ active, item }) => {
  const Icon = item.icon;
  return (
    <DropdownMenuItem asChild>
      <Link
        to={item.to}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm",
          active && "bg-muted font-semibold text-primary",
        )}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="flex-1 truncate">{item.label}</span>
        {active ? <Check className="ml-2 size-4 shrink-0 opacity-70" aria-hidden="true" /> : null}
      </Link>
    </DropdownMenuItem>
  );
};

// Desktop PM menu: the Work items that fit at this width, then More with the rest and the Tools.
const WorkspaceDesktopNav = ({ activeKey }) => {
  const tier = useDesktopNavTier();
  const tierRank = DESKTOP_TIER_RANK[tier] ?? 0;
  const inlineItems = workNavItems.filter((item) => (DESKTOP_TIER_RANK[item.desktopFrom || "lg"] ?? 0) <= tierRank);
  const hiddenWorkItems = workNavItems.filter((item) => !inlineItems.includes(item));
  const activeMoreItem = [...hiddenWorkItems, ...toolNavItems].find((item) => item.key === activeKey) || null;
  const TriggerIcon = activeMoreItem?.icon || null;

  return (
    <nav className="flex min-w-0 items-center gap-1" aria-label="Project manager">
      {inlineItems.map((item) => (
        <DesktopNavLink key={item.key} active={item.key === activeKey} item={item} />
      ))}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-medium transition-colors",
              focusRing,
              activeMoreItem
                ? "bg-primary/10 text-primary font-semibold"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {TriggerIcon ? <TriggerIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
            <span>{activeMoreItem ? activeMoreItem.label : "More"}</span>
            <ChevronDown className="size-4 opacity-70" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="z-60 w-60 rounded-2xl border border-border bg-card p-1.5 shadow-md">
          {hiddenWorkItems.length > 0 ? (
            <>
              <DropdownMenuLabel className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">Work</DropdownMenuLabel>
              {hiddenWorkItems.map((item) => (
                <MoreMenuItem key={item.key} item={item} active={item.key === activeKey} />
              ))}
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuLabel className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">Tools</DropdownMenuLabel>
          {toolNavItems.map((item) => (
            <MoreMenuItem key={item.key} item={item} active={item.key === activeKey} />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
};

// round 8 (W1): the website links without the pages that are switched off (the Marketplace for launch).
const SiteLinkItems = ({ render }) => {
  const { info } = useSiteInfo();
  const items = useMemo(() => filterSiteNavItems(marketingNavItems, info), [info]);
  return items.map(render);
};

// Small links to the public website, in the slim top row.
const SiteLinks = () => (
  <nav aria-label="Catalance website" className="hidden items-center gap-1 xl:flex">
    <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <Globe className="size-3.5" aria-hidden="true" />
      Website:
    </span>
    <SiteLinkItems render={(item) => (
      <Link
        key={item.key}
        to={item.to}
        className={cn(
          "rounded-full px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
          focusRing,
        )}
      >
        {item.label}
      </Link>
    )} />
  </nav>
);

// Below xl the website links move into a small Website menu, so they stay one click away.
const SiteMenu = () => (
  <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground xl:hidden",
          focusRing,
        )}
      >
        <Globe className="size-3.5" aria-hidden="true" />
        Website
        <ChevronDown className="size-3.5 opacity-70" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="z-60 w-52 rounded-2xl border border-border bg-card p-1.5 shadow-md">
      <SiteLinkItems render={(item) => (
        <DropdownMenuItem key={item.key} asChild>
          <Link to={item.to} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm">
            <item.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {item.label}
          </Link>
        </DropdownMenuItem>
      )} />
    </DropdownMenuContent>
  </DropdownMenu>
);

const MobileSheetLink = ({ active, item, small = false }) => {
  const Icon = item.icon;
  return (
    <SheetClose asChild>
      <Link
        to={item.to}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl px-3 text-left font-medium transition-colors",
          small ? "py-1.5 text-[13px]" : "py-2 text-sm",
          focusRing,
          active
            ? "bg-primary/10 text-primary font-semibold"
            : "text-foreground/80 hover:bg-muted hover:text-foreground",
        )}
      >
        <Icon className={cn("shrink-0", small ? "size-3.5" : "size-4", active ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
        <span className="truncate">{item.label}</span>
      </Link>
    </SheetClose>
  );
};

const MobileSheetGroup = ({ title, children }) => (
  <section aria-label={title}>
    <p className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{title}</p>
    <div className="space-y-0.5">{children}</div>
  </section>
);

const MobileProfileCard = ({ profile, onLogout }) => {
  const { canSwitchDashboard, switchDashboard, switchLabel } = useDashboardSwitcher({
    currentDashboard: "project-manager",
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-3">
        <SheetClose asChild>
          <Link to="/project-manager/profile" className={cn("flex min-w-0 flex-1 items-center gap-3 rounded-xl", focusRing)}>
            <Avatar className="size-10 border border-border">
              <AvatarImage src={profile.avatar} alt="" />
              <AvatarFallback className="bg-primary/15 text-sm font-bold text-primary">{profile.initial}</AvatarFallback>
            </Avatar>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-foreground">{profile.name}</span>
              <span className="block text-xs text-muted-foreground">Project manager</span>
            </span>
          </Link>
        </SheetClose>
        <SheetClose asChild>
          <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={onLogout}>
            <LogOut className="size-3.5" aria-hidden="true" />
            Sign out
          </Button>
        </SheetClose>
      </div>
      {canSwitchDashboard ? (
        <SheetClose asChild>
          <Button type="button" variant="ghost" size="sm" className="mt-2 w-full justify-start rounded-xl" onClick={() => switchDashboard()}>
            <Repeat2 className="size-4" aria-hidden="true" />
            {switchLabel}
          </Button>
        </SheetClose>
      ) : null}
    </div>
  );
};

// Phones and tablets: a top bar (logo, theme, bell, menu), a row of Work shortcuts, and a menu sheet
// with Work, Tools and the website links, every item with an icon.
const MobileHeader = ({ activeKey, profile, onLogout, unreadCount }) => {
  const [open, setOpen] = React.useState(false);

  return (
    <div className="lg:hidden">
      <div className="mx-auto flex w-full items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <Link to="/" className={cn("rounded-full", focusRing)} aria-label="Catalance website home">
          <BrandMark />
        </Link>
        <div className="flex shrink-0 items-center gap-1.5">
          <ThemeToggle />
          <NotificationTriggerButton unreadCount={unreadCount} />
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-10 rounded-full" aria-label="Open menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              showCloseButton={false}
              className="w-[min(92vw,23rem)] gap-0 overflow-hidden border-l border-border bg-background p-0 text-foreground sm:max-w-[23rem]"
            >
              <SheetHeader className="sr-only">
                <SheetTitle>Menu</SheetTitle>
                <SheetDescription>Pages of the project manager workspace and the Catalance website.</SheetDescription>
              </SheetHeader>
              <div className="flex items-center justify-between px-4 py-2.5">
                <SheetClose asChild>
                  <Link to="/" className={cn("rounded-full", focusRing)} aria-label="Catalance website home">
                    <BrandMark />
                  </Link>
                </SheetClose>
                <div className="flex items-center gap-1">
                  <NotificationTriggerButton unreadCount={unreadCount} />
                  <SheetClose asChild>
                    <Button type="button" variant="ghost" size="icon" className="size-9 rounded-full" aria-label="Close menu">
                      <X className="size-4.5" />
                    </Button>
                  </SheetClose>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-3 pb-4">
                <SheetClose asChild>
                  <Button asChild className="mx-1 rounded-full">
                    <Link to="/project-manager/create-project">
                      <Plus className="size-4" aria-hidden="true" />
                      Create project
                    </Link>
                  </Button>
                </SheetClose>
                <MobileSheetGroup title="Work">
                  {workNavItems.map((item) => (
                    <MobileSheetLink key={item.key} item={item} active={item.key === activeKey} />
                  ))}
                </MobileSheetGroup>
                <MobileSheetGroup title="Tools">
                  {toolNavItems.map((item) => (
                    <MobileSheetLink key={item.key} item={item} active={item.key === activeKey} />
                  ))}
                </MobileSheetGroup>
                <MobileSheetGroup title="Catalance website">
                  <SiteLinkItems render={(item) => <MobileSheetLink key={item.key} item={item} active={false} small />} />
                </MobileSheetGroup>
                <div className="mt-auto pt-2">
                  <MobileProfileCard profile={profile} onLogout={onLogout} />
                </div>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Work shortcuts, one swipe away */}
      <nav
        aria-label="Project manager shortcuts"
        className="flex items-center gap-2 overflow-x-auto border-t border-border/50 px-4 py-2.5 sm:px-6 [scrollbar-width:none]"
      >
        {workNavItems.map((item) => {
          const active = item.key === activeKey;
          const Icon = item.icon;
          return (
            <Link
              key={item.key}
              to={item.to}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition-colors",
                focusRing,
                active
                  ? "border-primary/30 bg-primary/10 font-semibold text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
};

export const ManagerWorkspaceHeader = memo(function ManagerWorkspaceHeader() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const { unreadCount } = useNotifications();

  const profile = useMemo(
    () => ({
      name: user?.fullName || user?.name || "Project Manager",
      email: user?.email || "",
      avatar: user?.avatar || "",
      initial: (user?.fullName || user?.name || "P").charAt(0).toUpperCase(),
    }),
    [user?.avatar, user?.email, user?.fullName, user?.name],
  );

  const activeWorkspaceKey = getActiveWorkspaceKey(location);

  const [headerHeight, setHeaderHeight] = React.useState(120);
  const headerRef = React.useRef(null);

  React.useEffect(() => {
    if (!headerRef.current) return;
    const observer = new ResizeObserver(() => {
      if (headerRef.current) setHeaderHeight(headerRef.current.offsetHeight);
    });
    observer.observe(headerRef.current);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div style={{ height: headerHeight }} className="w-full flex-none transition-[height] duration-200" aria-hidden="true" />
      <header
        ref={headerRef}
        className="fixed top-0 left-0 w-full z-50 flex-none bg-background border-b border-border/40"
      >
        <NotificationSheetController />

        <MobileHeader
          activeKey={activeWorkspaceKey}
          profile={profile}
          onLogout={logout}
          unreadCount={unreadCount}
        />

        <div className="hidden lg:block">
          <div className="mx-auto w-full max-w-[1536px] px-8 xl:w-[94%]">
            {/* Slim top row: logo, the website links (small), theme and profile */}
            <div className="flex items-center justify-between gap-4 py-2.5">
              <div className="flex items-center gap-3">
                <Link to="/" className={cn("rounded-full", focusRing)} aria-label="Catalance website home">
                  <BrandMark />
                </Link>
                <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                  Project manager
                </span>
              </div>

              <div className="flex items-center gap-3">
                <SiteLinks />
                <SiteMenu />
                <ThemeToggle />
                <WorkspaceProfileDropdown
                  profile={profile}
                  displayName={profile.name}
                  profileInitial={profile.initial}
                  currentDashboard="project-manager"
                />
              </div>
            </div>

            {/* The PM menu: the main navigation */}
            <div className="mb-3 flex items-center justify-between gap-4 rounded-full border border-border/70 bg-card px-2 py-1.5 shadow-xs dark:border-border">
              <WorkspaceDesktopNav activeKey={activeWorkspaceKey} />

              <div className="flex shrink-0 items-center gap-2 pr-1">
                <Button
                  type="button"
                  onClick={() => navigate("/project-manager/create-project")}
                  className="rounded-full px-4 font-semibold shadow-xs"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Create project</span>
                </Button>

                <NotificationTriggerButton unreadCount={unreadCount} />
              </div>
            </div>
          </div>
        </div>
      </header>
    </>
  );
});

export default ManagerWorkspaceHeader;
