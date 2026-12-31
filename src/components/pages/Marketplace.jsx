import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowRight, BadgeCheck, Bot, Briefcase, BriefcaseBusiness, Banknote, Tag, Check,
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Cloud, Code2,
  Database, Eye, Heart, LayoutGrid, LineChart, MessageSquare,
  Plus, RefreshCcw, Rocket, Search, Send, Settings, SlidersHorizontal,
  Sparkles, Star, Users, Workflow, X, Monitor, UserCheck, Globe, Bookmark, MapPin,
  Video, PenTool, Smartphone, Palette
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import {
  AnimatedCard,
  CardBody,
  CardDescription,
  CardTitle,
  CardVisual,
  Visual3
} from "@/components/ui/animated-card-chart";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Sparkles as SparklesBackground } from "@/components/ui/sparkles";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationEllipsis,
} from "@/components/ui/pagination";
import SubcategorySection from "@/components/pages/marketplace-browse/SubcategorySection";
import ServiceCategoryCarousel from "@/components/ui/service-category-carousel";
import { Input } from "@/components/ui/input";
import SeoMeta from "@/components/common/SeoMeta";
import { SEO_DATA, getCategorySeoMeta } from "@/shared/lib/seo-config";
import { getSession } from "@/shared/lib/auth-storage";
import { useAuth } from "@/shared/context/AuthContext";
import { API_BASE_URL } from "@/shared/lib/api-client";
import {
  createMarketplaceFavoriteSnapshot,
  loadMarketplaceFavorites,
  saveMarketplaceFavorites,
} from "@/shared/lib/marketplace-favorites";
import { useDashboardSwitcher } from "@/shared/hooks/use-dashboard-switcher";
import { parseProposalContent } from "@/components/client/client-proposal/proposal-utils";
import { cn } from "@/shared/lib/utils";
import { ContainerScroll } from "@/components/ui/container-scroll-animation";
import { AnimatedHeroText } from "@/components/ui/animated-hero";
import ProcessVideo from "@/components/sections/marketplace/ProcessVideo";
import { useTheme } from "@/components/providers/theme-provider";
import Gravity, { MatterBody } from "@/components/fancy/physics/gravity";
import img1 from "@/assets/img1.png";
import img2 from "@/assets/img2.png";
import img3 from "@/assets/img3.png";
import img4 from "@/assets/img4.png";

const hireWithConfidenceTabs = [
  {
    id: "verified",
    label: "Verified Professionals",
    icon: Briefcase,
    title: "For anyone handling long workdays, shifting priorities, and tight deadlines.",
    stat: "87%",
    statLabel: "Weekly consistency",
    image: img1,
  },
  {
    id: "secure",
    label: "Secure Payments",
    icon: UserCheck,
    title: "For people balancing classes, projects, and long study sessions.",
    stat: "14",
    statLabel: "Sessions logged each week",
    image: img2,
  },
  {
    id: "delivery",
    label: "On-Time Delivery",
    icon: Monitor,
    title: "Focus blocks, breaks, and shutdown routines help keep momentum.",
    stat: "40",
    statLabel: "Sessions completed monthly",
    image: img3,
  },
  {
    id: "support",
    label: "24/7 Support",
    icon: Users,
    title: "For people juggling work, family routines, and personal goals.",
    stat: "12",
    statLabel: "Routines completed weekly",
    image: img4,
  }
];

const FALLBACK_CATEGORIES = [
  ["Website Development", "web_development", Code2, "Products and storefronts"],
  ["AI Automation", "ai_automation", Bot, "Agents and workflows"],
  ["SEO / GMB", "seo", LineChart, "Organic growth"],
  ["Lead Generation", "lead_generation", Rocket, "Outbound and funnels"],
  ["CRM & ERP", "crm_erp", Workflow, "Ops systems"],
  ["Voice Agent", "voice_agent", MessageSquare, "AI calling"],
  ["App Development", "app_development", BriefcaseBusiness, "Mobile products"],
  ["Customer Support", "customer_support", Users, "CX operations"]
].map(([label, value, icon, description]) => ({ label, value, icon, description }));

const SERVICE_META_BY_KEY = {
  branding: { icon: Sparkles, description: "Identity systems and brand direction" },
  web_development: { icon: Code2, description: "Custom sites, landing pages, and storefronts" },
  seo: { icon: LineChart, description: "Organic growth and technical visibility" },
  social_media_marketing: { icon: Users, description: "Content systems and social growth" },
  paid_advertising: { icon: Rocket, description: "Paid media and performance campaigns" },
  app_development: { icon: BriefcaseBusiness, description: "Mobile apps and cross-platform builds" },
  software_development: { icon: Workflow, description: "Custom products, SaaS, and internal systems" },
  lead_generation: { icon: Rocket, description: "Outbound systems and funnel execution" },
  video_services: { icon: MessageSquare, description: "Video editing and production support" },
  writing_content: { icon: Tag, description: "Copy, articles, and conversion content" },
  customer_support: { icon: Users, description: "CX workflows and support delivery" },
  influencer_marketing: { icon: Star, description: "Creator partnerships and campaign rollout" },
  ugc_marketing: { icon: Sparkles, description: "UGC systems for paid and organic channels" },
  ai_automation: { icon: Bot, description: "Agents, workflows, and AI integrations" },
  whatsapp_chatbot: { icon: MessageSquare, description: "WhatsApp automation and support bots" },
  creative_design: { icon: Sparkles, description: "Creative systems for marketing and brand" },
  "3d_modeling": { icon: Database, description: "3D assets, renders, and product visuals" },
  cgi_videos: { icon: Cloud, description: "CGI storytelling and motion visuals" },
  crm_erp: { icon: Workflow, description: "Business systems, CRM, and ERP operations" },
  voice_agent: { icon: MessageSquare, description: "Voice AI and call automation" },
};

const SERVICE_KEY_ALIASES = {
  branding_kit: "branding",
  brand_identity: "branding",
  website_uiux: "web_development",
  website_ui_ux: "web_development",
  website_development: "web_development",
  web_development: "web_development",
  web_development_service: "web_development",
  seo_service: "seo",
  search_engine_optimization: "seo",
  social_media_management: "social_media_marketing",
  social_media_marketing: "social_media_marketing",
  performance_marketing: "paid_advertising",
  paid_ads: "paid_advertising",
  paid_advertising: "paid_advertising",
  app_development: "app_development",
  software_development: "software_development",
  lead_generation: "lead_generation",
  video_services: "video_services",
  video_service: "video_services",
  writing_content: "writing_content",
  writing_and_content: "writing_content",
  customer_support_services: "customer_support",
  customer_support: "customer_support",
  influencer_marketing: "influencer_marketing",
  ugc_marketing: "ugc_marketing",
  ai_automation: "ai_automation",
  whatsapp_chatbot: "whatsapp_chatbot",
  creative_design: "creative_design",
  cgi_video_services: "cgi_videos",
  cgi_videos: "cgi_videos",
  crm_erp: "crm_erp",
  crm_and_erp_solutions: "crm_erp",
  voice_agent: "voice_agent",
  voice_agent_ai_calling: "voice_agent",
};

const WEB_MODE_OPTIONS = [
  { value: "code", label: "Code" },
  { value: "no_code", label: "No-code" },
];

const WEB_NO_CODE_FALLBACK_OPTIONS = [
  "WordPress",
  "Shopify",
  "WooCommerce",
  "Webflow",
  "Wix",
  "Squarespace",
  "Framer",
  "Bubble",
];

const WEB_CODE_FALLBACK_OPTIONS = [
  "Next.js",
  "React",
  "Vue",
  "Angular",
  "Node.js",
  "Laravel",
  "Django",
  "FastAPI",
  "PostgreSQL",
  "MongoDB",
  "Supabase",
];

const faqs = [
  ["How are freelancers vetted?", "Listings combine verified freelancer data with service-specific marketplace details."],
  ["Can I compare multiple services first?", "Yes. The page is structured around quick filtering and dense service comparison before you open a detail page."],
  ["What if I need a custom scope?", "Use the marketplace to identify the best specialist, then continue through the service detail flow to shape the engagement."],
  ["Let me know more about moneyback guarantee?", "Our money-back guarantee ensures peace of mind by offering a full refund if you're not satisfied with the final product within a specified time frame."],
  ["Do I need to know how to code?", "No, you don't need to know how to code. Our platform offers intuitive tools and templates that allow you to create and manage your website with ease."]
];


const TRUST_PILLARS = [
  {
    id: "verified",
    title: "Verified specialists",
    description: "Credibility signals and profile quality checks keep quality discovery high.",
    icon: BadgeCheck,
  },
  {
    id: "curated",
    title: "Curated service lanes",
    description: "Categories, sub-categories, and tools make discovery focused instead of noisy.",
    icon: Workflow,
  },
  {
    id: "discovery",
    title: "Faster discovery",
    description: "Structured cards surface pricing, delivery speed, and fit signals instantly.",
    icon: Sparkles,
  },
  {
    id: "execution",
    title: "Execution-ready briefs",
    description: "Open project context makes it easier for specialists to respond with aligned proposals.",
    icon: Clock,
  },
];

const WHY_CATALANCE_COMPARISON_ROWS = [
  {
    id: "verification",
    feature: "Talent Verification",
    icon: BadgeCheck,
    catalance: { label: "100% Verified Experts", tone: "positive" },
    fiverr: { label: "No Verification", tone: "negative" },
    upwork: { label: "Partial Verification", tone: "neutral" },
  },
  {
    id: "pricing",
    feature: "Transparent Pricing",
    icon: Banknote,
    catalance: { label: "Clear & Upfront Pricing", tone: "positive" },
    fiverr: { label: "Service Fees Hidden", tone: "negative" },
    upwork: { label: "Complex Fee Structure", tone: "negative" },
  },
  {
    id: "support",
    feature: "Dedicated Support",
    icon: MessageSquare,
    catalance: { label: "24/7 Human Support", tone: "positive" },
    fiverr: { label: "Limited Support", tone: "negative" },
    upwork: { label: "Limited Support", tone: "neutral" },
  },
  {
    id: "guarantee",
    feature: "Project Success Guarantee",
    icon: Star,
    catalance: { label: "Yes, We've Got Your Back", tone: "positive" },
    fiverr: { label: "No Guarantee", tone: "negative" },
    upwork: { label: "No Guarantee", tone: "negative" },
  },
  {
    id: "offers",
    feature: "Custom Offers",
    icon: Tag,
    catalance: { label: "Yes", tone: "positive" },
    fiverr: { label: "Limited", tone: "negative" },
    upwork: { label: "Yes", tone: "positive" },
  },
  {
    id: "quality",
    feature: "Quality of Work",
    icon: Sparkles,
    catalance: { label: "Top 1% Talent", tone: "positive" },
    fiverr: { label: "Varies", tone: "negative" },
    upwork: { label: "Good", tone: "positive" },
  },
];

const FALLBACK_OPEN_PROJECTS = [
  {
    id: "fallback-project-1",
    title: "Launch-ready Shopify redesign for premium wellness brand",
    serviceName: "Website Development",
    timeline: "4-6 weeks",
    budgetLabel: "Rs. 2,20,000",
    summary: "Need storefront redesign, PDP optimization, and conversion-focused checkout flow.",
    ctaLabel: "View Details",
    ctaTo: "/marketplace",
  },
  {
    id: "fallback-project-2",
    title: "AI lead qualification flow for B2B SaaS outbound team",
    serviceName: "AI Automation",
    timeline: "3-4 weeks",
    budgetLabel: "Rs. 1,40,000",
    summary: "Build lead scoring and routing automation connected to CRM and WhatsApp workflow.",
    ctaLabel: "View Details",
    ctaTo: "/marketplace",
  },
  {
    id: "fallback-project-3",
    title: "Performance creative sprint for fintech paid acquisition",
    serviceName: "Performance Marketing",
    timeline: "2-3 weeks",
    budgetLabel: "Rs. 95,000",
    summary: "Need static and short-form ad creatives with hooks mapped to funnel stages.",
    ctaLabel: "View Details",
    ctaTo: "/marketplace",
  },
  {
    id: "fallback-project-4",
    title: "SEO content cluster for HR-tech product launch campaign",
    serviceName: "SEO / GMB",
    timeline: "6-8 weeks",
    budgetLabel: "Rs. 1,10,000",
    summary: "Looking for technical SEO and topic clusters aligned to buyer-intent keywords.",
    ctaLabel: "View Details",
    ctaTo: "/marketplace",
  },
];

const glassPanelClass = "glass-panel border border-white/10 bg-white/[0.04] shadow-[0_24px_80px_-42px_rgba(2,6,23,0.82)] backdrop-blur-xl";
const glassCardClass = "glass-card border border-white/10 bg-white/[0.05] shadow-[0_24px_70px_-42px_rgba(2,6,23,0.78)]";
const controlSurfaceClass = "themed-input border-white/10 bg-black/20 text-white placeholder:text-slate-500";
const numberFieldClass = "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
const MARKETPLACE_PAGE_SIZE = 12;
const deliveryLabels = {
  less_than_2_weeks: "< 2 weeks",
  two_weeks: "2 weeks",
  "2_4_weeks": "2-4 weeks",
  "1_3_months": "1-3 months",
  "3_plus_months": "3+ months",
  rush: "Rush (< 1 week)"
};

const useDebounce = (value, delay) => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
};

const getInitials = (name = "") =>
  String(name)
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "C";

const isValidImageUrl = (url) => {
  if (!url || typeof url !== "string") return false;
  const clean = url.trim();
  if (clean.startsWith("**") || clean.includes(" ") || (!clean.startsWith("http") && !clean.startsWith("/") && !clean.startsWith("data:"))) {
    return false;
  }
  return true;
};

