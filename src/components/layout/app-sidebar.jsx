"use client";

import * as React from "react";
import { useLocation } from "react-router-dom";
import BarChart from "lucide-react/dist/esm/icons/bar-chart";
import Briefcase from "lucide-react/dist/esm/icons/briefcase";
import ClipboardList from "lucide-react/dist/esm/icons/clipboard-list";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";
import FileText from "lucide-react/dist/esm/icons/file-text";
import LayoutDashboard from "lucide-react/dist/esm/icons/layout-dashboard";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import User from "lucide-react/dist/esm/icons/user";
import Users from "lucide-react/dist/esm/icons/users";
import History from "lucide-react/dist/esm/icons/history";
import CheckCircle from "lucide-react/dist/esm/icons/check-circle";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import UserCheck from "lucide-react/dist/esm/icons/user-check";
import MessageSquareCode from "lucide-react/dist/esm/icons/message-square-code";
import Mail from "lucide-react/dist/esm/icons/mail";
import Layers from "lucide-react/dist/esm/icons/layers";
import Bot from "lucide-react/dist/esm/icons/bot";
import BrainCircuit from "lucide-react/dist/esm/icons/brain-circuit";
import SlidersHorizontal from "lucide-react/dist/esm/icons/sliders-horizontal";
import Newspaper from "lucide-react/dist/esm/icons/newspaper";

import BookOpen from "lucide-react/dist/esm/icons/book-open";
import Globe from "lucide-react/dist/esm/icons/globe";
import PenSquare from "lucide-react/dist/esm/icons/pen-square";
import Activity from "lucide-react/dist/esm/icons/activity";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";

import { NavMain } from "@/components/layout/nav-main";
import { NavUser } from "@/components/layout/nav-user";
import { TeamSwitcher } from "@/components/layout/team-switcher";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from "@/components/ui/sidebar";
import { getSession } from "@/shared/lib/auth-storage";

// This is sample data.
const fallbackUser = {
  name: "shadcn",
  email: "m@example.com",
  avatar: "/avatars/shadcn.jpg",
};

const brandPresets = {
  FREELANCER: {
    name: "Freelancer Dashboard",
    plan: "Creator workspace",
    logoText: "FR",
  },
  CLIENT: {
    name: "Client Portal",
    plan: "Client workspace",
    logoText: "CL",
  },
  PROJECT_MANAGER: {
    name: "Project Manager",
    plan: "Management Portal",
    logoText: "PM",
  },
  ADMIN: {
    name: "Admin Portal",
    plan: "System Administration",
    logoText: "AD",
  },
  SEO_TEAM: {
    name: "SEO & Content Studio",
    plan: "Blog & Content Portal",
    logoText: "SEO",
  },
};

