"use client";

import React, { useEffect, useMemo, useState, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import ChevronUp from "lucide-react/dist/esm/icons/chevron-up";
import Clock from "lucide-react/dist/esm/icons/clock";
import FileText from "lucide-react/dist/esm/icons/file-text";
import XCircle from "lucide-react/dist/esm/icons/x-circle";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";
import Layers3 from "lucide-react/dist/esm/icons/layers-3";
import UserRound from "lucide-react/dist/esm/icons/user-round";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ProposalMetric,
  ProposalSectionCard,
  ProposalStructuredList,
  ProposalSummaryItem,
} from "@/components/client/client-proposal/ProposalShared.jsx";
import {
  parseProposalContent,
  PROPOSAL_META_FIELDS,
  statusColors,
  statusLabels,
} from "@/components/client/client-proposal/proposal-utils.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FreelancerTopBar } from "@/components/features/freelancer/FreelancerTopBar";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { useNotifications } from "@/shared/context/NotificationContext";
import {
  formatINR,
  getFreelancerVisibleBudgetValue,
} from "@/shared/lib/currency";
import { cn } from "@/shared/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselPrevious,
  CarouselNext,
} from "@/components/ui/carousel";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

// --- Helper Components & Functions ---
const REJECTION_REASON_OPTIONS = [
  { value: "budget_not_fit", label: "Budget does not fit the project scope" },
  { value: "timeline_unrealistic", label: "Timeline is not realistic" },
  { value: "scope_unclear", label: "Project requirements are unclear" },
  { value: "skill_mismatch", label: "Project is outside my current expertise" },
  { value: "workload_capacity", label: "I do not have capacity right now" },
  { value: "custom", label: "Other (write a custom reason)" },
];

const CUSTOM_REJECTION_REASON_KEY = "custom";
const GENERIC_PROPOSAL_CATEGORIES = new Set(["project", "general"]);
const freelancerProposalPanelClassName =
  "rounded-[28px] border border-white/[0.06] bg-card";
const freelancerProposalMetricBlockClassName =
  "min-w-0 rounded-[14px] border border-white/[0.06] bg-card p-3 sm:p-3.5";
const freelancerProposalStatusClasses = {
  pending: "border-primary/35 bg-transparent text-primary",
  received: "border-primary/35 bg-transparent text-primary",
  accepted: "border-emerald-500/30 bg-transparent text-emerald-300",
  rejected: "border-destructive/30 bg-transparent text-destructive",
  awarded: "border-border bg-transparent text-muted-foreground",
};
const proposalDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const getFirstNonEmptyText = (...values) => {
  for (const value of values.flat()) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }

  return "";
};

const toDisplayTitleCase = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/(^|[\s/-])([a-z])/g, (match, prefix, char) => `${prefix}${char.toUpperCase()}`);

const resolveProposalBusinessName = (proposal = {}) =>
  getFirstNonEmptyText(
    proposal?.project?.businessName,
    proposal?.project?.companyName,
    proposal?.project?.brandName,
    proposal?.project?.owner?.companyName,
    proposal?.project?.owner?.businessName,
    proposal?.project?.owner?.brandName,
    proposal?.businessName,
    proposal?.companyName,
    proposal?.brandName,
  );

const resolveProposalServiceType = (proposal = {}) =>
  getFirstNonEmptyText(
    proposal?.project?.serviceType,
    proposal?.project?.service,
    proposal?.project?.serviceName,
    proposal?.project?.serviceKey,
    proposal?.project?.category,
    proposal?.serviceType,
    proposal?.service,
    proposal?.serviceName,
    proposal?.serviceKey,
    proposal?.category,
    proposal?.project?.sourceTitle,
    proposal?.project?.templateTitle,
  );

/**
 * Extracts key details (Budget, Timeline) from the proposal text content.
 * This ensures consistency between the card view and the details dialog.
 */
const extractProposalDetails = (content = "", budgetNum = null, directTimeline = "", budgetIsPay = false) => {
  let budget = "Not specified";
  let timeline = "Not specified";

  // Round 4 (C1): only the expert's own pay from the server (freelancerPay / amount). The brief's
  // "Budget" line is the client's money: it is never read here (and never halved into a share).
  void budgetIsPay;
  const visibleBudget = budgetNum ? getFreelancerVisibleBudgetValue(budgetNum) : null;
  if (visibleBudget) budget = formatINR(visibleBudget);

  const normalizeTimeline = (value) => {
    const text = String(value || "").trim();
    const duration = text.match(/\b\d+\s*(?:day|days|week|weeks|month|months)\b/i);
    if (duration) return duration[0];
    return /^(asap|ongoing|to be finalized)$/i.test(text) ? text : "";
  };

  // Prefer the structured project timeline. Text content is only a fallback.
  timeline = normalizeTimeline(directTimeline);
  if (!timeline) {
    const timelineMatch = content.match(
      /(?:^|[\r\n])\s*(?:launch\s+timeline|delivery(?:\s+(?:timeline|duration))?|timeline|duration)\s*[:\-]\s*([^\r\n]+)/i,
    );
    timeline = normalizeTimeline(timelineMatch?.[1]);
  }

  return { budget, timeline: timeline || "Not specified" };
};

/**
 * Renders proposal content with basic markdown-like formatting.
 * - Lines starting with '## ' become bold headers.
 * - Lines starting with '- ' become bullet points.
 */
const ProposalContentRenderer = ({ content }) => {
  if (!content)
    return <p className="text-muted-foreground">No content provided.</p>;

  // Split content by newline to process each line
  const lines = content.split("\n");

  return (
    <div className="space-y-1 text-sm text-foreground leading-relaxed">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("## ")) {
          return (
            <h4 key={index} className="font-bold text-base mt-4 mb-2">
              {trimmed.replace(/^##\s+/, "")}
            </h4>
          );
        }
        if (trimmed.startsWith("- ")) {
          return (
            <div key={index} className="flex gap-2 ml-2">
              <span className="text-primary mt-1.5">•</span>
              <span>{trimmed.replace(/^- \s*/, "")}</span>
            </div>
          );
        }
        // Empty lines
        if (!trimmed) {
          return <br key={index} />;
        }
        // Regular paragraph text
        return <p key={index}>{line}</p>;
      })}
    </div>
  );
};

// Start of Main Component Helpers