const getGradient = (seed = "") => {
  const gradients = [
    "from-sky-400/35 via-cyan-300/20 to-slate-900/85",
    "from-emerald-400/35 via-teal-300/20 to-slate-900/85",
    "from-primary/35 via-primary/50/20 to-slate-900/85",
    "from-rose-300/35 via-pink-300/20 to-slate-900/85"
  ];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  return gradients[Math.abs(hash) % gradients.length];
};

const formatCompactCount = (value) => {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return "0";
  return new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(numeric);
};

const formatPrice = (price, range) => {
  const numeric = Number(price);
  if (Number.isFinite(numeric) && numeric > 0) return `Rs. ${numeric.toLocaleString("en-IN")}`;
  if (range) {
    const normalizedRange = String(range).replace(/inr/gi, "Rs.").trim();
    const firstValue = normalizedRange.split(/\s*(?:-|–|—|to)\s*/i)[0]?.trim() || normalizedRange;
    return /rs\.?/i.test(firstValue) ? firstValue : `Rs. ${firstValue}`;
  }
  return "Contact for pricing";
};

const normalizeRoleToken = (value = "") =>
  String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const parseBooleanFlag = (value) => {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  if (typeof value === "number") return value === 1;
  const normalized = String(value || "").trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return true;
  if (["false", "0", "no", "n", ""].includes(normalized)) return false;
  return false;
};

const getRelativePostedLabel = (value) => {
  if (!value) return "Recently posted";

  const postedAt = new Date(value);
  if (Number.isNaN(postedAt.getTime())) return "Recently posted";

  const diffMs = Date.now() - postedAt.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);
  if (diffMinutes < 1) return "Posted just now";
  if (diffMinutes < 60) return `Posted ${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `Posted ${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `Posted ${diffDays}d ago`;

  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `Posted ${diffMonths}mo ago`;

  const diffYears = Math.floor(diffMonths / 12);
  return `Posted ${diffYears}y ago`;
};

const formatProjectBudget = (project = {}) => {
  const numericBudget = Number(project?.budget);
  if (Number.isFinite(numericBudget) && numericBudget > 0) {
    return `Rs. ${numericBudget.toLocaleString("en-IN")}`;
  }
  // round 4 (C1): only the expert's own pay (the server sends it as budget); no budget-summary fallback.
  return "Shown when invited";
};

const resolveProjectCardCta = (project = {}) => {
  if (project?.hasSubmittedProposal) {
    return {
      label: "View Application",
      to: `/freelancer/project/${project.id}`,
    };
  }
  if (project?.proposalStatus === "REJECTED") {
    return {
      label: "Apply Again",
    };
  }
  return {
    label: "Apply for Project",
  };
};