const navConfigs = {
  FREELANCER: [
    {
      title: "Dashboard",
      url: "/freelancer",
      icon: LayoutDashboard,
      isActive: true,
    },
    {
      title: "Proposals",
      url: "/freelancer/proposals",
      icon: FileText,
      isActive: true,
    },
    {
      title: "Project",
      url: "/freelancer/project",
      icon: BarChart,
      isActive: true,
    },
    {
      title: "Chat",
      url: "/freelancer/messages",
      icon: MessageSquare,
      isActive: true,
    },
    {
      title: "Payments",
      url: "/freelancer/payments",
      icon: CreditCard,
      isActive: true,
    },
    {
      title: "Profile",
      url: "/freelancer/profile",
      icon: User,
      isActive: true,
    },
  ],
  CLIENT: [
    {
      title: "Dashboard",
      url: "/client",
      icon: LayoutDashboard,
      isActive: true,
    },
    {
      title: "Proposal",
      url: "/client/proposal",
      icon: FileText,
      isActive: true,
    },
    {
      title: "Project",
      url: "/client/project",
      icon: BarChart,
      isActive: true,
    },
    {
      title: "Chat",
      url: "/client/messages",
      icon: MessageSquare,
      isActive: true,
    },
    {
      title: "Profile",
      url: "/client/profile",
      icon: User,
      isActive: true,
    },
  ],
  PROJECT_MANAGER: [
    {
      title: "Overview",
      url: "/project-manager",
      icon: LayoutDashboard,
    },
    {
      title: "Active Projects",
      url: "/project-manager/projects?preset=active",
      icon: Briefcase,
    },
    {
      title: "Appointments",
      url: "/project-manager/appointments",
      icon: ClipboardList,
      items: [
        {
          title: "Pending Requests",
          url: "/project-manager/appointments?status=pending",
        },
        { title: "My Availability", url: "/project-manager/availability" },
      ],
    },

    {
      title: "Resolved History",
      url: "/project-manager/projects?status=Completed",
      icon: History,
    },
    {
      title: "AI Project Manager",
      url: "/project-manager/ai-pm",
      icon: Bot,
    },
    {
      title: "Profile",
      url: "/project-manager/profile",
      icon: User,
    },
  ],
  ADMIN: [
    {
      title: "Dashboard",
      url: "/admin",
      icon: LayoutDashboard,
      isActive: true,
    },
    {
      title: "Payout Requests",
      url: "/admin/payout-requests",
      icon: CreditCard,
      isActive: true,
    },
    {
      title: "WhatsApp Inbox",
      url: "/admin/whatsapp-inbox",
      icon: MessageSquare,
      isActive: true,
    },
    {
      title: "WhatsApp Analytics",
      url: "/admin/whatsapp-analytics",
      icon: BarChart,
      isActive: true,
    },
    {
      title: "WhatsApp Sales Bot",
      url: "/admin/whatsapp-bot",
      icon: Bot,
      isActive: true,
    },
    {
      title: "WhatsApp Bot Control",
      url: "/admin/whatsapp-bot/training",
      icon: SlidersHorizontal,
      isActive: true,
    },

    {
      title: "Services",
      url: "/admin/services",
      icon: Briefcase,
      isActive: true,
    },
    {
      title: "Categories & Skills",
      url: "/admin/categories-skills",
      icon: Layers,
      isActive: true,
    },
    {
      title: "Service Questions",
      url: "/admin/service-questions",
      icon: MessageSquare,
      isActive: true,
    },
    {
      title: "Blogs & SEO",
      url: "/admin/blogs",
      icon: Newspaper,
      isActive: true,
    },
    // round 4 (E1): homepage texts, testimonials, website chat style
    {
      title: "Website content",
      url: "/admin/website-content",
      icon: Globe,
      isActive: true,
    },
    {
      title: "Engagement",
      url: "/admin/engagement",
      icon: Sparkles,
      isActive: true,
    },
    {
      title: "AI Usage",
      url: "/admin/ai-usage",
      icon: Bot,
      isActive: true,
    },
    {
      title: "AI PM SOPs",
      url: "/admin/ai-pm-sops",
      icon: ClipboardList,
      isActive: true,
    },
    {
      title: "AI PM Control",
      url: "/admin/ai-pm/control",
      icon: BrainCircuit,
      isActive: true,
    },
    {
      title: "All Users & Roles",
      url: "/admin/users",
      icon: Users,
      isActive: true,
    },
    {
      title: "Clients",
      url: "/admin/clients",
      icon: Users,
      isActive: true,
    },
    {
      title: "Freelancers",
      url: "/admin/freelancers",
      icon: User,
      isActive: true,
    },
    {
      title: "Freelancer Limits",
      url: "/admin/freelancer-limits",
      icon: UserCheck,
      isActive: true,
    },
    {
      title: "Onboarding",
      url: "/admin/freelancer-onboarding",
      icon: UserCheck,
      isActive: true,
    },
    {
      title: "Client Activity",
      url: "/admin/services-activity",
      icon: Activity,
      isActive: true,
    },
    {
      title: "Onboarding Content",
      url: "/admin/onboarding-content",
      icon: MessageSquareCode,
      isActive: true,
    },
    {
      title: "Contact Inquiries",
      url: "/admin/contact-inquiries",
      icon: Mail,
      isActive: true,
    },
    // round 4 (E2)
    { title: "Emails", url: "/admin/emails", icon: Mail, isActive: true },
    { title: "Problems", url: "/admin/problems", icon: AlertTriangle, isActive: true },
    {
      title: "Project Managers",
      url: "/admin/project-managers",
      icon: ClipboardList,
      isActive: true,
    },
    {
      title: "Projects",
      url: "/admin/projects",
      icon: Briefcase,
      isActive: true,
    },
    {
      title: "Disputes",
      url: "/admin/disputes",
      icon: AlertTriangle,
      isActive: true,
    },
    {
      title: "Approvals",
      url: "/admin/approvals",
      icon: CheckCircle,
      isActive: true,
    },
    // round 4 (C1): profile before approval, expert matching rules, internal team
    {
      title: "Expert rules",
      url: "/admin/expert-rules",
      icon: UserCheck,
      isActive: true,
    },
    {
      title: "User Requests",
      url: "/admin/user-requests",
      icon: MessageSquare,
      isActive: true,
    },
  ],
  SEO_TEAM: [
    {
      title: "Blogs & SEO",
      url: "/admin/blogs",
      icon: Newspaper,
      isActive: true,
    },
    {
      title: "Write New Blog",
      url: "/blog/write",
      icon: PenSquare,
      isActive: true,
    },
    {
      title: "Article Cards Hub",
      url: "/blog/manage",
      icon: BookOpen,
      isActive: true,
    },
    {
      title: "Public Blog Page",
      url: "/blog",
      icon: Globe,
      isActive: true,
    },
  ],
};

export function AppSidebar({ ...props }) {
  const [sessionUser, setSessionUser] = React.useState(null);
  const location = useLocation();

  React.useEffect(() => {
    const session = getSession();
    setSessionUser(session?.user ?? null);

    // Listen for storage changes (when user logs in/out in another component)
    const handleStorageChange = () => {
      const updatedSession = getSession();
      setSessionUser(updatedSession?.user ?? null);
    };

    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, []);

  const userRole = sessionUser?.role ?? "FREELANCER";

  const isSeoUser = (user) => {
    if (!user) return false;
    const roles = Array.isArray(user.roles) ? user.roles.map((r) => String(r).toUpperCase()) : [];
    return roles.includes("SEO_TEAM") || roles.includes("BLOG_AUTHOR");
  };

  // Determine which dashboard we're viewing based on URL path
  // This allows the switcher to work correctly
  const getActiveRole = () => {
    if (isSeoUser(sessionUser)) return "SEO_TEAM";
    if (location.pathname.startsWith("/freelancer")) return "FREELANCER";
    if (location.pathname.startsWith("/client")) return "CLIENT";
    if (location.pathname.startsWith("/project-manager")) return "PROJECT_MANAGER";
    if (location.pathname.startsWith("/admin")) return "ADMIN";
    return userRole; // fallback to user's actual role
  };

  const activeRole = getActiveRole();
  const brand = brandPresets[activeRole] ?? brandPresets.FREELANCER;
  const navItems = navConfigs[activeRole] ?? navConfigs.FREELANCER;

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <TeamSwitcher brand={brand} />
      </SidebarHeader>
      <SidebarContent className="overflow-y-auto overflow-x-hidden">
        <NavMain items={navItems} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={sessionUser ?? fallbackUser} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