const statusConfig = {
  pending: {
    label: "Pending",
    icon: Clock,
    className:
      "bg-primary/10/15 text-primary border-primary/20 dark:text-primary dark:border-primary/20/30",
    dotColor: "bg-primary/10",
  },
  received: {
    label: "Received",
    icon: FileText,
    className:
      "bg-blue-500/15 text-blue-700 border-blue-200 dark:text-blue-400 dark:border-blue-500/30",
    dotColor: "bg-blue-500",
  },
  accepted: {
    label: "Active",
    icon: CheckCircle2,
    className:
      "bg-emerald-500/15 text-emerald-700 border-emerald-200 dark:text-emerald-400 dark:border-emerald-500/30",
    dotColor: "bg-emerald-500",
  },
  rejected: {
    label: "Rejected",
    icon: XCircle,
    className:
      "bg-red-500/15 text-red-700 border-red-200 dark:text-red-400 dark:border-red-500/30",
    dotColor: "bg-red-500",
  },
  awarded: {
    label: "Awarded to Another",
    icon: XCircle,
    className:
      "bg-gray-500/15 text-gray-700 border-gray-200 dark:text-gray-400 dark:border-gray-500/30",
    dotColor: "bg-gray-500",
  },
};

const normalizeProposalStatus = (status = "") => {
  switch (String(status).toUpperCase()) {
    case "DRAFT":
      return "draft";
    case "OPEN":
      return "open";
    case "PAUSED":
      return "paused";
    case "CLOSED":
      return "closed";
    case "ACCEPTED":
      return "accepted";
    case "REJECTED":
    case "DECLINED":
      return "rejected";
    case "PENDING":
      return "pending";
    case "SENT":
    case "QUOTED": // quote sent, waiting for the client to hire
      return "sent";
    case "ACTIVE":
    case "IN_PROGRESS":
    case "ONGOING":
    case "IN_REVIEW":
      return "active";
    default:
      return "pending";
  }
};

const formatProposalSubmittedDate = (value) => {
  if (!value) return "";

  const parsedDate = new Date(value);
  if (Number.isNaN(parsedDate.getTime())) return "";

  return proposalDateFormatter.format(parsedDate);
};

// Round 4 (C1): the expert's view of the proposal facts: no "Client Name" (until hired the expert sees
// the business name only) and the amount is "You earn" (the expert's own pay, never the client's budget).
const EXPERT_PROPOSAL_META_FIELDS = PROPOSAL_META_FIELDS.filter((field) => field.key !== "clientName").map((field) =>
  field.key === "budget" ? { ...field, label: "You earn" } : field,
);

const mapApiProposal = (proposal = {}) => {
  const isHired = String(proposal.status || "").toUpperCase() === "ACCEPTED";
  // Before hire the server sends only the business name in the owner's name fields (clientHidden).
  const businessLabel = resolveProposalBusinessName(proposal);
  const clientName =
    (!isHired && (proposal.project?.owner?.businessName || businessLabel)) ||
    proposal.project?.owner?.fullName ||
    proposal.client?.fullName ||
    proposal.clientName ||
    proposal.senderName ||
    "Client";

  const clientAvatar =
    proposal.project?.owner?.avatar ||
    proposal.client?.avatar ||
    proposal.senderAvatar ||
    null;

  return {
    id: proposal.id,
    title: proposal.project?.title || proposal.title || "Proposal",
    businessName: resolveProposalBusinessName(proposal),
    serviceType: resolveProposalServiceType(proposal),
    category: proposal.project?.description
      ? "Project"
      : proposal.category || "General",
    status: normalizeProposalStatus(proposal.status || "PENDING"),
    clientName: clientName,
    clientAvatar: clientAvatar,
    recipientId: proposal.ownerId || "CLIENT", // Owner is client
    projectId: proposal.project?.id || null,
    submittedDate: formatProposalSubmittedDate(proposal.createdAt),
    proposalId: proposal.id
      ? `PRP-${proposal.id.slice(0, 6).toUpperCase()}`
      : `PRP-${Math.floor(Math.random() * 9000 + 1000)}`,
    budget: proposal.freelancerPay ?? proposal.amount ?? proposal.budget ?? null,
    budgetIsPay: proposal.freelancerPay !== undefined && proposal.freelancerPay !== null,
    timeline: getFirstNonEmptyText(
      proposal.project?.timeline,
      proposal.project?.duration,
      proposal.timeline,
      proposal.duration,
    ),
    rejectionReason: String(proposal.rejectionReason || "").trim(),
    coverLetter: proposal.coverLetter || "",
    content:
      proposal.content ||
      proposal.description ||
      proposal.summary ||
      proposal.project?.description ||
      "",
  };
};

const parseProposalString = (text) => {
  if (!text) return null;

  const result = {
    clientName: "",
    businessName: "",
    serviceType: "",
    projectOverview: "",
    objectives: [],
    deliverables: [],
    techStack: {
      frontend: "",
      backend: "",
      database: "",
      hosting: "",
    }
  };

  const extractMatch = (regex) => {
    const match = text.match(regex);
    return match ? match[1].trim() : "";
  };

  result.clientName = extractMatch(/Client Name:\s*(.*?)(?=\s*Business Name:|\s*$)/i);
  result.businessName = extractMatch(/Business Name:\s*(.*?)(?=\s*Service Type:|\s*$)/i);
  result.serviceType = extractMatch(/Service Type:\s*(.*?)(?=\s*Project Overview:|\s*$)/i);
  
  result.projectOverview = extractMatch(/Project Overview:\s*(.*?)(?=\s*Primary Objectives:|\s*Features\/Deliverables Included:|\s*$)/is);
  
  const objectivesText = extractMatch(/Primary Objectives:\s*(.*?)(?=\s*Features\/Deliverables Included:|\s*$)/is);
  if (objectivesText) {
    result.objectives = objectivesText.split(/[-*•\n]+/).map(s => s.trim()).filter(s => s.length > 0);
  }

  const deliverablesText = extractMatch(/Features\/Deliverables Included:\s*(.*?)(?=\s*Website Type:|\s*Design Style:|\s*Website Build Type:|\s*$)/is);
  if (deliverablesText) {
    result.deliverables = deliverablesText.split(/[-*•\n]+/).map(s => s.trim()).filter(s => s.length > 0);
  }

  result.techStack.frontend = extractMatch(/Frontend Framework:\s*(.*?)(?=\s*Backend Technology:|\s*$)/i) || extractMatch(/Frontend:\s*(.*?)(?=\s*Backend:|\s*$)/i);
  result.techStack.backend = extractMatch(/Backend Technology:\s*(.*?)(?=\s*Database:|\s*$)/i) || extractMatch(/Backend:\s*(.*?)(?=\s*Database:|\s*$)/i);
  result.techStack.database = extractMatch(/Database:\s*(.*?)(?=\s*Database:|\s*$)/i);
  result.techStack.hosting = extractMatch(/Hosting:\s*(.*?)(?=\s*Page Count:|\s*Launch Timeline:|\s*$)/i);

  if (!result.projectOverview && result.objectives.length === 0 && result.deliverables.length === 0) {
    return null;
  }

  return result;
};