const formatProjectDate = (value) => {
  if (!value) return "";
  const parsed = new Date(value);
  if (isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
};

const ServiceIcon = ({ serviceName, className, strokeWidth = 2 }) => {
  const name = String(serviceName).toLowerCase();
  if (name.includes("video")) return <Video className={className} strokeWidth={strokeWidth} />;
  if (name.includes("creative") || name.includes("design") || name.includes("graphics")) return <Palette className={className} strokeWidth={strokeWidth} />;
  if (name.includes("web") || name.includes("software") || name.includes("development") || name.includes("app")) return <Code2 className={className} strokeWidth={strokeWidth} />;
  if (name.includes("marketing") || name.includes("seo") || name.includes("growth")) return <LineChart className={className} strokeWidth={strokeWidth} />;
  if (name.includes("writing") || name.includes("content")) return <PenTool className={className} strokeWidth={strokeWidth} />;
  if (name.includes("data") || name.includes("ai") || name.includes("agent")) return <Bot className={className} strokeWidth={strokeWidth} />;
  if (name.includes("support") || name.includes("customer")) return <Users className={className} strokeWidth={strokeWidth} />;
  return <Globe className={className} strokeWidth={strokeWidth} />;
};

const MarketplaceProjectCard = ({ item, onViewDetails }) => {
  const timeline = String(item?.timeline || item?.duration || "").trim();
  const clientLabel = String(item?.companyName || item?.clientName || "").trim(); // business name (round 4)
  const summary = String(item?.summary || item?.description || "").trim();
  const dateStr = formatProjectDate(item?.postedAt || item?.createdAt);
  const serviceName = item?.serviceName || "General service";
  
  // Ensure visual parity with the design by falling back to mock data if missing
  const skills = item?.skills?.length ? item.skills.slice(0, 3) : ["WordPress", "Responsive", "CMS"];
  const proposals = item?.proposalsCount ?? item?._count?.proposals ?? 0;
  const location = item?.location || "Mumbai, India";

  return (
    <motion.article key={item.id} className="h-full">
      <Card className="group h-full min-h-[400px] overflow-hidden rounded-[12px] border border-slate-200 dark:border-white/10 bg-white dark:bg-card p-5 sm:p-6 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-md flex flex-col">
        <CardContent className="p-0 flex-1 flex flex-col">
          <div className="w-full min-w-0 flex-1 flex flex-col">
            {/* Top Row: Service & Date */}
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-[10px] bg-orange-50 dark:bg-[#FACC15]/10 dark:text-[#FACC15]">
                  <ServiceIcon serviceName={serviceName} className="size-5 text-primary" strokeWidth={2} />
                </div>
                <div className="flex flex-col">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-primary dark:text-[#FACC15]">
                    {serviceName}
                  </span>
                  {/* Status tag to maintain functionality */}
                  {item?.proposalStatus === "REJECTED" ? (
                    <span className="text-[10px] font-bold !text-red-500 dark:!text-red-400">Rejected</span>
                  ) : item?.hasSubmittedProposal ? (
                    <span className="text-[12px] font-bold !text-[#22c55e] dark:!text-[#4ade80]">Applied</span>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-2 text-slate-400">
                <span className="text-[11px] font-medium">{dateStr || "Posted 2h ago"}</span>
              </div>
            </div>

            {/* Title */}
            <h3 title={item.title || "Build a Responsive Business Website"} className="mt-1 truncate text-[17px] sm:text-[19px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {item.title || "Build a Responsive Business Website"}
            </h3>

            {/* Summary */}
            <p className="mt-2.5 text-[14px] text-slate-500 dark:text-slate-400 line-clamp-6 sm:line-clamp-4 leading-relaxed">
              {summary || "I need a modern, fast and responsive website for my business with CMS integration."}
            </p>

            <div className="mt-auto flex flex-col">
              {/* Divider */}
              <div className="my-5 h-[1px] w-full bg-slate-100 dark:bg-white/10" />

              {/* What the expert earns (round 4: never the client's budget) & Proposals */}
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div className="flex flex-col">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1">
                    You earn
                  </span>
                  <span className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100 truncate">
                    {formatProjectBudget(item)}
                  </span>
                </div>
                <div className="flex flex-col items-end text-right">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1">
                    Applied
                  </span>
                  <span className="text-[15px] font-extrabold text-slate-900 dark:text-slate-100 truncate">
                    {proposals}
                  </span>
                </div>
              </div>

              {/* Bottom Row: Client & Action */}
              <div className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-white/10 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {clientLabel ? clientLabel.charAt(0).toUpperCase() : "R"}
                    </div>
                    <span className="truncate text-[13px] font-bold text-slate-900 dark:text-slate-100">
                      {clientLabel || "Rahul Sharma"}
                    </span>
                    <BadgeCheck className="size-3.5 text-[#F97316] dark:text-primary shrink-0" />
                  </div>
                </div>

              {/* Action Buttons */}
              <div className="flex shrink-0">
                <button
                  type="button"
                  onClick={() => onViewDetails?.(item)}
                  className="flex h-9 items-center justify-center gap-1.5 rounded-lg border border-primary bg-transparent px-4 text-[12px] font-bold text-primary dark:text-primary dark:border-primary transition-colors hover:bg-[#F97316]/5 dark:hover:bg-[#F97316]/10"
                >
                  View Details <ArrowRight className="size-3.5 text-primary dark:text-primary" strokeWidth={2.5} />
                </button>
              </div>
            </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.article>
  );
};

const scrollToSection = (id) => {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const normalizeKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const formatTokenLabel = (value = "") =>
  String(value || "")
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

const resolveMarketplaceServiceKey = (service = {}) => {
  const candidates = [
    service.value,
    service.slug,
    service.id,
    service.name,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeKey(candidate);
    if (!normalized) continue;
    if (SERVICE_KEY_ALIASES[normalized]) return SERVICE_KEY_ALIASES[normalized];
    if (SERVICE_META_BY_KEY[normalized]) return normalized;
  }

  return normalizeKey(service.slug || service.id || service.name);
};

const normalizeQuestionOptions = (question = {}) =>
  (Array.isArray(question?.options) ? question.options : [])
    .map((option) => {
      if (typeof option === "string") {
        return { value: option, label: option };
      }

      if (option && typeof option === "object") {
        return {
          value: option.value || option.label || "",
          label: option.label || option.value || "",
        };
      }

      return null;
    })
    .filter((option) => option?.label);

const dedupeLabeledOptions = (values = []) => {
  const seen = new Set();
  const result = [];

  values.forEach((entry) => {
    const label = String(entry?.label || "").trim();
    const value = String(entry?.value || label).trim();
    const key = normalizeKey(value || label);
    if (!label || !key || seen.has(key)) return;
    seen.add(key);
    result.push({
      value: value || label,
      label,
    });
  });

  return result;
};

const dedupeServiceCategories = (values = []) => {
  const seen = new Set();
  const result = [];

  values.forEach((entry) => {
    const key = normalizeKey(entry?.value || entry?.slug || entry?.name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(entry);
  });

  return result;
};

const dedupeOptionsByValue = (values = []) => {
  const seen = new Set();
  const result = [];

  values.forEach((entry) => {
    const key = normalizeKey(entry?.value || entry?.label);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(entry);
  });

  return result;
};

const buildServiceCategoryEntry = (service = {}) => {
  const value = resolveMarketplaceServiceKey(service);
  const meta = SERVICE_META_BY_KEY[value] || {};

  return {
    ...service,
    value,
    label: service.name || meta.label || formatTokenLabel(value),
    description:
      service.description ||
      meta.description ||
      "Browse specialists and compare offers in this lane.",
    icon: meta.icon || Sparkles,
  };
};

const toQueryableTechValue = (option = {}) => {
  const rawLabel = String(option?.label || option?.value || "").trim();
  const baseLabel = rawLabel.split("(")[0]?.trim() || rawLabel;
  const normalized = normalizeKey(baseLabel);

  if (normalized === "html_css_js") return "JavaScript";
  if (normalized === "node_js") return "Node.js";
  if (normalized === "react_next_js") return "Next.js";
  if (normalized === "vue_nuxt") return "Vue";
  if (normalized === "postgresql_mysql") return "PostgreSQL";

  return baseLabel || rawLabel;
};

const extractTechOptionsFromData = (items = []) => {
  const counts = new Map();
  const labelsByKey = new Map();

  items.forEach((item) => {
    [
      ...(Array.isArray(item?.techStack) ? item.techStack : []),
      ...(Array.isArray(item?.serviceDetails?.techStack) ? item.serviceDetails.techStack : []),
      ...(Array.isArray(item?.serviceDetails?.skillsAndTechnologies)
        ? item.serviceDetails.skillsAndTechnologies
        : []),
      ...(Array.isArray(item?.serviceDetails?.serviceSpecializations)
        ? item.serviceDetails.serviceSpecializations
        : []),
    ].forEach((entry) => {
      const label = String(entry || "").trim();
      const key = normalizeKey(label);
      if (!label || !key || label.length > 28) return;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (!labelsByKey.has(key)) labelsByKey.set(key, label);
    });
  });

  return Array.from(counts.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return String(labelsByKey.get(a[0]) || "").localeCompare(String(labelsByKey.get(b[0]) || ""));
    })
    .map(([key]) => {
      const label = labelsByKey.get(key) || formatTokenLabel(key);
      return { value: label, label };
    });
};

const getQuestionById = (service = {}, matcher = () => false) =>
  (Array.isArray(service?.questions) ? service.questions : []).find((question) => matcher(question));

const getWebTechOptions = (service = {}, selectedBuildModes = []) => {
  const selectedModes = new Set(selectedBuildModes);
  const includeCode = selectedModes.size === 0 || selectedModes.has("code");
  const includeNoCode = selectedModes.size === 0 || selectedModes.has("no_code");
  const options = [];

  if (includeNoCode) {
    const noCodeQuestion = getQuestionById(service, (question) =>
      ["platform_choice", "platform", "platform_based"].includes(normalizeKey(question?.id))
    );
    const noCodeOptions = normalizeQuestionOptions(noCodeQuestion);
    options.push(
      ...(
        noCodeOptions.length
          ? noCodeOptions
          : WEB_NO_CODE_FALLBACK_OPTIONS.map((label) => ({ value: label, label }))
      )
    );
  }

  if (includeCode) {
    const codeQuestions = (Array.isArray(service?.questions) ? service.questions : []).filter((question) =>
      /^coded_/.test(String(question?.id || ""))
    );
    const codeOptions = codeQuestions.flatMap((question) => normalizeQuestionOptions(question));
    options.push(
      ...(
        codeOptions.length
          ? codeOptions
          : WEB_CODE_FALLBACK_OPTIONS.map((label) => ({ value: label, label }))
      )
    );
  }

  return dedupeOptionsByValue(
    dedupeLabeledOptions(options).map((option) => ({
      ...option,
      value: toQueryableTechValue(option),
    }))
  );
};

const toggleSelection = (values = [], nextValue = "") =>
  values.includes(nextValue)
    ? values.filter((value) => value !== nextValue)
    : [...values, nextValue];

const parsePositiveInteger = (value) => {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const readMarketplaceCategoryFromPath = () => {
  if (typeof window === "undefined") return "";

  const path = String(window.location.pathname || "").trim();
  const match = path.match(/^\/marketplace\/([^/?#]+)\/?$/i);
  if (!match?.[1]) return "";

  return normalizeKey(decodeURIComponent(match[1])) || "";
};

const readMarketplaceSearchState = () => {
  if (typeof window === "undefined") {
    return {
      q: "",
      category: "all",
      selectedSubCategoryIds: [],
      selectedToolIds: [],
      selectedBuildModes: [],
      minBudget: "",
      maxBudget: "",
      sort: "newest",
      duration: "",
      rating: "",
      page: 1,
      view: "",
    };
  }

  const params = new URLSearchParams(window.location.search);
  const getValue = (key) => String(params.get(key) || "").trim();
  const allowedBuildModes = new Set(WEB_MODE_OPTIONS.map((option) => option.value));

  return {
    q: getValue("q"),
    category:
      readMarketplaceCategoryFromPath() ||
      normalizeKey(getValue("category")) ||
      "all",
    selectedSubCategoryIds: (params.get("subCategoryId") || "").split(",").map(parsePositiveInteger).filter(Boolean),
    selectedToolIds: (params.get("toolId") || "").split(",").map(parsePositiveInteger).filter(Boolean),
    selectedBuildModes: getValue("buildMode")
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => allowedBuildModes.has(entry)),
    minBudget: getValue("minBudget"),
    maxBudget: getValue("maxBudget"),
    sort: getValue("sort") || "newest",
    duration: getValue("duration"),
    rating: getValue("rating"),
    page: parsePositiveInteger(params.get("page")) || 1,
    view: getValue("view"),
  };
};

const Marketplace = () => {
  const { isAuthenticated, user, authFetch } = useAuth();
  const { theme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { categorySlug } = useParams();
  const shouldReduceMotion = useReducedMotion();
  const resultsRequestIdRef = useRef(0);
  const projectRequestIdRef = useRef(0);
  const initialSearchStateRef = useRef(readMarketplaceSearchState());
  const initialSearchState = initialSearchStateRef.current;
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [activeHireTab, setActiveHireTab] = useState("verified");

  useEffect(() => {
    document.documentElement.classList.add("marketplace-page");
    return () => document.documentElement.classList.remove("marketplace-page");
  }, []);

  useEffect(() => {
    const handleResize = () => setIsMobileViewport(window.innerWidth < 768);
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isDarkMode = 
    theme === "dark" || 
    (theme === "system" && typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);

  const [favorites, setFavorites] = useState({});
  const { currentDashboard } = useDashboardSwitcher();
  const isOpportunityView = location.pathname.startsWith("/opportunity") || currentDashboard === "freelancer";
  
  const [activeMarketplaceView, setActiveMarketplaceView] = useState(
    currentDashboard === "freelancer" ? "projects" : "freelancers"
  );

  useEffect(() => {
    setActiveMarketplaceView(currentDashboard === "freelancer" ? "projects" : "freelancers");
  }, [currentDashboard]);
  const [q, setQ] = useState(initialSearchState.q);
  const [category, setCategory] = useState(initialSearchState.category);
  const [filterServices, setFilterServices] = useState([]);
  const [filterServicesLoading, setFilterServicesLoading] = useState(true);
  const [browseData, setBrowseData] = useState({ services: [], selectedService: null });
  const [browseLoading, setBrowseLoading] = useState(true);
  const [subCategoryOptions, setSubCategoryOptions] = useState([]);
  const [subCategoriesLoading, setSubCategoriesLoading] = useState(false);
  const [toolOptions, setToolOptions] = useState([]);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [selectedServiceId, setSelectedServiceId] = useState(null);
  const [selectedSubCategoryIds, setSelectedSubCategoryIds] = useState(
    initialSearchState.selectedSubCategoryIds
  );
  const [selectedToolIds, setSelectedToolIds] = useState(initialSearchState.selectedToolIds);
  const [selectedBuildModes, setSelectedBuildModes] = useState(
    initialSearchState.selectedBuildModes
  );
  const [minBudget, setMinBudget] = useState(initialSearchState.minBudget);
  const [maxBudget, setMaxBudget] = useState(initialSearchState.maxBudget);
  const [sort, setSort] = useState(initialSearchState.sort);
  const [duration, setDuration] = useState(initialSearchState.duration);
  const [rating, setRating] = useState(initialSearchState.rating);

  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [draftCategory, setDraftCategory] = useState("all");
  const [draftMinBudget, setDraftMinBudget] = useState("100000");
  const [draftMaxBudget, setDraftMaxBudget] = useState("500000");
  const [draftDuration, setDraftDuration] = useState("");
  const [draftRating, setDraftRating] = useState("");
  const [draftBuildModes, setDraftBuildModes] = useState([]);

  const syncDraftFilters = useCallback(() => {
    setDraftCategory(category);
    setDraftMinBudget(minBudget || "100000");
    setDraftMaxBudget(maxBudget || "500000");
    setDraftDuration(duration);
    setDraftRating(rating);
    setDraftBuildModes(selectedBuildModes);
  }, [category, minBudget, maxBudget, duration, rating, selectedBuildModes]);

  const applyFilters = () => {
    setCategory(draftCategory);
    setMinBudget(draftMinBudget === "100000" ? "" : draftMinBudget);
    setMaxBudget(draftMaxBudget === "500000" ? "" : draftMaxBudget);
    setDuration(draftDuration);
    setRating(draftRating);
    setSelectedBuildModes(draftBuildModes);
    setIsFilterOpen(false);
  };

  const clearDraftFilters = () => {
    setDraftCategory("all");
    setDraftMinBudget("100000");
    setDraftMaxBudget("500000");
    setDraftDuration("");
    setDraftRating("");
    setDraftBuildModes([]);
  };

  const [page, setPage] = useState(initialSearchState.page);
  const [data, setData] = useState([]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [category]);

  const availableSkills = [];

  const filteredFreelancerData = useMemo(() => {
    let result = data;
    
    // User requested to show all cards including their own, so we no longer filter them out here.

    return result;
  }, [data, user]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);

  const [projectData, setProjectData] = useState([]);
  const [projectTotal, setProjectTotal] = useState(0);
  const [projectTotalPages, setProjectTotalPages] = useState(0);
  const [projectLoading, setProjectLoading] = useState(false);
  const [projectAccessError, setProjectAccessError] = useState("");
  const [selectedProjectDetail, setSelectedProjectDetail] = useState(null);
  const [acceptProjectConfirm, setAcceptProjectConfirm] = useState(null);

  const handleConfirmAcceptProject = async () => {
    if (!acceptProjectConfirm) return;
    const projectId = acceptProjectConfirm.id;
    if (selectedProjectDetail?.hasSubmittedProposal) {
      toast.error("You have already applied for this marketplace project.");
      setAcceptProjectConfirm(null);
      return;
    }
    try {
      setProjectLoading(true);
      
      // Create a pending proposal for this freelancer
      const res = await authFetch("/proposals", {
        method: "POST",
        body: JSON.stringify({
          projectId,
          status: "PENDING",
          amount: acceptProjectConfirm.budget || 0,
          coverLetter: "Applied from the marketplace.",
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || "Failed to apply for project");
      }

      toast.success("Project application submitted! The client has been notified.");
      setAcceptProjectConfirm(null);
      if (selectedProjectDetail) setSelectedProjectDetail(null);
      
      // Update local state to show applied
      setProjectData((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? { ...p, hasSubmittedProposal: true, proposalStatus: "PENDING" }
            : p
        )
      );
    } catch (error) {
      console.error("[Marketplace] Error accepting project:", error);
      toast.error(error.message || "Something went wrong while accepting the project.");
    } finally {
      setProjectLoading(false);
    }
  };
  const [openFaqItems, setOpenFaqItems] = useState({});
  const previousCategoryRef = useRef(category);
  const didInitializeBuildModesRef = useRef(false);
  const didInitializePageResetRef = useRef(false);

  const normalizedCategorySlug = normalizeKey(categorySlug) || "all";

  const buildMarketplaceHref = useCallback(
    (nextCategory = "all", search = location.search) => {
      const normalizedCategory = normalizeKey(nextCategory) || "all";
      const basePath =
        normalizedCategory !== "all"
          ? `/marketplace/${encodeURIComponent(normalizedCategory)}`
          : "/marketplace";

      return `${basePath}${search || ""}`;
    },
    [location.search]
  );

  useEffect(() => {
    if (normalizedCategorySlug === category) return;
    setCategory(normalizedCategorySlug);
    setSelectedSubCategoryIds([]);
    setSelectedToolIds([]);
  }, [category, normalizedCategorySlug]);

  const sessionUser = useMemo(() => user ?? getSession()?.user ?? null, [user]);
  const viewerRoleTokens = useMemo(() => {
    const roles = Array.isArray(sessionUser?.roles) ? sessionUser.roles : [];
    return [
      normalizeRoleToken(sessionUser?.role),
      ...roles.map((entry) => normalizeRoleToken(entry)),
    ].filter(Boolean);
  }, [sessionUser]);
  const canUseClientWishlist =
    isAuthenticated && viewerRoleTokens.includes("CLIENT");
  const wishlistOwnerId = canUseClientWishlist ? sessionUser?.id : null;

  const canViewProjectsMarketplace = isAuthenticated;

  const serviceCategories = useMemo(
    () => {
      const baseList = filterServices.length
        ? dedupeServiceCategories(
            filterServices.map((service) =>
              buildServiceCategoryEntry({
                id: service.id,
                key: service.key,
                name: service.name,
                label: service.label || service.name,
                value: service.key,
                slug: service.key,
              })
            )
          )
        : [...FALLBACK_CATEGORIES];

      const requiredServices = [
        { key: "video_services", label: "Video Services", value: "video_services", description: "Video editing and production" },
        { key: "ai_automation", label: "AI Automation", value: "ai_automation", description: "Agents and workflows" }
      ];

      requiredServices.forEach(req => {
        if (!baseList.find(c => c.value === req.value || c.key === req.key)) {
          baseList.push(req);
        }
      });

      return baseList.map((entry) => {
        if (entry.icon) {
          return {
            ...entry,
            key: entry.key || entry.value,
          };
        }
        const value = resolveMarketplaceServiceKey(entry);
        const normalized = buildServiceCategoryEntry({ ...entry, value });
        return {
          ...normalized,
          key: normalized.key || normalized.value,
        };
      });
    },
    [filterServices]
  );

  const activeService = serviceCategories.find((service) => service.value === category) || null;
  const activeBrowseService = activeService;
  const browseServices = Array.isArray(browseData.services) ? browseData.services : [];
  const browseServicesByKey = useMemo(
    () => new Map(browseServices.map((service) => [service.key, service])),
    [browseServices]
  );
  const debouncedQ = useDebounce(q, 180);
  const debouncedMin = useDebounce(minBudget, 400);
  const debouncedMax = useDebounce(maxBudget, 400);
  const shouldShowResults = true;
  const sparklesEnabled = !shouldReduceMotion && !isMobileViewport;
  const sparklesDensity = isMobileViewport ? 60 : 120;
  const sparklesSpeed = isMobileViewport ? 0.35 : 0.55;

  useEffect(() => {
    if (!canUseClientWishlist || !wishlistOwnerId) {
      setFavorites({});
      return;
    }

    const storedFavorites = loadMarketplaceFavorites(wishlistOwnerId);
    setFavorites(storedFavorites.favoriteMap);
  }, [canUseClientWishlist, wishlistOwnerId]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const mediaQuery = window.matchMedia("(max-width: 1024px)");
    const syncViewport = () => setIsMobileViewport(mediaQuery.matches);
    syncViewport();

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", syncViewport);
      return () => mediaQuery.removeEventListener("change", syncViewport);
    }

    mediaQuery.addListener(syncViewport);
    return () => mediaQuery.removeListener(syncViewport);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const fetchFilterServices = async () => {
      setFilterServicesLoading(true);
      try {
        const res = await fetch(`${API_BASE_URL}/marketplace/filters/services`);
        if (!res.ok) throw new Error("Failed to fetch marketplace filter services");
        const json = await res.json();
        if (cancelled) return;
        const services = Array.isArray(json?.data) ? json.data : [];
        setFilterServices(services);
      } catch (error) {
        console.error("[Marketplace] Failed to load filter services:", error);
        if (!cancelled) setFilterServices([]);
      } finally {
        if (!cancelled) setFilterServicesLoading(false);
      }
    };

    void fetchFilterServices();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const fetchBrowseData = async () => {
      setBrowseLoading(true);
      try {
        const query = new URLSearchParams();
        if (category !== "all") query.set("service", category);
        const res = await fetch(`${API_BASE_URL}/marketplace/browse?${query.toString()}`);
        if (!res.ok) throw new Error("Failed to fetch marketplace browse data");
        const json = await res.json();
        if (cancelled) return;
        setBrowseData({
          services: Array.isArray(json?.data?.services) ? json.data.services : [],
          selectedService: json?.data?.selectedService || null,
        });
      } catch (error) {
        console.error("[Marketplace] Failed to load browse data:", error);
        if (!cancelled) {
          setBrowseData({ services: [], selectedService: null });
        }
      } finally {
        if (!cancelled) setBrowseLoading(false);
      }
    };

    void fetchBrowseData();

    return () => {
      cancelled = true;
    };
  }, [category]);

  useEffect(() => {
    if (!didInitializeBuildModesRef.current) {
      didInitializeBuildModesRef.current = true;
      return;
    }
    setSelectedBuildModes([]);
  }, [category]);


  useEffect(() => {
    if (!location.hash) return;
    const targetId = location.hash.slice(1);
    const timer = setTimeout(() => {
      const element = document.getElementById(targetId);
      if (element) {
        element.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [location.hash, loading, projectLoading]);

  useEffect(() => {
    let cancelled = false;
    const hasCategoryChanged = previousCategoryRef.current !== category;
    previousCategoryRef.current = category;



    const selectedService =
      filterServices.find(
        (service) =>
          resolveMarketplaceServiceKey({
            ...service,
            value: service.key,
            slug: service.key,
          }) === category
      ) || null;
    const nextServiceId = Number.isInteger(selectedService?.id) ? selectedService.id : null;

    setSelectedServiceId(nextServiceId);
    if (hasCategoryChanged) {
      setSelectedSubCategoryIds([]);
      setSelectedToolIds([]);
      setToolOptions([]);
    }

    const fetchSubCategories = async () => {
      setSubCategoriesLoading(true);
      try {
        const query = new URLSearchParams();
        if (nextServiceId) query.append("serviceId", String(nextServiceId));
        const url = query.toString() ? `${API_BASE_URL}/marketplace/filters/sub-categories?${query.toString()}` : `${API_BASE_URL}/marketplace/filters/sub-categories`;
        const res = await fetch(url);
        if (!res.ok) throw new Error("Failed to fetch sub-categories");
        const json = await res.json();
        if (cancelled) return;
        setSubCategoryOptions(Array.isArray(json?.data) ? json.data : []);
      } catch (error) {
        console.error("[Marketplace] Failed to load sub-categories:", error);
        if (!cancelled) setSubCategoryOptions([]);
      } finally {
        if (!cancelled) setSubCategoriesLoading(false);
      }
    };

    void fetchSubCategories();

    return () => {
      cancelled = true;
    };
  }, [category, filterServices]);

  useEffect(() => {
    let cancelled = false;

    // Fetch all tools for the current service, regardless of selected subcategories
    const fetchTools = async () => {
      setToolsLoading(true);
      try {
        const query = new URLSearchParams();
        if (selectedServiceId) {
          query.append("serviceId", String(selectedServiceId));
        }

        const url = query.toString() ? `${API_BASE_URL}/marketplace/filters/tools?${query.toString()}` : `${API_BASE_URL}/marketplace/filters/tools`;
        
        const res = await fetch(url);
        if (!res.ok) throw new Error("Failed to fetch tools");
        const json = await res.json();
        if (cancelled) return;
        setToolOptions(Array.isArray(json?.data) ? json.data : []);
      } catch (error) {
        console.error("[Marketplace] Failed to load tools:", error);
        if (!cancelled) setToolOptions([]);
      } finally {
        if (!cancelled) setToolsLoading(false);
      }
    };

    void fetchTools();

    return () => {
      cancelled = true;
    };
  }, [selectedServiceId]);

  const toggleFavorite = (event, item) => {
    event.preventDefault();
    event.stopPropagation();
    if (!canUseClientWishlist || !wishlistOwnerId) return;

    const favoriteId = String(item?.id || "").trim();
    if (!favoriteId) return;

    setFavorites((current) => {
      const isSelected = Boolean(current[favoriteId]);
      const nextFavoriteMap = { ...current };
      if (isSelected) {
        delete nextFavoriteMap[favoriteId];
      } else {
        nextFavoriteMap[favoriteId] = true;
      }

      const { itemSnapshots } = loadMarketplaceFavorites(wishlistOwnerId);
      const nextSnapshots = { ...itemSnapshots };

      if (isSelected) {
        delete nextSnapshots[favoriteId];
      } else {
        const snapshot = createMarketplaceFavoriteSnapshot(item);
        if (snapshot) {
          nextSnapshots[favoriteId] = snapshot;
        }
      }

      saveMarketplaceFavorites(wishlistOwnerId, {
        favoriteMap: nextFavoriteMap,
        itemSnapshots: nextSnapshots,
      });

      return nextFavoriteMap;
    });
  };

  const fetchResults = useCallback(async () => {
    const requestId = resultsRequestIdRef.current + 1;
    resultsRequestIdRef.current = requestId;

    if (activeMarketplaceView !== "freelancers") {
      if (requestId === resultsRequestIdRef.current) {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const query = new URLSearchParams({ q: debouncedQ, sort, page: String(page), limit: String(MARKETPLACE_PAGE_SIZE) });
      if (category !== "all") query.append("category", category);
      if (selectedServiceId) query.append("serviceId", String(selectedServiceId));
      if (selectedSubCategoryIds.length > 0) query.append("subCategoryId", selectedSubCategoryIds.join(","));
      if (selectedToolIds.length > 0) query.append("toolId", selectedToolIds.join(","));
      if (selectedBuildModes.length) query.append("buildMode", selectedBuildModes.join(","));
      if (debouncedMin) query.append("minBudget", debouncedMin);
      if (debouncedMax) query.append("maxBudget", debouncedMax);
      if (duration) query.append("duration", duration);
      if (rating) query.append("rating", rating);
      const res = await fetch(`${API_BASE_URL}/marketplace?${query.toString()}`);
      if (!res.ok) throw new Error("Failed to fetch marketplace");
      const json = await res.json();
      if (requestId !== resultsRequestIdRef.current) return;
      setData(json?.data || []);
      setTotal(json?.total || 0);
      setTotalPages(json?.totalPages || 0);
    } catch (error) {
      if (requestId !== resultsRequestIdRef.current) return;
      console.error(error);
      setData([]);
      setTotal(0);
      setTotalPages(0);
    } finally {
      if (requestId === resultsRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeMarketplaceView, category, debouncedMax, debouncedMin, debouncedQ, duration, page, rating, selectedBuildModes, selectedServiceId, selectedSubCategoryIds, selectedToolIds, shouldShowResults, sort]);

  const fetchProjectResults = useCallback(async () => {
    const requestId = projectRequestIdRef.current + 1;
    projectRequestIdRef.current = requestId;

    const projectsModeActive = activeMarketplaceView === "projects";
    if (!projectsModeActive) {
      if (requestId === projectRequestIdRef.current) {
        setProjectLoading(false);
      }
      return;
    }

    if (!canViewProjectsMarketplace) {
      if (requestId === projectRequestIdRef.current) {
        setProjectData([]);
        setProjectTotal(0);
        setProjectTotalPages(0);
        setProjectAccessError("");
        setProjectLoading(false);
      }
      return;
    }

    setProjectLoading(true);
    setProjectAccessError("");
    try {
      const query = new URLSearchParams({
        q: debouncedQ,
        page: String(page),
        limit: String(MARKETPLACE_PAGE_SIZE),
      });
      if (category !== "all") query.append("category", category);
      if (selectedServiceId) query.append("serviceId", String(selectedServiceId));
      if (selectedSubCategoryIds.length > 0) query.append("subCategoryId", selectedSubCategoryIds.join(","));
      if (selectedToolIds.length > 0) query.append("toolId", selectedToolIds.join(","));
      if (debouncedMin) query.append("minBudget", debouncedMin);
      if (debouncedMax) query.append("maxBudget", debouncedMax);

      const response = await authFetch(`/marketplace/projects/live?${query.toString()}`, {
        method: "GET",
        suppressToast: true,
        skipLogoutOn401: true,
      });

      if (response.status === 403) {
        if (requestId !== projectRequestIdRef.current) return;
        setProjectData([]);
        setProjectTotal(0);
        setProjectTotalPages(0);
        setProjectAccessError("Access denied. An active account is required to view live client projects.");
        return;
      }

      if (!response.ok) {
        throw new Error("Failed to fetch marketplace projects");
      }

      const payload = await response.json();
      if (requestId !== projectRequestIdRef.current) return;
      const nextData = Array.isArray(payload?.data) ? payload.data : [];

      setProjectData(nextData);
      setProjectTotal(Number(payload?.total || 0));
      setProjectTotalPages(Number(payload?.totalPages || 0));
    } catch (error) {
      if (requestId !== projectRequestIdRef.current) return;
      if (error?.code === 401) {
        setProjectAccessError("Log in as freelancer to view live client projects.");
      } else {
        console.error("[Marketplace] Failed to load live projects:", error);
        setProjectAccessError("Unable to load live projects right now.");
      }
      setProjectData([]);
      setProjectTotal(0);
      setProjectTotalPages(0);
    } finally {
      if (requestId === projectRequestIdRef.current) {
        setProjectLoading(false);
      }
    }
  }, [activeMarketplaceView, authFetch, canViewProjectsMarketplace, category, debouncedMax, debouncedMin, debouncedQ, page, selectedServiceId, selectedSubCategoryIds, selectedToolIds]);

  useEffect(() => {
    if (!didInitializePageResetRef.current) {
      didInitializePageResetRef.current = true;
      return;
    }
    setPage(1);
  }, [
    activeMarketplaceView,
    debouncedQ,
    category,
    debouncedMin,
    debouncedMax,
    duration,
    rating,
    selectedBuildModes,
    selectedServiceId,
    selectedSubCategoryIds,
    selectedToolIds,
    sort,
  ]);
  useEffect(() => void fetchResults(), [fetchResults]);
  useEffect(() => void fetchProjectResults(), [fetchProjectResults]);

  const marketplaceSearchParams = useMemo(() => {
    const params = new URLSearchParams();
    const normalizedQuery = String(q || "").trim();
    if (normalizedQuery) params.set("q", normalizedQuery);
    if (selectedSubCategoryIds.length > 0) params.set("subCategoryId", selectedSubCategoryIds.join(","));
    if (selectedToolIds.length > 0) params.set("toolId", selectedToolIds.join(","));
    if (selectedBuildModes.length > 0) params.set("buildMode", selectedBuildModes.join(","));
    if (minBudget) params.set("minBudget", String(minBudget).trim());
    if (maxBudget) params.set("maxBudget", String(maxBudget).trim());
    if (sort && sort !== "newest") params.set("sort", sort);
    if (duration) params.set("duration", duration);
    if (rating) params.set("rating", rating);
    if (page > 1) params.set("page", String(page));
    return params.toString();
  }, [
    activeMarketplaceView,
    category,
    duration,
    maxBudget,
    minBudget,
    page,
    q,
    rating,
    selectedBuildModes,
    selectedSubCategoryIds,
    selectedToolIds,
    sort,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const nextUrl = buildMarketplaceHref(
      category,
      marketplaceSearchParams ? `?${marketplaceSearchParams}` : ""
    );
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state || {}, "", nextUrl);
    }
  }, [buildMarketplaceHref, category, marketplaceSearchParams]);

  const resetFilters = () => {
    setQ("");
    setSelectedBuildModes([]);
    setSelectedSubCategoryIds([]);
    setSelectedToolIds([]);
    setMinBudget("");
    setMaxBudget("");
    setDuration("");
    setRating("");
    setSort("newest");
    
    const path = category && category !== "all" 
      ? `/marketplace/${encodeURIComponent(normalizeKey(category))}`
      : "/marketplace";
    navigate(path, { replace: true });
  };

  const handleCategorySelect = (nextCategory) => {
    const resolvedCategory = nextCategory === category ? "all" : nextCategory;
    const path = resolvedCategory !== "all" 
      ? `/marketplace/${encodeURIComponent(normalizeKey(resolvedCategory))}`
      : "/marketplace";
    navigate(path, { replace: false });
  };

  const handleSubCategorySelect = (nextValue) => {
    setSelectedSubCategoryId((current) => {
      if (current === nextValue) return null;
      return nextValue;
    });
    setSelectedToolIds([]);
  };

  const handleToolSelect = (nextValue) => {
    setSelectedToolId((current) => (current === nextValue ? null : nextValue));
  };

  const toggleFaqItem = (question) => {
    setOpenFaqItems((current) => ({
      ...current,
      [question]: !current[question],
    }));
  };

  const visibleBrowseServices = useMemo(
    () => {
      const filtered = serviceCategories.filter((service) => {
        if (!debouncedQ || category !== "all") return true;
        const blob = [service.label, service.description].join(" ").toLowerCase();
        return blob.includes(debouncedQ.toLowerCase());
      });

      return [...filtered].sort((a, b) => {
        const isA = a.value === "video_services" || a.value === "ai_automation" ? 1 : 0;
        const isB = b.value === "video_services" || b.value === "ai_automation" ? 1 : 0;
        if (isA !== isB) return isB - isA;

        const summaryA = browseServicesByKey.get(a.value || a.key);
        const summaryB = browseServicesByKey.get(b.value || b.key);
        const countA = summaryA?.freelancerCount || 0;
        const countB = summaryB?.freelancerCount || 0;
        return countB - countA;
      });
    },
    [category, debouncedQ, serviceCategories, browseServicesByKey]
  );
  const marketplaceBrowseCards = useMemo(
    () =>
      visibleBrowseServices.map((service) => {
        const summary = browseServicesByKey.get(service.value || service.key);
        const countLabel =
          summary?.freelancerCount > 0
            ? `${formatCompactCount(summary.freelancerCount)} freelancers`
            : null;
        const preview = [
          ...(Array.isArray(summary?.subcategoryPreview) ? summary.subcategoryPreview : []),
          ...(Array.isArray(summary?.technologyPreview) ? summary.technologyPreview : []),
        ]
          .filter(Boolean)
          .slice(0, 3)
          .join(" • ");

        return {
          ...service,
          countLabel,
          description: preview || service.description,
        };
      }),
    [browseServicesByKey, visibleBrowseServices]
  );
  const isProjectsView = activeMarketplaceView === "projects";
  const shouldRenderFreelancerResults = activeMarketplaceView === "freelancers";
  const activeTotalPages = isProjectsView ? projectTotalPages : totalPages;

  const openProjectsShowcase = useMemo(() => {
    if (Array.isArray(projectData) && projectData.length) {
      return {
        isFallback: false,
        items: projectData.slice(0, 4).map((item, index) => {
          const timeline = String(item?.timeline || item?.duration || "").trim();
          const cta = resolveProjectCardCta(item);
          return {
            id: item?.id || `project-${index}`,
            title: item?.title || "Untitled project",
            serviceName: item?.serviceName || activeBrowseService?.label || activeService?.label || "General service",
            timeline: timeline || "Timeline shared on discussion",
            budgetLabel: formatProjectBudget(item),
            summary: String(item?.summary || item?.description || "").trim() || "No project summary provided yet.",
            ctaLabel: cta.label,
            ctaTo: cta.to,
          };
        }),
      };
    }

    return {
      isFallback: true,
      items: FALLBACK_OPEN_PROJECTS.map((entry) => ({
        ...entry,
        ctaLabel: canViewProjectsMarketplace ? "Explore Marketplace" : "Join as freelancer",
        ctaTo: canViewProjectsMarketplace ? "/marketplace" : "/signup?role=freelancer",
      })),
    };
  }, [activeBrowseService?.label, activeService?.label, canViewProjectsMarketplace, projectData]);
  const featuredTalent = useMemo(
    () =>
      [...data]
        .sort((left, right) => {
          const leftRating = Number(left?.rating || 0);
          const rightRating = Number(right?.rating || 0);
          if (rightRating !== leftRating) return rightRating - leftRating;
          return Number(right?.reviewCount || 0) - Number(left?.reviewCount || 0);
        })
        .slice(0, 4),
    [data]
  );
  const newTalent = useMemo(
    () =>
      [...data]
        .sort((left, right) => {
          const leftDate = new Date(left?.createdAt || 0).getTime();
          const rightDate = new Date(right?.createdAt || 0).getTime();
          return rightDate - leftDate;
        })
        .slice(0, 4),
    [data]
  );

  const marketplaceBrowseActions = (
    <Dialog open={isFilterOpen} onOpenChange={(open) => { setIsFilterOpen(open); if (open) syncDraftFilters(); }}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="h-11 shrink-0 rounded-full bg-white/[0.04] px-5 text-[13px] font-semibold text-slate-200 hover:bg-white/10 hover:text-white">
          <SlidersHorizontal className="mr-2 h-4 w-4" />
          Filters
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="w-[90vw] max-w-[760px] rounded-[24px] border border-border bg-card p-0 shadow-2xl sm:w-[760px] [&>button]:hidden overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-8 py-6">
          <div className="space-y-1">
            <h3 className="text-2xl font-bold tracking-tight text-foreground">Filters</h3>
            <p className="text-sm text-muted-foreground">Refine your search</p>
          </div>
          <button type="button" onClick={() => setIsFilterOpen(false)} className="rounded-full p-2 text-muted-foreground hover:bg-foreground/10 hover:text-foreground">
            <X className="h-6 w-6" />
          </button>
        </div>

          <div className="grid max-h-[70vh] grid-cols-1 gap-x-16 gap-y-10 overflow-x-hidden overflow-y-auto px-8 py-8 no-scrollbar sm:grid-cols-2">
          <div className="space-y-6">
            <h4 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-[var(--primary)]">
              <Banknote className="h-5 w-5" /> PRICE RANGE
            </h4>
            <div className="px-2">
              <Slider
                min={0}
                max={1000000}
                step={10000}
                value={[Number(draftMinBudget), Number(draftMaxBudget)]}
                onValueChange={([min, max]) => { setDraftMinBudget(String(min)); setDraftMaxBudget(String(max)); }}
                className="[&_[role=slider]]:h-5 [&_[role=slider]]:w-5 [&_[role=slider]]:border-[var(--primary)] [&_[role=slider]]:bg-[var(--primary)] [&_[role=track]]:h-2 [&_[role=track]]:bg-muted [&>.relative>.absolute]:bg-[var(--primary)]"
              />
            </div>
            <div className="flex items-center justify-between px-1 text-sm font-semibold text-foreground">
              <span>Rs. {Number(draftMinBudget).toLocaleString("en-IN")}</span>
              <span>Rs. {Number(draftMaxBudget).toLocaleString("en-IN")}</span>
            </div>
          </div>

          <div className="space-y-6">
            <h4 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
              <Clock className="h-5 w-5" /> DURATION
            </h4>
            <div className="flex flex-col gap-4">
              {["Up to 4 weeks", "5-6 weeks", "7+ weeks"].map((label) => {
                const active = draftDuration === label;
                return (
                  <button key={label} type="button" onClick={() => setDraftDuration(active ? "" : label)} className="flex items-center gap-3 text-[15px] font-medium text-muted-foreground hover:text-foreground">
                    <div className={cn("flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 transition-all", active ? "border-[var(--primary)] bg-[var(--primary)]" : "border-border bg-transparent")}>
                      {active && <Check className="h-3 w-3 text-black" strokeWidth={3} />}
                    </div>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-6">
            <h4 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
              <Star className="h-5 w-5" /> RATINGS
            </h4>
            <div className="flex flex-col gap-4">
              {["4.5+ Stars", "4.0+ Stars"].map((label) => {
                const active = draftRating === label;
                return (
                  <button key={label} type="button" onClick={() => setDraftRating(active ? "" : label)} className="flex items-center gap-3 text-[15px] font-medium text-muted-foreground hover:text-foreground">
                    <div className={cn("flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 transition-all", active ? "border-[var(--primary)] bg-transparent" : "border-border bg-transparent")}>
                      {active && <div className="h-2.5 w-2.5 rounded-full bg-[var(--primary)]" />}
                    </div>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

            <div className="space-y-6 pb-2">
              <h4 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
                <Tag className="h-5 w-5" /> CATEGORIES
            </h4>
            <div className="flex flex-wrap gap-3">
              {serviceCategories.map((c) => {
                const active = draftCategory === c.value;
                return (
                  <button
                    key={c.value}
                    onClick={() => setDraftCategory(active ? "all" : c.value)}
                    className={cn(
                      "flex items-center gap-2 rounded-full border px-5 py-2.5 text-[14px] font-semibold transition-all",
                      active
                        ? "border-[var(--primary)] text-[var(--primary)]"
                        : "border-muted-foreground/30 text-muted-foreground hover:border-muted-foreground/60 hover:text-foreground"
                    )}
                  >
                    {active && <Code2 className="h-4 w-4" />}
                    {c.label}
                  </button>
                );
              })}
              </div>
            </div>

            {draftCategory === "web_development" ? (
              <div className="space-y-6 pb-2">
                <h4 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
                  <Code2 className="h-5 w-5" /> BUILD MODE
                </h4>
                <div className="flex flex-wrap gap-3">
                  {WEB_MODE_OPTIONS.map((option) => {
                    const active = draftBuildModes.includes(option.value);
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setDraftBuildModes((current) => toggleSelection(current, option.value))}
                        className={cn(
                          "rounded-full border px-4 py-2.5 text-sm font-semibold transition-all",
                          active
                            ? "border-[var(--primary)]/45 bg-[var(--primary)]/12 text-[var(--primary)]"
                            : "border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

        <div className="flex items-center justify-between rounded-none border-t border-border bg-muted/30 px-8 py-6 shadow-2xl">
          <button onClick={clearDraftFilters} className="text-[13px] font-bold uppercase tracking-[0.15em] text-muted-foreground hover:text-foreground">
            RESET
          </button>
          <Button onClick={applyFilters} className="h-12 min-w-[160px] rounded-full border border-[var(--primary)]/40 bg-[var(--primary)] px-8 text-[14px] font-bold text-[var(--primary-foreground)] drop-shadow-[0_0_15px_rgba(var(--brand-rgb),0.25)] hover:bg-[var(--primary)]/90 hover:opacity-90 active:scale-95">
            APPLY FILTERS
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  const seoMeta = useMemo(() => {
    if (isOpportunityView) {
      return {
        title: SEO_DATA.opportunity.title,
        description: SEO_DATA.opportunity.description,
        canonicalUrl: "https://catalance.in/opportunity",
      };
    }

    if (category && category !== "all") {
      const catMeta = getCategorySeoMeta(category);
      if (catMeta) {
        return {
          title: catMeta.title,
          description: catMeta.description,
          canonicalUrl: `https://catalance.in/marketplace/${encodeURIComponent(normalizeKey(category))}`,
        };
      }
    }

    return {
      title: SEO_DATA.marketplace.title,
      description: SEO_DATA.marketplace.description,
      canonicalUrl: "https://catalance.in/marketplace",
    };
  }, [category, isOpportunityView]);

  return (
    <div className={cn("relative min-h-screen bg-background text-foreground", category !== "all" && "pt-16 sm:pt-20 md:pt-28")}>
      <SeoMeta
        title={seoMeta.title}
        description={seoMeta.description}
        canonicalUrl={seoMeta.canonicalUrl}
      />
      {/* Full Screen Hero Section */}
      {category === "all" && (
        <section className="relative flex w-full flex-col items-center justify-start overflow-hidden bg-background pt-24 pb-0">


        {/* Sparkles Background */}
        {sparklesEnabled ? (
          <div className="absolute inset-0 z-0 pointer-events-none opacity-45">
            <SparklesBackground
              className="h-full w-full"
              density={sparklesDensity}
              speed={sparklesSpeed}
              minSpeed={0.12}
              size={0.9}
              minSize={0.35}
              opacity={0.45}
              minOpacity={0.08}
              color="#ffffff"
              options={{ fpsLimit: 60 }}
            />
          </div>
        ) : null}

        {/* Glow Behind Planet */}
        <div className="pointer-events-none absolute bottom-[15%] left-1/2 h-[600px] w-[100%] -translate-x-1/2 bg-[radial-gradient(ellipse_at_bottom,rgba(var(--brand-rgb),0.45)_0%,rgba(var(--brand-rgb),0.15)_45%,transparent_70%)] blur-[60px]" />
        <div className="pointer-events-none absolute bottom-[10%] left-1/2 h-[400px] w-[70%] -translate-x-1/2 bg-[radial-gradient(ellipse_at_bottom,rgba(255,255,255,0.8)_0%,rgba(var(--brand-rgb),0.4)_50%,transparent_70%)] blur-[30px]" />

        {/* Hero Section + Full Carousel */}
        <div className="relative z-10 w-full pt-12 pb-8">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8">
            <div className="relative z-10 mb-12 sm:mb-32 flex flex-col items-center gap-7 px-4 text-center">
              <h1 className="w-full max-w-[900px] text-[36px] font-medium tracking-tight text-slate-900 dark:text-white sm:text-[48px] md:text-[64px] lg:text-[76px] lg:leading-[1.05]">
                <AnimatedHeroText 
                  staticText="Hire experts for" 
                  titles={["your next big idea", "professional solutions", "Achieving Results"]}
                  className="flex w-full flex-col items-center"
                  titleClassName="font-serif italic font-light text-primary text-[0.9em]"
                />
              </h1>
              <p className="mx-auto max-w-xl text-[17px] leading-relaxed text-slate-600 dark:text-[#c9c9c9]">
                Explore verified services, compare talent<br className="hidden sm:block" />fast, curated shortlist clarity.
              </p>
              <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row">
                <Button size="lg" className="h-12 rounded-full border border-[var(--primary)] bg-[var(--primary)] px-8 text-[15px] font-semibold text-[var(--primary-foreground)] transition-all hover:bg-[var(--primary)]/90 hover:opacity-90" onClick={() => scrollToSection("marketplace-results")}>
                  Explore Services
                </Button>
                <Button asChild variant="secondary" size="lg" className="h-12 rounded-full bg-white px-8 text-[15px] font-semibold text-black transition-all hover:bg-white/90">
                  <Link to="/contact">Talk to a strategist</Link>
                </Button>
              </div>
            </div>

            <div id="marketplace-results" className="space-y-6">
              {/* Carousel of Cards */}
              <ServiceCategoryCarousel
                title="Professional Services"
                services={visibleBrowseServices}
                loading={(filterServicesLoading || browseLoading) && visibleBrowseServices.length === 0}
                onSelectService={handleCategorySelect}
                activeServiceKey={category}
              />
            </div>
          </div>
        </div>

        {/* Planet Horizon */}
        <div className="pointer-events-none absolute bottom-0 left-1/2 w-[150%] -translate-x-1/2 translate-y-[25%] lg:w-[130%]">
          <div className="relative aspect-[3/1] w-full">
            <div className="absolute w-full h-full rounded-[100%] bg-background" />
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={{ filter: 'drop-shadow(0 0 12px rgba(255,255,255,0.8))' }}
            >
              <path d="M 20 10 A 50 50 0 0 1 80 10 A 50 45 0 0 0 20 10 Z" fill="#ffffff" />
            </svg>
            <div className="absolute left-1/2 top-[-50px] h-[80px] w-[30%] max-w-[600px] -translate-x-1/2 rounded-[100%] bg-white opacity-20 blur-[40px] mix-blend-screen" />
          </div>
        </div>
      </section>
      )}


      {/* ── Freelancer / Project results — appear right after carousel ── */}
      <div className="hidden relative z-20 mx-auto -mt-3 w-full max-w-[1280px] flex-col gap-8 px-4 pb-6 sm:px-6 lg:px-8">
        <section className="space-y-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary">
                Top Rated Freelancers
              </p>
              <h2 className="mt-2 text-3xl font-semibold tracking-[-0.04em] text-foreground dark:text-white">
                Compare trusted specialists fast
              </h2>
            </div>
            <p className="max-w-xl text-sm leading-7 text-muted-foreground dark:text-slate-400">
              Ratings, pricing, and service fit are visible up front so clients can shortlist in minutes.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3">
            {featuredTalent.length ? (
              featuredTalent.map((item) => {
                const price = formatPrice(
                  item.serviceDetails?.startingPrice || item.serviceDetails?.minBudget || item.serviceDetails?.price,
                  item.serviceDetails?.averageProjectPriceRange || item.serviceDetails?.priceRange
                );
                const itemSkills = Array.from(new Set([
                  ...(Array.isArray(item?.techStack) ? item.techStack : []),
                  ...(Array.isArray(item?.serviceDetails?.techStack) ? item.serviceDetails.techStack : []),
                  ...(Array.isArray(item?.serviceDetails?.skillsAndTechnologies) ? item.serviceDetails.skillsAndTechnologies : []),
                  ...(Array.isArray(item?.serviceDetails?.serviceSpecializations) ? item.serviceDetails.serviceSpecializations : []),
                ].filter(Boolean))).slice(0, 3);

                return (
                  <Link
                    key={`featured-${item.id}`}
                    to={`/marketplace/service/${item.id}`}
                    state={{ marketplaceReturnTo: `${location.pathname}${location.search}` }}
                    className="block h-full"
                  >
                    <Card className="h-full rounded-[28px] border border-border bg-card shadow-sm transition hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg dark:border-white/10 dark:bg-white/[0.04]">
                      <CardContent className="flex h-full flex-col gap-4 p-5">
                        <div className="flex items-center gap-3">
                          {item.freelancer?.avatar ? (
                            <img
                              src={item.freelancer.avatar}
                              alt={item.freelancer.fullName || "Freelancer"}
                              className="h-11 w-11 rounded-full object-cover"
                            />
                          ) : (
                            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-sm font-bold text-foreground dark:bg-white/[0.06] dark:text-white">
                              {getInitials(item.freelancer?.fullName)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground dark:text-white">
                              {item.freelancer?.fullName || "Anonymous"}
                            </p>
                            <p className="text-xs text-muted-foreground dark:text-slate-400">
                              {item.serviceDetails?.categoryLabel || item.service || "Marketplace service"}
                            </p>
                          </div>
                        </div>
                        <h3 className="line-clamp-2 text-base font-semibold leading-6 text-foreground dark:text-white">
                          {item.service || "Untitled service"}
                        </h3>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2.5 py-1 dark:border-white/10 dark:bg-white/[0.03]">
                            <Star className="h-3 w-3 fill-primary text-primary" />
                            {Number(item.rating || 0).toFixed(1)}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-border bg-muted/40 px-2.5 py-1 dark:border-white/10 dark:bg-white/[0.03]">
                            {item.reviewCount || 0} reviews
                          </span>
                        </div>
                        <div className="mt-auto flex items-center justify-between border-t border-border pt-3 dark:border-white/10">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                              Starting Price
                            </p>
                            <p className="mt-1 text-lg font-semibold text-foreground dark:text-white">
                              {price}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
                            View
                            
                          </span>
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                );
              })
            ) : (
              <Card className="rounded-[28px] border border-dashed border-border bg-card/70 p-6 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400 md:col-span-2 xl:col-span-4">
                Top-rated freelancer cards will appear here after the marketplace results load.
              </Card>
            )}
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <Card className="rounded-[30px] border border-border bg-card shadow-sm dark:border-white/10 dark:bg-white/[0.04]">
            <CardContent className="space-y-5 p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary">
                    New Talent
                  </p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-foreground dark:text-white">
                    Fresh profiles worth checking
                  </h2>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="rounded-full text-xs font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                  onClick={() => scrollToSection("marketplace-results")}
                >
                  Explore all
                </Button>
              </div>

              <div className="space-y-3">
                {newTalent.length ? (
                  newTalent.map((item) => (
                    <Link
                      key={`new-${item.id}`}
                      to={`/marketplace/service/${item.id}`}
                      state={{ marketplaceReturnTo: `${location.pathname}${location.search}` }}
                      className="flex items-center justify-between gap-4 rounded-[22px] border border-border bg-muted/30 px-4 py-3 transition hover:border-primary/35 hover:bg-muted/50 dark:border-white/8 dark:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground dark:text-white">
                          {item.freelancer?.fullName || "Anonymous"}
                        </p>
                        <p className="truncate text-xs text-muted-foreground dark:text-slate-400">
                          {item.service || "Marketplace service"}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-primary">
                        View profile
                      </span>
                    </Link>
                  ))
                ) : (
                  <p className="text-sm text-muted-foreground dark:text-slate-400">
                    New-talent suggestions will appear here after results load.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <section id="open-projects" className="space-y-5">
            <div className="flex flex-col gap-2">
              <Badge className="w-fit rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-primary">
                Recent Opportunities
              </Badge>
              <h2 className="text-2xl font-semibold tracking-[-0.04em] text-foreground dark:text-white">
                Latest projects in demand
              </h2>
              <p className="text-sm leading-7 text-muted-foreground dark:text-slate-400">
                Opportunities stay visible in discovery instead of being buried behind a separate tab.
              </p>
            </div>

            <div className="grid gap-4">
              {openProjectsShowcase.items.slice(0, 3).map((project) => (
                <Card key={`showcase-${project.id}`} className="rounded-[26px] border border-border bg-card shadow-sm dark:border-white/10 dark:bg-white/[0.04]">
                  <CardContent className="space-y-4 p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-foreground dark:border-white/12 dark:bg-white/[0.03] dark:text-slate-200">
                        {project.serviceName}
                      </Badge>
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/30 px-2.5 py-1 text-[11px] font-medium text-muted-foreground dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300">
                        <Clock className="h-3 w-3" />
                        {project.timeline}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold leading-6 text-foreground dark:text-white">
                      {project.title}
                    </h3>
                    <p className="line-clamp-3 text-xs leading-6 text-muted-foreground dark:text-slate-400">
                      {project.summary}
                    </p>
                    <div className="flex items-end justify-between border-t border-border pt-3 dark:border-white/10">
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                          Budget
                        </p>
                        <p className="mt-1 text-lg font-semibold text-foreground dark:text-white">
                          {project.budgetLabel}
                        </p>
                      </div>
                      <Link
                        to={project.ctaTo}
                        className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90"
                      >
                        {project.ctaLabel}
                        
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        </section>
      </div>

      <AnimatePresence>
        {(shouldRenderFreelancerResults || isProjectsView) && (
          <motion.div
            key="results-panel"
            id="specialists-section"
            initial={{ opacity: 0, y: 32 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } }}
            exit={{ opacity: 0, y: 16 }}
            className="relative z-20 mx-auto w-full max-w-[1280px] px-4 pt-1 sm:pt-4 sm:px-6 lg:px-8"
          >
            {/* Active category header */}
            <div className="mb-4 sm:mb-8 md:mb-12 flex flex-col items-center sm:items-start text-center sm:text-left gap-3 sm:gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1 sm:space-y-1.5 flex flex-col items-center sm:items-start w-full sm:w-auto">
                <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.25em] text-primary">
                  {isProjectsView ? (isOpportunityView ? "Live Proposals" : "Live Projects") : "Specialists"}
                </p>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 sm:gap-3">
                  <h3 className="text-2xl font-bold tracking-tight text-foreground dark:text-white sm:text-3xl md:text-4xl text-center sm:text-left">
                    {activeBrowseService?.label || activeService?.label || (isOpportunityView && isProjectsView ? "All Proposals" : "All Services")}
                  </h3>
                  {!loading && !projectLoading && (
                    <Badge variant="secondary" className="rounded-full bg-primary/10 px-2.5 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[12px] font-bold text-primary hover:bg-primary/20">
                      {(isProjectsView ? projectTotal : total)} result{(isProjectsView ? projectTotal : total) === 1 ? "" : "s"}
                    </Badge>
                  )}
                </div>
              </div>

            </div>

            {!isProjectsView && (subCategoryOptions.length > 0 || toolOptions.length > 0) && (
              <div className="mb-8 flex flex-col gap-4">
                {subCategoryOptions.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2.5">Categories</h4>
                    <div className="flex overflow-x-auto flex-nowrap md:flex-wrap gap-2.5 items-center pb-2 md:pb-0 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                      {subCategoryOptions.map((opt) => {
                        const isActive = selectedSubCategoryIds.includes(opt.id);
                        return (
                          <button
                            key={`category_${opt.id}`}
                            type="button"
                            onClick={() => {
                              setSelectedSubCategoryIds(isActive ? selectedSubCategoryIds.filter(id => id !== opt.id) : [...selectedSubCategoryIds, opt.id]);
                            }}
                            className={cn(
                              "inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-4.5 py-2 text-[13px] font-bold transition-all duration-200 border",
                              isActive
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-slate-200 bg-white/60 text-slate-600 hover:border-primary/30 hover:text-primary dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:text-white"
                            )}
                          >
                            {opt.label || opt.name}
                          </button>
                        );
                      })}
                      {selectedSubCategoryIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedSubCategoryIds([])}
                          className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold text-slate-400 hover:text-primary dark:hover:text-white transition-all duration-200"
                        >
                          <X className="h-3 w-3" />
                          Clear Categories
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {toolOptions.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2.5">Tools</h4>
                    <div className="flex overflow-x-auto flex-nowrap md:flex-wrap gap-2.5 items-center pb-2 md:pb-0 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                      {toolOptions.map((opt) => {
                        const isActive = selectedToolIds.includes(opt.id);
                        return (
                          <button
                            key={`tool_${opt.id}`}
                            type="button"
                            onClick={() => {
                              setSelectedToolIds(isActive ? selectedToolIds.filter(id => id !== opt.id) : [...selectedToolIds, opt.id]);
                            }}
                            className={cn(
                              "inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-4.5 py-2 text-[13px] font-bold transition-all duration-200 border",
                              isActive
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-slate-200 bg-white/60 text-slate-600 hover:border-primary/30 hover:text-primary dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:text-white"
                            )}
                          >
                            {opt.label || opt.name}
                          </button>
                        );
                      })}
                      {selectedToolIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedToolIds([])}
                          className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold text-slate-400 hover:text-primary dark:hover:text-white transition-all duration-200"
                        >
                          <X className="h-3 w-3" />
                          Clear Tools
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Subcategory row - Commented out as requested */}
            {/* {category !== "all" && category !== "crm_erp" && (
              <div className="mb-6">
                <SubcategorySection
                  service={activeBrowseService || activeService}
                  subCategories={subCategoryOptions}
                  tools={toolOptions}
                  selectedSubCategoryIds={selectedSubCategoryIds}
                  selectedToolIds={selectedToolIds}
                  onSelectSubCategory={handleSubCategorySelect}
                  onSelectTool={handleToolSelect}
                  subCategoriesLoading={subCategoriesLoading}
                  toolsLoading={toolsLoading}
                  hideHeadings
                  hideEmptyMessages
                />
              </div>
            )} */}

            {/* Freelancer grid */}
            {shouldRenderFreelancerResults && (
              <AnimatePresence mode="wait">
                {loading ? (
                  <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <div className="grid gap-5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-3">
                      {Array.from({ length: MARKETPLACE_PAGE_SIZE }).map((_, index) => (
                        <Card key={`skeleton-${index}`} className={cn(glassCardClass, "overflow-hidden rounded-[28px]")}>
                          <Skeleton className="h-44 w-full rounded-none" />
                          <CardContent className="space-y-4 p-5">
                            <div className="flex items-center gap-3"><Skeleton className="h-11 w-11 rounded-full" /><div className="space-y-2"><Skeleton className="h-4 w-28" /><Skeleton className="h-3 w-20" /></div></div>
                            <Skeleton className="h-5 w-full" />
                            <Skeleton className="h-4 w-4/5" />
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </motion.div>
                ) : filteredFreelancerData.length === 0 ? (
                  <motion.div
                    key="empty"
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="rounded-[34px] border border-dashed border-border bg-card px-6 py-20 text-center shadow-sm dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_24px_80px_-42px_rgba(2,6,23,0.82)]"
                  >
                    <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground dark:bg-white/[0.06] dark:text-slate-400">
                      <Search className="h-7 w-7" />
                    </div>
                    <h2 className="mt-6 text-2xl font-semibold tracking-tight text-foreground dark:text-white">
                      No freelancers match this filter yet
                    </h2>
                    <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-muted-foreground dark:text-slate-400">
                      Try a broader search or clear the active filters to see more specialists.
                    </p>
                    <Button
                      variant="outline"
                      className="mt-7 rounded-full px-6 py-5 text-sm font-semibold"
                      onClick={resetFilters}
                    >
                      Clear all filters
                    </Button>
                  </motion.div>
                ) : (
                  <motion.div key="grid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                    <div className="grid gap-5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-3">
                      {filteredFreelancerData.map((item) => {
                        const image = item.serviceDetails?.coverImage || item.serviceDetails?.image || null;
                        const rating = Number(item.rating || 0);
                        const hasRating = rating > 0;
                        const delivery = item.serviceDetails?.deliveryTime ? deliveryLabels[item.serviceDetails.deliveryTime] || String(item.serviceDetails.deliveryTime).replace(/_/g, " ") : null;
                        const price = formatPrice(item.serviceDetails?.startingPrice || item.serviceDetails?.minBudget || item.serviceDetails?.price, item.serviceDetails?.averageProjectPriceRange || item.serviceDetails?.priceRange);
                        const itemSkills = Array.from(new Set([
                          ...(Array.isArray(item?.techStack) ? item.techStack : []),
                          ...(Array.isArray(item?.serviceDetails?.techStack) ? item.serviceDetails.techStack : []),
                          ...(Array.isArray(item?.serviceDetails?.skillsAndTechnologies) ? item.serviceDetails.skillsAndTechnologies : []),
                          ...(Array.isArray(item?.serviceDetails?.serviceSpecializations) ? item.serviceDetails.serviceSpecializations : []),
                        ].filter(Boolean))).slice(0, 3);
                        return (
                          <motion.article
                            key={item.id}
                            className="h-full"
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.35, ease: "easeOut" }}
                          >
                            <Link
                              to={`/marketplace/service/${item.id}`}
                              state={{ marketplaceReturnTo: `${location.pathname}${location.search}` }}
                              className="block h-full"
                            >
                              <Card className="group relative flex h-full flex-col rounded-[16px] border border-gray-100 bg-white p-2.5 shadow-[0_2px_15px_-3px_rgba(0,0,0,0.05),0_10px_20px_-2px_rgba(0,0,0,0.04)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_8px_30px_rgb(0,0,0,0.12)] dark:border-white/10 dark:bg-white/[0.04]">

                                {/* ── IMAGE ── */}
                                <div className="relative h-[200px] w-full shrink-0 overflow-hidden rounded-[12px] bg-gray-100 dark:bg-white/[0.02]">
                                  {(() => {
                                    const hasValidImage = isValidImageUrl(image);
                                    const fallbackTitle = item.serviceDetails?.title || item.service || "Professional Service";
                                    return (
                                      <>
                                        <div
                                          className={cn(
                                            "image-fallback-placeholder absolute inset-0 bg-gradient-to-br flex flex-col items-center justify-center p-6 text-center select-none",
                                            getGradient(item.serviceKey || item.id)
                                          )}
                                          style={{ display: hasValidImage ? "none" : "flex" }}
                                        >
                                          <div className="absolute inset-0 bg-black/10 backdrop-blur-[1px]" />
                                          <div className="relative z-10 mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white border border-white/20 shadow-md backdrop-blur-md">
                                            <span className="text-[14px] font-bold tracking-tight">
                                              {String(fallbackTitle || "").slice(0, 2).toUpperCase()}
                                            </span>
                                          </div>
                                          <p className="relative z-10 text-[13px] font-bold leading-snug text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)] line-clamp-2">
                                            {fallbackTitle}
                                          </p>
                                        </div>
                                        {hasValidImage && (
                                          <img
                                            src={image}
                                            alt={fallbackTitle}
                                            loading="lazy"
                                            decoding="async"
                                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                                            onError={(e) => {
                                              e.currentTarget.style.display = "none";
                                              const parent = e.currentTarget.parentElement;
                                              if (parent) {
                                                const fallbackDiv = parent.querySelector(".image-fallback-placeholder");
                                                if (fallbackDiv) {
                                                  fallbackDiv.style.display = "flex";
                                                }
                                              }
                                            }}
                                          />
                                        )}
                                      </>
                                    );
                                  })()}
                                  {/* Heart button — always visible top-right */}
                                  <button
                                    type="button"
                                    onClick={(event) => { event.preventDefault(); if (canUseClientWishlist) toggleFavorite(event, item); }}
                                    aria-label={favorites[item.id] ? "Remove from favorites" : "Add to favorites"}
                                    className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-sm transition hover:bg-gray-50 dark:bg-zinc-800/90 dark:hover:bg-zinc-700"
                                  >
                                    <Heart className={cn("h-4 w-4", favorites[item.id] && canUseClientWishlist ? "fill-rose-500 text-rose-500" : "text-gray-400 dark:text-zinc-400")} />
                                  </button>
                                  {item.isFeatured && (
                                    <div className="absolute bottom-2 left-2">
                                      <Badge className="rounded-full border-none bg-emerald-500/90 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                                        <Sparkles className="mr-1 h-2.5 w-2.5" />Featured
                                      </Badge>
                                    </div>
                                  )}
                                </div>

                                {/* ── BODY ── */}
                                <CardContent className="flex flex-1 flex-col p-2.5 pt-4">

                                  {/* Row 1: Avatar + Name */}
                                  <div className="mb-3 flex items-center gap-2">
                                    {item.freelancer?.avatar ? (
                                      <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 overflow-hidden">
                                        <div className="avatar-fallback absolute inset-0 flex items-center justify-center text-[10px] font-semibold text-slate-700" style={{ display: 'none' }}>
                                          {getInitials(item.freelancer?.fullName)}
                                        </div>
                                        <img
                                          src={item.freelancer.avatar}
                                          alt={item.freelancer.fullName || "Freelancer"}
                                          loading="lazy"
                                          decoding="async"
                                          className="relative z-10 h-full w-full object-cover"
                                          onError={(e) => {
                                            e.currentTarget.style.display = "none";
                                            const parent = e.currentTarget.parentElement;
                                            if (parent) {
                                              const fallback = parent.querySelector(".avatar-fallback");
                                              if (fallback) fallback.style.display = "flex";
                                            }
                                          }}
                                        />
                                      </div>
                                    ) : (
                                      <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-semibold text-slate-700 border border-slate-200">
                                        {getInitials(item.freelancer?.fullName)}
                                      </div>
                                    )}
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <span className="truncate text-[14px] font-medium text-slate-800 dark:text-white">{item.freelancer?.fullName || "Anonymous"}</span>
                                      {parseBooleanFlag(item.freelancer?.isVerified) && <BadgeCheck className="h-4 w-4 shrink-0 fill-[#F97316] text-white keep-white verified-badge-custom" />}
                                    </div>
                                  </div>

                                  {/* Row 2: Service title — always 2 lines height */}
                                  <h3 className="mb-3 line-clamp-2 min-h-[44px] text-[16px] font-bold leading-snug text-slate-900 dark:text-white">
                                    {item.service || "Untitled service"}
                                  </h3>



                                  {/* Row 3: Rating (left) | Delivery time (right) */}
                                  <div className="mt-auto flex items-center justify-between pb-3">
                                    {/* Star rating */}
                                    <div className="flex items-center gap-1.5">
                                      {hasRating ? (
                                        <>
                                          <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                                          <span className="text-[13px] font-bold text-slate-800 dark:text-gray-200">{rating.toFixed(1)}</span>
                                          <span className="text-[12px] text-slate-500 dark:text-gray-400">({item.reviewCount || 0})</span>
                                        </>
                                      ) : (
                                        <>
                                          <Star className="h-4 w-4 text-slate-400" strokeWidth={1.5} />
                                          <span className="text-[13px] text-slate-500 dark:text-gray-400">No reviews yet</span>
                                        </>
                                      )}
                                    </div>
                                    {/* Delivery time */}
                                    <div className="flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-gray-400">
                                      <Clock className="h-4 w-4 text-slate-400" strokeWidth={1.5} />
                                      {delivery || "Flexible"}
                                    </div>
                                  </div>

                                  {/* Row 4: STARTING AT + price (left) | View button (right) */}
                                  <div className="flex items-center justify-between border-t border-gray-100 pt-3 dark:border-white/10">
                                    <div>
                                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mb-0.5">Starting at</p>
                                      <p className="text-[18px] font-extrabold text-slate-900 dark:text-white">{price}</p>
                                    </div>
                                    <span className="inline-flex items-center rounded-md bg-primary dark:bg-primary px-4 py-2 text-[13px] font-semibold !text-white dark:!text-black shadow-sm transition hover:bg-primary/90">
                                      View Service
                                    </span>
                                  </div>

                                </CardContent>
                              </Card>
                            </Link>
                          </motion.article>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            )}

          {isProjectsView ? (
            <AnimatePresence mode="wait">
              {projectLoading ? (
                <motion.div key="projects-loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-5">
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: MARKETPLACE_PAGE_SIZE }).map((_, index) => (
                      <Card key={`project-skeleton-${index}`} className={cn(glassCardClass, "overflow-hidden rounded-[28px]")}>
                        <Skeleton className="h-44 w-full rounded-none" />
                        <CardContent className="space-y-4 p-5">
                          <Skeleton className="h-4 w-3/5" />
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-4 w-5/6" />
                          <Skeleton className="h-4 w-full" />
                          <Skeleton className="h-10 w-full rounded-full" />
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </motion.div>
              ) : canViewProjectsMarketplace && projectAccessError ? (
                <motion.div key="projects-access-error" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="rounded-[34px] border border-dashed border-white/10 bg-white/[0.04] dark-card px-6 py-16 text-center shadow-[0_24px_80px_-42px_rgba(2,6,23,0.82)]">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white/[0.06] text-slate-400"><X className="h-7 w-7" /></div>
                  <h2 className="mt-6 text-2xl font-semibold tracking-tight text-white">Projects marketplace unavailable</h2>
                  <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-slate-400">{projectAccessError}</p>
                </motion.div>
              ) : projectData.length === 0 ? (
                <motion.div key="projects-empty" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="rounded-[34px] border border-dashed border-white/10 bg-white/[0.04] dark-card px-6 py-20 text-center shadow-[0_24px_80px_-42px_rgba(2,6,23,0.82)]">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white/[0.06] text-slate-400"><Search className="h-7 w-7" /></div>
                  <h2 className="mt-6 text-2xl font-semibold tracking-tight text-white">No live projects match this filter yet</h2>
                  <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-slate-400">Try broadening service or budget filters to view more client opportunities.</p>
                  <Button variant="outline" className="mt-7 rounded-full border-white/10 bg-white/[0.04] px-6 py-5 text-sm font-semibold text-white keep-white hover:bg-white/[0.08]" onClick={resetFilters}>Clear all filters</Button>
                </motion.div>
              ) : (
                <motion.div key="projects-grid" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-5">
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {projectData.map((item) => (
                      <MarketplaceProjectCard key={item.id} item={item} onViewDetails={setSelectedProjectDetail} onAcceptProject={setAcceptProjectConfirm} />
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          ) : null}
          
            {/* Pagination Controls */}
            {activeTotalPages > 1 && (
              <div className="mt-12 flex justify-center pb-8">
                <Pagination>
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious 
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        className={cn(page <= 1 && "pointer-events-none opacity-50 cursor-not-allowed")}
                        aria-disabled={page <= 1}
                      />
                    </PaginationItem>
                    
                    {Array.from({ length: activeTotalPages }).map((_, i) => {
                      const pageNum = i + 1;
                      if (
                        pageNum === 1 ||
                        pageNum === activeTotalPages ||
                        (pageNum >= page - 1 && pageNum <= page + 1)
                      ) {
                        return (
                          <PaginationItem key={pageNum}>
                            <PaginationLink
                              isActive={page === pageNum}
                              onClick={() => {
                                setPage(pageNum);
                                document.getElementById("specialists-section")?.scrollIntoView({ behavior: "smooth" });
                              }}
                            >
                              {pageNum}
                            </PaginationLink>
                          </PaginationItem>
                        );
                      }
                      
                      if (pageNum === page - 2 || pageNum === page + 2) {
                        return (
                          <PaginationItem key={pageNum}>
                            <PaginationEllipsis />
                          </PaginationItem>
                        );
                      }
                      
                      return null;
                    })}

                    <PaginationItem>
                      <PaginationNext 
                        onClick={() => setPage(p => Math.min(activeTotalPages, p + 1))}
                        className={cn(page >= activeTotalPages && "pointer-events-none opacity-50 cursor-not-allowed")}
                        aria-disabled={page >= activeTotalPages}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            )}

          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Static Sections: projects showcase, why-catalance, FAQ, CTA ── */}
      {category === "all" && (
        <div className="relative z-20 mx-auto mt-4 flex w-full max-w-[1280px] flex-col gap-8 px-4 pb-16 sm:gap-10 sm:px-6 lg:px-8">
        {/* Process Video Section */}
        <div className="w-full">
          <ProcessVideo />
        </div>

        {/* Hire with Confidence Section */}
        <section className="relative space-y-8 lg:space-y-10 pt-2 pb-12 lg:py-12">
          {/* Section Header */}
          <div className="space-y-4 text-center">
            <Badge className="rounded-full border border-border bg-card shadow-sm px-4 py-1.5 text-[11px] font-bold text-foreground dark:bg-white/[0.03] dark:text-white">
              Hire with Confidence
            </Badge>
            <h2 className="text-4xl font-weight-[500] tracking-tight text-foreground dark:text-white sm:text-5xl lg:text-[56px] leading-[1.1]">
              The Right Freelancer<br />
              for Every Business Goal
            </h2>
          </div>

          {/* Interactive Tabs */}
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:gap-3 px-4 sm:px-0 w-full max-w-md mx-auto sm:max-w-none">
            {hireWithConfidenceTabs.map((tab) => {
              const isActive = activeHireTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveHireTab(tab.id)}
                  className={cn(
                    "flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2 sm:px-5 py-2.5 sm:py-3 text-[11px] sm:text-sm font-semibold transition-all duration-300 shadow-sm w-full sm:w-auto",
                    isActive
                      ? "bg-primary !text-white dark:!text-primary-foreground border border-transparent scale-[1.02] sm:scale-105"
                      : "bg-card text-muted-foreground border border-border hover:bg-muted/50 dark:bg-white/[0.03] dark:border-white/10 dark:hover:bg-white/[0.05]"
                  )}
                >
                  <tab.icon className={cn("h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0", isActive && "!text-white dark:!text-primary-foreground")} />
                  <span className={cn("truncate", isActive && "keep-white")}>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Dynamic Image & Overlay Card */}
          <div className="relative mx-auto mt-8 aspect-video w-full max-w-4xl overflow-hidden rounded-[32px] border border-border shadow-2xl dark:border-white/10">
            {hireWithConfidenceTabs.map((tab) => (
              <div
                key={`img-${tab.id}`}
                className={cn(
                  "absolute inset-0 transition-opacity duration-500 ease-in-out",
                  activeHireTab === tab.id ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"
                )}
              >
                <img
                  src={tab.image}
                  alt={tab.label}
                  className="h-full w-full object-cover"
                />
                
                {/* Glassmorphic Overlay Card (Hidden on mobile to prevent blocking) */}
                <div className="absolute bottom-6 right-6 hidden sm:block max-w-[390px] rounded-[10px] bg-black/40 p-6 backdrop-blur-md shadow-2xl">
                  <p className="text-[15px] font-medium leading-relaxed !text-white">
                    {tab.title}
                  </p>
                  <div className="mt-6 flex items-end gap-2.5">
                    <span className="text-4xl font-bold tracking-tight !text-white leading-none">
                      {tab.stat}
                    </span>
                    <span 
                      className={cn(
                        "text-[13px] font-semibold !text-white/90 mb-1 transition-all duration-700 delay-100 ease-out transform",
                        activeHireTab === tab.id ? "translate-x-0 opacity-100" : "translate-x-8 opacity-0"
                      )}
                    >
                      {tab.statLabel}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-10 lg:items-start">
          <div className="space-y-6 lg:sticky lg:top-24">
            <Badge className="inline-flex items-center gap-2 rounded-xl border border-border bg-card/40 px-4 py-2 text-xs font-medium text-muted-foreground dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              FAQ
            </Badge>
            <div className="space-y-4">
              <h2 className="text-4xl font-semibold leading-tight tracking-[-0.03em] text-foreground dark:text-white sm:text-5xl">
                Frequently
                <br />
                <span className="text-muted-foreground dark:text-slate-400">Asked Questions</span>
              </h2>
              <p className="max-w-md text-base leading-relaxed sm:leading-8 text-muted-foreground dark:text-slate-400">
                The marketplace is meant to reduce uncertainty early. These are the signals most teams look for before moving deeper into a service.
              </p>
            </div>
          </div>
          <div className="space-y-4">
            {faqs.map(([question, answer]) => {
              const isOpen = Boolean(openFaqItems[question]);
              return (
                <div
                  key={question}
                  className={cn(
                    "rounded-[20px] sm:rounded-[24px] border transition-all duration-300",
                    isOpen
                      ? "border-primary/30 bg-card shadow-lg dark:border-white/15 dark:bg-black/45"
                      : "border-border bg-card/40 hover:border-primary/20 hover:bg-card/60 dark:border-white/10 dark:bg-black/20"
                  )}
                >
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-4 px-5 py-5 sm:px-7 sm:py-6 text-left"
                    onClick={() => toggleFaqItem(question)}
                    aria-expanded={isOpen}
                  >
                    <span className="text-[17px] sm:text-xl font-medium leading-tight sm:leading-tight text-foreground dark:text-white">{question}</span>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center text-foreground dark:text-white/90">
                      {isOpen ? <X className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        key={`${question}-content`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="px-5 pb-5 sm:px-7 sm:pb-7">
                          <p className="max-w-3xl text-[15px] sm:text-[18px] leading-relaxed sm:leading-8 text-muted-foreground dark:text-slate-400">{answer}</p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </section>

        <section className="relative overflow-hidden bg-[#F9F5EE] dark:bg-background min-h-[500px] w-full rounded-[10px] mb-12">
          <div className="relative z-10 flex flex-col items-center pt-24 text-center px-4 pointer-events-none">
            <Badge variant="outline" className="rounded-full bg-primary/10 dark:bg-primary/10 px-6 py-2.5 text-sm md:text-base font-bold uppercase tracking-[0.2em] text-primary dark:text-primary shadow-none border border-primary/20">
              SERVICES WE SERVE
            </Badge>
            <h2 className="mt-6 max-w-4xl text-3xl sm:text-4xl md:text-5xl font-medium tracking-tight text-[#2B2B2B] dark:text-white leading-[1.15]">
              Service-Specific Expertise to<br />Drive Your Success
            </h2>
          </div>

          <Gravity gravity={{ x: 0, y: 1 }} grabCursor={true} className="absolute inset-0 z-20 pointer-events-auto">
            {[
              { text: "Web Development", color: "bg-[#3B66FF] keep-white text-white", x: "15%", y: "15%", angle: 12 },
              { text: "Graphics Design", color: "bg-[#71C7A5] keep-white text-white", x: "30%", y: "25%", angle: -10 },
              { text: "UI/UX Design", color: "bg-[#F8CC72] keep-white text-white", x: "45%", y: "10%", angle: 5 },
              { text: "Customer Support", color: "bg-[#679CE0] keep-white text-white", x: "60%", y: "30%", angle: -8 },
              { text: "Content & Writing", color: "bg-[#FF6A39] keep-white text-white", x: "35%", y: "10%", angle: 20 },
              { text: "SEO", color: "bg-[#FCA17B] keep-white text-white", x: "55%", y: "20%", angle: -15 },
              { text: "Software Development", color: "bg-[#3B54D5] keep-white text-white", x: "75%", y: "15%", angle: 18 },
              { text: "Voice Agent", color: "bg-[#FFA8AF] keep-white text-white", x: "85%", y: "30%", angle: -5 },
            ].map((service, idx) => (
              <MatterBody
                key={idx}
                x={service.x}
                y={service.y}
                angle={service.angle}
                isDraggable={true}
                matterBodyOptions={{ friction: 0.1, restitution: 0.3, density: 0.001 }}
              >
                <div className={cn("px-5 py-2.5 sm:px-10 sm:py-5 rounded-[40px] text-sm sm:text-xl font-medium shadow-md cursor-grab active:cursor-grabbing", service.color)}>
                  {service.text}
                </div>
              </MatterBody>
            ))}
          </Gravity>
        </section>
      </div>
      )}

      <Dialog
        open={Boolean(selectedProjectDetail)}
        onOpenChange={(open) => {
          if (!open) setSelectedProjectDetail(null);
        }}
      >
        <DialogContent aria-describedby={undefined} className="w-[94vw] max-w-[840px] rounded-[22px] sm:rounded-[28px] border border-border bg-card p-0 shadow-2xl sm:w-[840px] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh]">
          {selectedProjectDetail && (
            <>
              {/* Header */}
              <div className="flex items-center justify-between border-b border-border px-4 py-3.5 sm:px-8 sm:py-5 shrink-0 bg-background/80 backdrop-blur-md">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0 pr-2">
                  <DialogTitle className="text-base sm:text-xl font-bold tracking-tight text-foreground truncate max-w-[160px] sm:max-w-[380px]">
                    {selectedProjectDetail.title || "Untitled project"}
                  </DialogTitle>
                  {selectedProjectDetail.proposalStatus === "REJECTED" ? (
                    <div className="inline-flex shrink-0 items-center justify-center rounded-full px-2 sm:px-2.5 py-0.5 sm:py-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-red-500/10 text-red-600 dark:bg-red-500/20 dark:text-red-400">
                      Rejected
                    </div>
                  ) : (
                    <div className="inline-flex shrink-0 items-center justify-center rounded-full px-2 sm:px-2.5 py-0.5 sm:py-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-[#FFF0EA] text-[#FF6A39] dark:bg-primary/10 dark:text-primary">
                      {selectedProjectDetail.hasSubmittedProposal ? "Applied" : "Open"}
                    </div>
                  )}
                </div>
                
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wider mr-6 sm:mr-7">
                    {formatProjectDate(selectedProjectDetail.postedAt || selectedProjectDetail.createdAt)}
                  </span>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-6 sm:space-y-8 no-scrollbar bg-card">
                
                {/* 01 SUMMARY */}
                <section>
                  <div className="mb-3.5 sm:mb-4">
                    <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.2em] text-foreground/80 mb-0.5 sm:mb-1">01 Project Summary</p>
                    <h4 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">Start with the essentials</h4>
                    <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 sm:mt-1 leading-relaxed">Review the project details, service, and what you earn before diving into the full scope.</p>
                  </div>
                  
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                    <div className="rounded-[14px] sm:rounded-[16px] border border-border/60 bg-background p-3 sm:p-4 flex flex-col justify-center min-w-0">
                      <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">Project Title</p>
                      <p className="text-xs sm:text-sm font-semibold text-foreground break-words line-clamp-2 leading-snug">{selectedProjectDetail.title || "Untitled"}</p>
                    </div>
                    <div className="rounded-[14px] sm:rounded-[16px] border border-border/60 bg-background p-3 sm:p-4 flex flex-col justify-center min-w-0">
                      {/* round 4 (C1): experts see the business name until hired, never the client's own name */}
                      <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">Business</p>
                      <p className="text-xs sm:text-sm font-semibold text-foreground break-words line-clamp-2 leading-snug">{selectedProjectDetail.companyName || selectedProjectDetail.clientName || "Catalance client"}</p>
                    </div>
                    <div className="rounded-[14px] sm:rounded-[16px] border border-border/60 bg-background p-3 sm:p-4 flex flex-col justify-center min-w-0">
                      <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">Service Type</p>
                      <p className="text-xs sm:text-sm font-semibold text-foreground break-words line-clamp-2 leading-snug">{selectedProjectDetail.serviceName || "General"}</p>
                    </div>
                    <div className="rounded-[14px] sm:rounded-[16px] border border-border/60 bg-background p-3 sm:p-4 flex flex-col justify-center min-w-0">
                      <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">You earn</p>
                      <p className="text-xs sm:text-sm font-semibold text-foreground break-words line-clamp-2 leading-snug">{formatProjectBudget(selectedProjectDetail)}</p>
                    </div>
                  </div>
                </section>

                {/* 02 SCOPE */}
                <section>
                  <div className="mb-3.5 sm:mb-4">
                    <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.2em] text-foreground/80 mb-0.5 sm:mb-1">02 Project Scope & Details</p>
                    <h4 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">What the project includes</h4>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.45fr)_minmax(260px,0.95fr)] gap-4 sm:gap-5">
                    {/* Left Column: Parsed Sections */}
                    <div className="flex flex-col gap-3.5 sm:gap-4">
                      {(() => {
                        const parsedContent = parseProposalContent(selectedProjectDetail.description || selectedProjectDetail.content || selectedProjectDetail.summary || "");
                        return parsedContent?.sections?.map((section) => (
                          <div key={section.key} className="rounded-[16px] sm:rounded-[20px] border border-border/60 bg-background p-4 sm:p-6">
                            <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.15em] text-foreground/80 mb-2.5 sm:mb-3">{section.title}</p>
                            
                            <div className="space-y-3">
                              {section.lines.length > 0 && (
                                <div className="space-y-2">
                                  {section.lines.map((line, index) => (
                                    <p key={`${section.key}-line-${index}`} className="text-xs sm:text-[13px] leading-relaxed text-muted-foreground whitespace-pre-wrap">
                                      {line}
                                    </p>
                                  ))}
                                </div>
                              )}
                              
                              {section.list.length > 0 && (
                                <ul className="flex flex-col gap-2 mt-2.5 sm:mt-3">
                                  {section.list.map((item, index) => (
                                    <li key={`${section.key}-list-${index}`} className="flex items-start gap-2 text-xs sm:text-[13px] text-muted-foreground">
                                      <div className="h-1.5 w-1.5 rounded-full bg-[#FF6A39] shrink-0 mt-[5px]" />
                                      <span className="leading-relaxed">{item}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        ));
                      })()}
                      
                      {/* Fallback if no sections parsed */}
                      {(!parseProposalContent(selectedProjectDetail.description || selectedProjectDetail.content || selectedProjectDetail.summary || "")?.sections?.length) && (
                        <div className="rounded-[16px] sm:rounded-[20px] border border-border/60 bg-background p-4 sm:p-6">
                           <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.15em] text-foreground/80 mb-2.5 sm:mb-3">Project Overview</p>
                           <div className="text-xs sm:text-[13px] leading-relaxed text-muted-foreground whitespace-pre-wrap">
                             {selectedProjectDetail.description || selectedProjectDetail.content || selectedProjectDetail.summary || "No description provided."}
                           </div>
                        </div>
                      )}
                    </div>

                    {/* Right Column: Project Details box */}
                    <div className="flex flex-col gap-4 h-fit md:sticky md:top-0">
                      <div className="rounded-[16px] sm:rounded-[20px] border border-border/60 bg-background p-4 sm:p-6 flex flex-col gap-4 sm:gap-5">
                        <div>
                          <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.15em] text-foreground/80 mb-1">Project Details</p>
                          <p className="text-xs text-muted-foreground leading-relaxed">Keep track of the delivery window and proposal state.</p>
                        </div>
                        <div className="space-y-3 sm:space-y-4 pt-3.5 sm:pt-4 border-t border-border/40">
                          <div>
                            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground mb-0.5 sm:mb-1">Current Status</p>
                            <p className="text-xs sm:text-sm font-semibold text-foreground">
                              {selectedProjectDetail.proposalStatus === "REJECTED"
                                ? "Rejected"
                                : selectedProjectDetail.hasSubmittedProposal
                                ? "Applied"
                                : "Open"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground mb-0.5 sm:mb-1">Launch Timeline</p>
                            <p className="text-xs sm:text-sm font-semibold text-foreground">{selectedProjectDetail.timeline || selectedProjectDetail.duration || "Asap"}</p>
                          </div>
                          <div>
                            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground mb-0.5 sm:mb-1">Last Updated</p>
                            <p className="text-xs sm:text-sm font-semibold text-foreground">{formatProjectDate(selectedProjectDetail.postedAt || selectedProjectDetail.createdAt)}</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
              
              {/* Footer */}
              <div className="border-t border-border p-3 sm:p-4 px-4 sm:px-6 bg-background/90 backdrop-blur-md flex items-center justify-between sm:justify-end gap-2.5 sm:gap-3 shrink-0">
                <Button variant="ghost" className="h-10 rounded-full px-4 sm:px-5 hover:bg-muted text-xs sm:text-sm font-semibold flex-1 sm:flex-initial" onClick={() => setSelectedProjectDetail(null)}>
                  Close
                </Button>
                {resolveProjectCardCta(selectedProjectDetail).to ? (
                  <Link
                    to={resolveProjectCardCta(selectedProjectDetail).to}
                    className="flex h-10 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-full bg-[var(--primary)] px-4 sm:px-6 text-xs sm:text-sm font-bold !text-white transition-colors hover:bg-primary/90 shadow-sm"
                  >
                    <Send className="size-3.5 sm:size-4 !text-white" />
                    <span className="!text-white">{resolveProjectCardCta(selectedProjectDetail).label}</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAcceptProjectConfirm(selectedProjectDetail)}
                    className="flex h-10 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-full bg-[var(--primary)] px-4 sm:px-6 text-xs sm:text-sm font-bold !text-white transition-colors hover:bg-primary/90 shadow-sm cursor-pointer"
                  >
                    <Check className="size-3.5 sm:size-4 !text-white" />
                    <span className="!text-white">{resolveProjectCardCta(selectedProjectDetail).label}</span>
                  </button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(acceptProjectConfirm)} onOpenChange={(open) => !open && setAcceptProjectConfirm(null)}>
        <AlertDialogContent className="rounded-[24px]">
          <AlertDialogHeader>
            <AlertDialogTitle>Accept this project?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to accept <strong>{acceptProjectConfirm?.title}</strong>? Once accepted, the project will be created and added to your active workspace.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4">
            <AlertDialogCancel className="rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmAcceptProject} className="rounded-xl bg-primary text-primary-foreground hover:bg-primary/90">
              Confirm Accept
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default Marketplace;