const ProposalRowCard = ({
  proposal,
  onOpen,
  onAccept,
  onReject,
  onDelete,
  processingId,
  processingAction,
}) => {
  const isMarketplaceApplication = proposal.coverLetter === "Applied from the marketplace.";
  const config = isMarketplaceApplication && proposal.status === "pending"
    ? {
        label: "Applied",
        icon: Clock,
        className: "bg-blue-500/10 text-blue-600 border-transparent dark:bg-blue-500/5 dark:text-blue-400 dark:border-blue-500/20",
        dotColor: "bg-blue-500",
      }
    : (statusConfig[proposal.status] || statusConfig.pending);

  const { budget, timeline } = extractProposalDetails(
    proposal.content,
    proposal.budget,
    proposal.timeline,
    proposal.budgetIsPay,
  );
  const isPendingProposal = proposal.status === "pending" && !isMarketplaceApplication;
  const isProcessing = processingId === proposal.id;
  const isAccepting = isProcessing && processingAction === "accept";
  const isRejecting = isProcessing && processingAction === "reject";
  const rejectionReasonText = String(proposal.rejectionReason || "").trim();
  const showRejectionReason = proposal.status === "rejected" && Boolean(rejectionReasonText);
  
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [objectivesExpanded, setObjectivesExpanded] = useState(false);

  const parsedData = useMemo(() => {
    return parseProposalString(proposal.content || proposal.summary || "");
  }, [proposal.content, proposal.summary]);

  const projectOverview = parsedData?.projectOverview || proposal.summary || proposal.content || "";
  const objectives = parsedData?.objectives || [];
  
  const proposalServiceType = useMemo(() => {
    const normalizedServiceType = String(
      proposal.serviceType || proposal.category || "",
    ).trim();

    if (!normalizedServiceType) return "";
    if (GENERIC_PROPOSAL_CATEGORIES.has(normalizedServiceType.toLowerCase())) return "";

    return toDisplayTitleCase(normalizedServiceType);
  }, [proposal.serviceType, proposal.category]);

  const displayTitle = String(
    (proposal.businessName ? toDisplayTitleCase(proposal.businessName) : "") ||
      proposal.title ||
      proposalServiceType ||
      "Proposal",
  ).trim();

  const clientInitials = String(proposal.clientName || "Client")
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <Card
      className={cn(
        "h-full w-full shadow-none border border-border/55 dark:border-white/[0.06] rounded-[28px] bg-card p-6 transition-all duration-200 hover:-translate-y-1",
      )}
    >
      <CardContent className="p-0 flex flex-col h-full">
        {/* Header row: Status badge, Date, and Delete/Reject icon */}
        <div className="flex items-center justify-between">
          <span className={cn(
            "inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider border",
            isMarketplaceApplication && proposal.status === "pending"
              ? "bg-blue-500/10 text-blue-600 border-transparent dark:bg-blue-500/5 dark:text-blue-400 dark:border-blue-500/20"
              : proposal.status === "pending" || proposal.status === "received"
              ? "bg-[#FAF1EB] text-[#D9692A] border-transparent dark:bg-[#F9D949]/5 dark:text-[#F9D949] dark:border-[#F9D949]/30"
              : proposal.status === "accepted"
              ? "bg-emerald-500/10 text-emerald-600 border-transparent dark:bg-emerald-500/5 dark:text-emerald-400 dark:border-emerald-500/20"
              : "bg-red-500/10 text-red-600 border-transparent dark:bg-red-500/5 dark:text-red-400 dark:border-red-500/20"
          )}>
            {config.label}
          </span>
          <div className="flex items-center gap-3 ml-auto">
            {proposal.submittedDate && (
              <span className="text-sm font-medium text-muted-foreground">
                {proposal.submittedDate}
              </span>
            )}
            {isPendingProposal ? (
              <button
                type="button"
                onClick={() => onReject(proposal)}
                disabled={isProcessing}
                className="text-muted-foreground hover:text-rose-500 transition-colors p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                title="Reject Proposal"
              >
                <Trash2 className="size-5 text-[#D9692A] dark:text-[#F9D949]" />
              </button>
            ) : proposal.status === "rejected" ? (
              <button
                type="button"
                onClick={() => onDelete(proposal.id)}
                disabled={isProcessing}
                className="group p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                title="Delete Proposal"
              >
                <Trash2 className="size-5 text-red-500/60 dark:text-red-400/50 group-hover:text-red-500 dark:group-hover:text-red-400 transition-colors" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Project Title Section */}
        <div className="mt-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground/80 block">
            Project Name
          </span>
          <h3 className="mt-1 text-[18px] font-semibold tracking-[-0.03em] text-foreground truncate">
            {displayTitle}
          </h3>
        </div>

        {/* Client & Service Row */}
        <div className="mt-4 flex items-center justify-between gap-3">
          {/* Left side: Client Info */}
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <Avatar className="size-9 shrink-0 border border-border">
              <AvatarImage src={proposal.clientAvatar} alt={proposal.clientName} />
              <AvatarFallback className="bg-[#FAF1EB] text-[#D9692A] dark:bg-white/[0.06] dark:text-[#F9D949] text-xs font-bold">
                {clientInitials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground leading-tight">
                {proposal.clientName}
              </p>
              <p className="truncate text-xs text-muted-foreground leading-tight mt-0.5">
                {proposal.status === "accepted" ? "Client" : "Business"}
              </p>
            </div>
          </div>

          {/* Right side: Service Info */}
          <div className="flex flex-col items-end min-w-0 max-w-[45%]">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground/80 leading-none mb-1.5">
              Service
            </span>
            <span 
              className="text-right text-xs font-semibold text-[#D9692A] dark:text-[#F9D949] truncate w-full"
              title={proposalServiceType || "General"}
            >
              {proposalServiceType || "General"}
            </span>
          </div>
        </div>

        {/* Collapsible Sections Container */}
        <div className="mt-4 flex flex-col gap-2.5">
          {/* Project Overview Collapsible Box */}
          {projectOverview && (
            <div className="border border-border/60 bg-background rounded-xl overflow-hidden">
              <div
                onClick={() => setOverviewExpanded(!overviewExpanded)}
                className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-muted/30 transition-colors"
              >
                <span className="text-xs font-semibold text-foreground">Project Overview</span>
                {overviewExpanded ? (
                  <ChevronUp className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="size-4 text-muted-foreground" />
                )}
              </div>
              {overviewExpanded && (
                <div className="border-t border-border/40 px-4 py-3 text-xs leading-relaxed text-muted-foreground bg-muted/10">
                  {projectOverview}
                </div>
              )}
            </div>
          )}

          {/* Key Objectives Collapsible Box */}
          {objectives.length > 0 && (
            <div className="border border-border/60 bg-background rounded-xl overflow-hidden">
              <div
                onClick={() => setObjectivesExpanded(!objectivesExpanded)}
                className="flex items-center justify-between px-4 py-3 cursor-pointer select-none hover:bg-muted/30 transition-colors"
              >
                <span className="text-xs font-semibold text-foreground">Key Objectives</span>
                {objectivesExpanded ? (
                  <ChevronUp className="size-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="size-4 text-muted-foreground" />
                )}
              </div>
              {objectivesExpanded && (
                <div className="border-t border-border/40 px-4 py-3 bg-muted/10">
                  <ul className="flex flex-col gap-2">
                    {objectives.map((obj, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-foreground">
                        <CheckCircle2 className="size-3.5 shrink-0 text-primary mt-[1px]" />
                        <span className="leading-relaxed">{obj}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Details Grid: Agreed Amount and Delivery */}
        <div className="grid grid-cols-2 gap-4 mt-6 py-5 border-t border-b border-border/55 dark:border-white/[0.06]">
          <div>
            <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground block">
              Agreed Amount
            </span>
            <div className="h-7 flex items-center mt-2">
              <span className="text-[18px] font-extrabold tracking-tight text-[#D9692A] dark:text-[#F9D949] leading-none">
                {budget}
              </span>
            </div>
          </div>
          <div className="border-l border-border/55 dark:border-white/[0.06] pl-4">
            <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground block">
              Delivery
            </span>
            <div className="h-7 flex items-center gap-2 mt-2">
              <Clock className="size-4.5 text-[#D9692A] dark:text-[#F9D949] shrink-0" />
              <span className="text-base font-bold text-foreground leading-none truncate">
                {timeline || "N/A"}
              </span>
            </div>
          </div>
        </div>

        {showRejectionReason && (
          <div className="mt-4 p-3 bg-red-500/5 border border-red-500/10 rounded-xl">
            <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-red-500/80 dark:text-red-400/80 block">
              Reason for Rejection
            </span>
            <p className="text-xs sm:text-sm font-medium text-foreground/90 dark:text-slate-200 mt-1 line-clamp-2" title={rejectionReasonText}>
              {rejectionReasonText}
            </p>
          </div>
        )}

        {/* Actions Section */}
        <div className="mt-auto pt-6 space-y-3">
          <button
            type="button"
            onClick={() => onOpen(proposal)}
            disabled={isProcessing}
            className="w-full h-12 rounded-full font-bold text-sm bg-[#D9692A] text-white hover:bg-[#C25820] dark:bg-[#F9D949] dark:text-[#1C1B1F] dark:hover:bg-[#E2C23B] transition-colors flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
          >
            View Details
          </button>
          {isPendingProposal && (
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => onAccept(proposal.id)}
                disabled={isProcessing}
                className="flex-1 h-11 rounded-full font-semibold text-sm transition-colors flex items-center justify-center border border-[#A3E2C9] bg-[#E8F8F2] text-[#0F8A5F] hover:bg-[#D4F2E5] dark:border-[#20684C] dark:bg-[#102A20] dark:text-[#52D49C] dark:hover:bg-[#163B2D] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isAccepting ? "Accepting..." : "Accept"}
              </button>
              <button
                type="button"
                onClick={() => onReject(proposal)}
                disabled={isProcessing}
                className="flex-1 h-11 rounded-full font-semibold text-sm transition-colors flex items-center justify-center border border-[#F5C7BC] bg-[#FCECE8] text-[#D9381E] hover:bg-[#F9DCD5] dark:border-[#682424] dark:bg-[#2C1616] dark:text-[#E26666] dark:hover:bg-[#3D1F1F] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isRejecting ? "Rejecting..." : "Reject"}
              </button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
};

const ProposalCardsCarousel = ({
  proposals,
  onOpen,
  onAccept,
  onReject,
  onDelete,
  processingId,
  processingAction,
}) => {
  const [proposalCarouselApi, setProposalCarouselApi] = useState(null);
  const [canGoToPreviousProposal, setCanGoToPreviousProposal] = useState(false);
  const [canGoToNextProposal, setCanGoToNextProposal] = useState(false);
  const [proposalCarouselSnapCount, setProposalCarouselSnapCount] = useState(0);
  const [activeProposalSnap, setActiveProposalSnap] = useState(0);

  useEffect(() => {
    if (!proposalCarouselApi) {
      setCanGoToPreviousProposal(false);
      setCanGoToNextProposal(false);
      setProposalCarouselSnapCount(0);
      setActiveProposalSnap(0);
      return undefined;
    }

    const syncProposalCarouselState = () => {
      setCanGoToPreviousProposal(proposalCarouselApi.canScrollPrev());
      setCanGoToNextProposal(proposalCarouselApi.canScrollNext());
      setProposalCarouselSnapCount(proposalCarouselApi.scrollSnapList().length);
      setActiveProposalSnap(proposalCarouselApi.selectedScrollSnap());
    };

    syncProposalCarouselState();
    proposalCarouselApi.on("select", syncProposalCarouselState);
    proposalCarouselApi.on("reInit", syncProposalCarouselState);

    return () => {
      proposalCarouselApi.off("select", syncProposalCarouselState);
      proposalCarouselApi.off("reInit", syncProposalCarouselState);
    };
  }, [proposalCarouselApi]);

  if (!proposals.length) return null;

  const shouldShowProposalCarouselControls = proposals.length > 1;

  return (
    <div className="w-full relative">
      <Carousel
        className="w-full"
        setApi={setProposalCarouselApi}
        opts={{
          align: "start",
          containScroll: "trimSnaps",
        }}
      >
        <CarouselContent className="ml-0 items-start gap-5 [backface-visibility:hidden] [will-change:transform]">
          {proposals.map((proposal) => (
            <CarouselItem
              key={proposal.id}
              className="pl-0 basis-full md:basis-[calc((100%-1.25rem)/2)] lg:basis-[calc((100%-2.5rem)/3)]"
            >
              <ProposalRowCard
                proposal={proposal}
                onOpen={onOpen}
                onAccept={onAccept}
                onReject={onReject}
                onDelete={onDelete}
                processingId={processingId}
                processingAction={processingAction}
              />
            </CarouselItem>
          ))}
        </CarouselContent>

        {shouldShowProposalCarouselControls && (
          <>
            <CarouselPrevious className="size-8 md:size-10 lg:size-11 -left-3 md:-left-6 lg:-left-10 border-border bg-background text-foreground hover:bg-accent disabled:opacity-50" />
            <CarouselNext className="size-8 md:size-10 lg:size-11 -right-3 md:-right-6 lg:-right-10 border-border bg-background text-foreground hover:bg-accent disabled:opacity-50" />
          </>
        )}
      </Carousel>

      <FreelancerProposalCarouselDots
        count={proposalCarouselSnapCount}
        activeIndex={activeProposalSnap}
        onSelect={(index) => proposalCarouselApi?.scrollTo(index)}
      />
    </div>
  );
};

const FreelancerProposalCarouselDots = ({ count, activeIndex, onSelect }) => {
  if (count <= 1) return null;

  return (
    <div
      className="mt-2.5 flex items-center justify-center gap-2"
      aria-label="Proposals carousel pagination"
    >
      {Array.from({ length: count }, (_, index) => {
        const isActive = index === activeIndex;

        return (
          <button
            key={`freelancer-proposal-carousel-dot-${index}`}
            type="button"
            onClick={() => onSelect(index)}
            aria-label={`Go to proposal ${index + 1}`}
            aria-pressed={isActive}
            className={cn(
              "h-2.5 rounded-full transition-all duration-200",
              isActive
                ? "w-7 bg-primary shadow-[0_0_0_1px_hsl(var(--primary)/0.32)]"
                : "w-2.5 bg-primary/20 hover:bg-primary/40 dark:bg-white/15 dark:hover:bg-white/30",
            )}
          />
        );
      })}
    </div>
  );
};

// Main Component

const FreelancerProposalContent = ({ filter = "all" }) => {
  const { authFetch, isAuthenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const requestedProjectId = searchParams.get("projectId");
  const { notifications } = useNotifications();
  const [proposals, setProposals] = useState([]);
  const [selectedProposal, setSelectedProposal] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [processingAction, setProcessingAction] = useState(null);
  const [proposalToDeleteId, setProposalToDeleteId] = useState(null);
  const [isRejectReasonStep, setIsRejectReasonStep] = useState(false);
  const [rejectReasonKey, setRejectReasonKey] = useState("");
  const [rejectCustomReason, setRejectCustomReason] = useState("");

  const selectedProposalParsed = useMemo(() => {
    return selectedProposal ? parseProposalContent(selectedProposal.content || selectedProposal.summary || "") : null;
  }, [selectedProposal]);

  // Tab State
  const [activeTab, setActiveTab] = useState("pending");

  useEffect(() => {
    if (filter === "rejected") setActiveTab("rejected");
    else setActiveTab("pending");
  }, [filter]);

  const fetchProposals = useCallback(async () => {
    if (!isAuthenticated) return;
    setIsLoading(true);
    try {
      const response = await authFetch("/proposals");
      const payload = await response.json().catch(() => null);
      const remote = Array.isArray(payload?.data) ? payload.data : [];
      setProposals(remote.map(mapApiProposal));
    } catch (error) {
      console.error("Failed to load freelancer proposals:", error);
      toast.error("Failed to load proposals.");
    } finally {
      setIsLoading(false);
    }
  }, [authFetch, isAuthenticated]);

  useEffect(() => {
    fetchProposals();
  }, [fetchProposals]);
  useEffect(() => {
    if (isLoading || !requestedProjectId) return;

    const requestedProposal = proposals.find(
      (proposal) => String(proposal.projectId || "") === String(requestedProjectId),
    );

    if (requestedProposal) {
      setSelectedProposal(requestedProposal);
    }
  }, [isLoading, proposals, requestedProjectId]);

  // Real-time updates logic (Optional, kept simpler)
  useEffect(() => {
    if (notifications.length) {
      // Could trigger refetch or optimistic update
      // For now, simple re-fetch on relevant notification
      const hasProposalUpdate = notifications.some(
        (n) => n.type === "proposal"
      );
      if (hasProposalUpdate) fetchProposals();
    }
  }, [notifications, fetchProposals]);

  const resetRejectReasonState = useCallback(() => {
    setIsRejectReasonStep(false);
    setRejectReasonKey("");
    setRejectCustomReason("");
  }, []);

  const handleOpenRejectFlow = useCallback(
    (proposal) => {
      setSelectedProposal(proposal);
      setIsRejectReasonStep(true);
      setRejectReasonKey("");
      setRejectCustomReason("");
    },
    []
  );

  const handleStatusChange = useCallback(
    async (id, nextStatus, rejectionReason = "", rejectionReasonKeyValue = "") => {
      setProcessingId(id);
      setProcessingAction(nextStatus === "accepted" ? "accept" : "reject");
      const apiStatus = nextStatus.toUpperCase();

      try {
        const bodyPayload = { status: apiStatus };
        if (apiStatus === "REJECTED") {
          bodyPayload.rejectionReason = String(rejectionReason || "").trim();
          bodyPayload.rejectionReasonKey = String(
            rejectionReasonKeyValue || ""
          ).trim();
        }

        const response = await authFetch(`/proposals/${id}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
        });

        if (!response.ok) {
          const errorPayload = await response.json().catch(() => null);
          throw new Error(
            errorPayload?.message ||
              `Status update failed (${response.status})`
          );
        }

        // Update local state
        setProposals((prev) =>
          prev.map((p) =>
            p.id === id
              ? {
                  ...p,
                  status: normalizeProposalStatus(nextStatus),
                  rejectionReason:
                    apiStatus === "REJECTED"
                      ? String(rejectionReason || "").trim()
                      : p.rejectionReason,
                }
              : p
          )
        );

        // Update selected proposal if open
        setSelectedProposal((prev) =>
          prev?.id === id
            ? {
                ...prev,
                status: normalizeProposalStatus(nextStatus),
                rejectionReason:
                  apiStatus === "REJECTED"
                    ? String(rejectionReason || "").trim()
                    : prev?.rejectionReason || "",
              }
            : prev
        );

        toast.success(`Proposal marked as ${nextStatus}`);
      } catch (error) {
        console.error("Status update error:", error);
        toast.error(error?.message || "Could not update status");
      } finally {
        setProcessingId(null);
        setProcessingAction(null);
      }
    },
    [authFetch]
  );

  const handleConfirmReject = useCallback(async () => {
    if (!selectedProposal?.id) return;
    const selectedReason = REJECTION_REASON_OPTIONS.find(
      (option) => option.value === rejectReasonKey
    );
    if (!selectedReason) {
      toast.error("Please select a reason for rejection.");
      return;
    }

    const finalReason =
      rejectReasonKey === CUSTOM_REJECTION_REASON_KEY
        ? String(rejectCustomReason || "").trim()
        : selectedReason.label;

    if (!finalReason) {
      toast.error("Please add your custom rejection reason.");
      return;
    }

    await handleStatusChange(
      selectedProposal.id,
      "rejected",
      finalReason,
      rejectReasonKey
    );
    setSelectedProposal(null);
    resetRejectReasonState();
  }, [
    handleStatusChange,
    rejectCustomReason,
    rejectReasonKey,
    resetRejectReasonState,
    selectedProposal,
  ]);

  const handleDeleteProposal = useCallback(
    (id) => {
      setProposalToDeleteId(id);
    },
    []
  );

  const confirmDeleteProposal = useCallback(
    async () => {
      if (!proposalToDeleteId) return;
      const id = proposalToDeleteId;
      setProcessingId(id);
      setProcessingAction("delete");
      try {
        const response = await authFetch(`/proposals/${id}`, {
          method: "DELETE",
        });

        if (!response.ok) {
          const errorPayload = await response.json().catch(() => null);
          throw new Error(
            errorPayload?.message ||
              `Deletion failed (${response.status})`
          );
        }

        // Remove from local state
        setProposals((prev) => prev.filter((p) => p.id !== id));
        setSelectedProposal(null);
        setProposalToDeleteId(null);
        toast.success("Proposal deleted successfully");
      } catch (error) {
        console.error("Failed to delete proposal:", error);
        toast.error(error?.message || "Could not delete proposal");
      } finally {
        setProcessingId(null);
        setProcessingAction(null);
      }
    },
    [authFetch, proposalToDeleteId]
  );

  // Grouping
  const grouped = useMemo(() => {
    const groups = {
      pending: [],
      rejected: [],
    };

    proposals.forEach((p) => {
      if (p.status === "rejected" || p.status === "awarded") {
        groups.rejected.push(p);
        return;
      }

      if (p.status === "pending" || p.status === "received") {
        groups.pending.push(p);
      }
    });

    return groups;
  }, [proposals]);

  const tabCopy = {
    pending: {
      title: "Pending approvals",
      description:
        "Review client proposals waiting for your response and keep new opportunities moving.",
      emptyTitle: "No pending proposals",
      emptyDescription:
        "Client proposals awaiting your approval will show up here.",
    },
    rejected: {
      title: "Rejected proposals",
      description:
        "Keep a record of proposals you turned down so you can revisit them later if needed.",
      emptyTitle: "No rejected proposals",
      emptyDescription:
        "Rejected proposals will appear here once you decline a client offer.",
    },
  };

  return (
    <div className="flex-1 flex flex-col relative min-h-screen overflow-hidden bg-background transition-colors duration-300">
      <FreelancerTopBar />

      <main className="flex-1 overflow-y-auto p-4 md:p-8 lg:p-12 z-10 relative scroll-smooth">
        <div className="max-w-[1600px] mx-auto space-y-6">
          <Tabs
            defaultValue="pending"
            value={activeTab}
            onValueChange={setActiveTab}
            className="w-full space-y-8"
          >
            <section>
              <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                <div>
                  <h2 className="text-[22px] sm:text-[clamp(2rem,4vw,3rem)] font-bold tracking-[-0.75px] text-foreground">
                    My Proposals
                  </h2>
                </div>

                <div className="flex justify-start lg:justify-end">
                  <TabsList className="inline-flex h-auto w-full max-w-[22rem] flex-nowrap items-stretch gap-1 rounded-[32px] border border-border bg-background p-1 shadow-none sm:w-auto sm:max-w-none sm:gap-2 sm:p-1.5">
                    {[
                      { value: "pending", label: "Received Proposals" },
                      { value: "rejected", label: "Rejected" },
                    ].map((item) => (
                      <TabsTrigger
                        key={item.value}
                        value={item.value}
                        className={cn(
                          "h-10 min-w-0 basis-0 flex-1 whitespace-nowrap rounded-full border border-transparent px-4 text-center text-[0.72rem] font-semibold tracking-[-0.01em] text-muted-foreground shadow-none transition hover:text-foreground sm:h-11 sm:basis-auto sm:flex-none sm:px-5 sm:text-[0.95rem] sm:tracking-normal data-[state=active]:!border-primary/70 data-[state=active]:!bg-primary data-[state=active]:!text-primary-foreground data-[state=active]:!shadow-none",
                          item.value === "pending" ? "sm:min-w-[11rem]" : "sm:min-w-[8.5rem]",
                        )}
                      >
                        {item.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </div>
              </div>
            </section>

            {["pending", "rejected"].map((tabValue) => (
              <TabsContent key={tabValue} value={tabValue} className="m-0">
                {(() => {
                  const tabItems = grouped[tabValue] || [];
                  const tabMeta = tabCopy[tabValue] || tabCopy.pending;

                  return isLoading ? (
                    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                      {Array.from({ length: 3 }).map((_, index) => (
                        <Skeleton
                          key={index}
                          className="h-[30rem] w-full rounded-[32px]"
                        />
                      ))}
                    </div>
                  ) : tabItems.length > 0 ? (
                    <ProposalCardsCarousel
                      proposals={tabItems}
                      onOpen={setSelectedProposal}
                      onAccept={(id) => handleStatusChange(id, "accepted")}
                      onReject={handleOpenRejectFlow}
                      onDelete={handleDeleteProposal}
                      processingId={processingId}
                      processingAction={processingAction}
                    />
                  ) : (
                    <div className="rounded-3xl border border-dashed border-border/70 bg-card/40 px-6 py-14 text-center">
                      <h3 className="text-lg font-semibold text-foreground">
                        {tabMeta.emptyTitle}
                      </h3>
                      <p className="mt-2 text-sm text-muted-foreground">
                        {tabMeta.emptyDescription}
                      </p>
                    </div>
                  );
                })()}
              </TabsContent>
            ))}
          </Tabs>
        </div>
      </main>

      {/* Dialog */}
      <Dialog
        open={!!selectedProposal}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedProposal(null);
            resetRejectReasonState();
          }
        }}
      >
        <DialogContent className={cn(
          "fixed top-0 left-0 translate-x-0 translate-y-0 flex h-dvh w-full max-h-none max-w-none flex-col overflow-hidden border-none bg-background p-0 rounded-none transition-all duration-300 ease-in-out [&>button]:right-3.5 [&>button]:top-3.5 sm:[&>button]:right-5 sm:[&>button]:top-5 [&>button]:z-10 [&>button]:rounded-full [&>button]:border [&>button]:border-border/60 dark:[&>button]:border-white/10 [&>button]:bg-background/60 [&>button]:p-1.5 [&>button]:opacity-100 [&>button]:transition-colors [&>button:hover]:bg-background/80 dark:[&>button:hover]:bg-background/80 [&>button:hover]:text-foreground dark:[&>button:hover]:text-white [&>button_svg]:h-4 [&>button_svg]:w-4 sm:top-[50%] sm:left-[50%] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:h-[92vh] sm:max-h-[92vh] sm:rounded-[28px] sm:border sm:border-border/60",
          "sm:w-[min(96vw,820px)] sm:max-w-[820px]"
        )}>
          <div className="flex flex-col flex-1 min-w-0 h-full overflow-hidden">
            <div className="shrink-0 border-b border-border/60 dark:border-white/10 px-4 py-3 sm:px-6 sm:py-4 transition-all duration-300 w-full">
              <div className="flex flex-col gap-3 sm:gap-5">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2 sm:space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <DialogTitle className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
                        {selectedProposal?.title || "Proposal"}
                      </DialogTitle>
                      {selectedProposal?.status ? (
                        <Badge
                          variant="outline"
                          className={cn(
                            "rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em]",
                            statusColors[selectedProposal.status] || statusColors.pending
                          )}
                        >
                          {statusLabels[selectedProposal.status] || selectedProposal.status}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-muted-foreground">
                      <Badge
                        variant="outline"
                        className="h-7 sm:h-8 w-fit rounded-full border-border dark:border-white/10 bg-background/40 px-3 text-muted-foreground dark:text-[#a6adbb]"
                      >
                        {selectedProposal?.submittedDate || "No date"}
                      </Badge>
                      <span className="text-[10px] sm:text-xs uppercase tracking-[0.18em] text-muted-foreground">
                        Date Received
                      </span>
                    </div>
                  </div>
                </div>
                <DialogDescription className="max-w-2xl text-xs sm:text-sm leading-5 sm:leading-6 text-muted-foreground">
                  Review the proposal details, client's requirements, and budget expectations.
                </DialogDescription>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 transition-all duration-300 [scrollbar-color:rgba(0,0,0,0.1)_transparent] dark:[scrollbar-color:rgba(255,255,255,0.18)_transparent] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/10 dark:[&::-webkit-scrollbar-thumb]:bg-white/15 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-2 w-full">
              {isRejectReasonStep ? (
                <div className="rounded-lg border border-border/60 bg-card/60 p-4 space-y-4 max-w-2xl mx-auto mt-4">
                  <div>
                    <h4 className="text-sm font-semibold text-foreground">
                      Why are you rejecting this proposal?
                    </h4>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Choose one reason or select custom and write your own.
                    </p>
                  </div>
                  <RadioGroup
                    value={rejectReasonKey}
                    onValueChange={setRejectReasonKey}
                    className="space-y-2"
                  >
                    {REJECTION_REASON_OPTIONS.map((option) => (
                      <div
                        key={option.value}
                        className="flex items-start gap-2 rounded-md border border-border/50 px-3 py-2"
                      >
                        <RadioGroupItem
                          id={`reject-reason-${option.value}`}
                          value={option.value}
                          className="mt-0.5"
                        />
                        <Label
                          htmlFor={`reject-reason-${option.value}`}
                          className="cursor-pointer text-sm text-foreground"
                        >
                          {option.label}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                  {rejectReasonKey === CUSTOM_REJECTION_REASON_KEY ? (
                    <div className="space-y-2">
                      <Label htmlFor="reject-custom-reason" className="text-xs">
                        Custom message
                      </Label>
                      <Textarea
                        id="reject-custom-reason"
                        rows={3}
                        maxLength={300}
                        value={rejectCustomReason}
                        onChange={(event) =>
                          setRejectCustomReason(event.target.value)
                        }
                        placeholder="Write your reason..."
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-6 pb-2">
                  <section className="space-y-2">
                    <div className="space-y-0.5">
                      <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
                        01 Project Summary
                      </p>
                      <h3 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">
                        Start with the essentials
                      </h3>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                      {EXPERT_PROPOSAL_META_FIELDS.map((field) => {
                        // The amount is always the expert's own pay from the server, never a line of the brief.
                        let val = field.key === "budget" ? "" : selectedProposalParsed?.fields?.[field.key] || "";
                        if (!val) {
                          if (field.key === "projectTitle") val = selectedProposal?.title || "Not set";
                          if (field.key === "clientName") val = selectedProposal?.clientName || "Client";
                          if (field.key === "serviceType") val = selectedProposal?.serviceType || "General";
                          if (field.key === "budget") val = extractProposalDetails(selectedProposal?.content, selectedProposal?.budget, "", selectedProposal?.budgetIsPay).budget;
                          if (field.key === "launchTimeline") val = extractProposalDetails(selectedProposal?.content).timeline;
                        }

                        return (
                          <ProposalMetric
                            key={field.key}
                            icon={field.key === "budget" ? CreditCard : field.key === "clientName" ? UserRound : field.key === "serviceType" ? Layers3 : FileText}
                            label={field.label}
                            value={val || "Not set"}
                          />
                        );
                      })}
                    </div>
                  </section>

                  {selectedProposal?.status === "rejected" && selectedProposal?.rejectionReason ? (
                    <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-4 mt-4">
                      <h4 className="text-sm font-semibold text-red-800 dark:text-red-200">
                        Rejection reason
                      </h4>
                      <p className="mt-1 text-sm text-red-700 dark:text-red-100">
                        {selectedProposal.rejectionReason}
                      </p>
                    </div>
                  ) : null}

                  <div className="grid gap-4 items-start">
                    <section className="space-y-4">
                      <div className="space-y-0.5">
                        <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
                          02 Project Scope & Details
                        </p>
                        <h3 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">
                          What the project includes
                        </h3>
                      </div>
                      <div className="grid gap-4 items-start xl:grid-cols-[minmax(0,1.45fr)_minmax(280px,0.95fr)]">
                        <div className="space-y-4">
                          {(selectedProposalParsed?.sections || []).length > 0 ? (
                            selectedProposalParsed.sections.map((section) => (
                              <ProposalSectionCard
                                key={section.key}
                                title={section.title}
                                description=""
                              >
                                <div className="space-y-3">
                                  {section.lines.length > 0 && (
                                    <div className="space-y-2">
                                      {section.lines.map((line, index) => (
                                        <p
                                          key={`${section.key}-line-${index}`}
                                          className="text-sm leading-relaxed text-slate-700 dark:text-slate-200"
                                        >
                                          {line}
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                  {section.list.length > 0 && (
                                    <ProposalStructuredList
                                      items={section.list}
                                      emptyMessage=""
                                    />
                                  )}
                                  {section.lines.length === 0 && section.list.length === 0 && (
                                    <p className="text-sm leading-7 text-muted-foreground">
                                      No details provided.
                                    </p>
                                  )}
                                </div>
                              </ProposalSectionCard>
                            ))
                          ) : (
                            <ProposalSectionCard title="Proposal Details">
                              <ProposalContentRenderer content={selectedProposal?.content} />
                            </ProposalSectionCard>
                          )}
                        </div>
                        <div className="space-y-4 xl:sticky xl:top-0">
                          <ProposalSectionCard
                            title="Project Details"
                            description="Keep track of the delivery window and proposal state."
                          >
                            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                              <ProposalSummaryItem
                                label="Current Status"
                                value={statusLabels[selectedProposal?.status] || selectedProposal?.status || "Draft"}
                              />
                              <ProposalSummaryItem
                                label="Date Received"
                                value={selectedProposal?.submittedDate || "No date"}
                              />
                            </div>
                          </ProposalSectionCard>
                        </div>
                      </div>
                    </section>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="shrink-0 flex flex-row items-center justify-between gap-3 border-t border-border/60 bg-muted/40 p-3 dark:border-white/10 dark:bg-accent/60 transition-all duration-300 w-full">
              <Button
                variant="ghost"
                className="h-8 rounded-full px-2.5 text-xs sm:h-9 sm:px-3 sm:text-sm text-muted-foreground hover:bg-muted"
                onClick={() => {
                  setSelectedProposal(null);
                  resetRejectReasonState();
                }}
              >
                Close
              </Button>
              {selectedProposal?.status === "pending" && (
                <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
                  {isRejectReasonStep ? (
                    <>
                      <Button
                        variant="outline"
                        className="h-8 rounded-full px-3.5 text-xs sm:h-9 sm:px-4 sm:text-sm"
                        onClick={resetRejectReasonState}
                        disabled={processingId === selectedProposal.id}
                      >
                        Back
                      </Button>
                      <Button
                        className="h-8 rounded-full px-3.5 text-xs sm:h-9 sm:px-4 sm:text-sm border border-red-700 bg-transparent text-red-400 shadow-none hover:bg-red-500/10 hover:text-red-300"
                        onClick={handleConfirmReject}
                        disabled={processingId === selectedProposal.id}
                      >
                        {processingId === selectedProposal.id ? "Rejecting..." : "Confirm Reject"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        className="h-8 rounded-full px-3.5 text-xs sm:h-9 sm:px-4 sm:text-sm border border-red-700 bg-transparent text-red-400 shadow-none hover:bg-red-500/10 hover:text-red-300"
                        onClick={() => setIsRejectReasonStep(true)}
                        disabled={processingId === selectedProposal.id}
                      >
                        Reject
                      </Button>
                      <Button
                        className="h-8 rounded-full px-3.5 text-xs sm:h-9 sm:px-4 sm:text-sm border border-emerald-600 bg-emerald-50 text-emerald-600 shadow-none hover:bg-emerald-100 hover:text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                        onClick={() => {
                          handleStatusChange(selectedProposal.id, "accepted");
                          setSelectedProposal(null);
                          resetRejectReasonState();
                        }}
                        disabled={processingId === selectedProposal.id}
                      >
                        {processingId === selectedProposal.id ? "Accepting..." : "Accept Proposal"}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!proposalToDeleteId} onOpenChange={(open) => !open && setProposalToDeleteId(null)}>
        <AlertDialogContent className="max-w-md rounded-2xl p-6 bg-white dark:bg-[#0d0d0f] border-slate-200 dark:border-white/15 text-slate-900 dark:text-white border shadow-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Delete Proposal
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Are you sure you want to permanently delete this proposal? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialogCancel className="rounded-xl border px-5 py-2.5 font-semibold transition-colors bg-white border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-transparent dark:border-white/10 dark:text-white dark:hover:bg-white/5">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteProposal}
              className="rounded-xl px-5 py-2.5 font-semibold transition-colors !bg-red-600 !text-white hover:!bg-red-700 hover:!text-white border-transparent shadow-none"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

const FreelancerProposal = ({ filter = "all" }) => (
  <FreelancerProposalContent filter={filter} />
);

export default FreelancerProposal;
