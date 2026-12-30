"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isClientListedProject } from "@/shared/lib/project-lifecycle";
import { isPaymentPlanSettledAndDone } from "@/shared/lib/project-pricing";
import Circle from "lucide-react/dist/esm/icons/circle";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import ClipboardList from "lucide-react/dist/esm/icons/clipboard-list";
import Clock3 from "lucide-react/dist/esm/icons/clock-3";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { Link, useSearchParams } from "react-router-dom";
import ClientDashboardFooter from "@/components/features/client/ClientDashboardFooter";
import ClientPageHeader from "@/components/features/client/ClientPageHeader";
import ClientWorkspaceHeader from "@/components/features/client/ClientWorkspaceHeader";
import { Button } from "@/components/ui/button";
import { Carousel, CarouselContent, CarouselItem } from "@/components/ui/carousel";
import { API_BASE_URL } from "@/shared/lib/api-client";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/shared/context/AuthContext";
import { useNotifications } from "@/shared/context/NotificationContext";
import { useIsMobile } from "@/shared/hooks/use-mobile";
import { getSopFromTitle } from "@/shared/data/sopTemplates";
import { formatINR } from "@/shared/lib/currency";
import { extractLabeledLineValue } from "@/shared/lib/labeled-fields";
import { processProjectInstallmentPayment } from "@/shared/lib/project-payment";
import {
  resolveUserDisplayName,
  resolveUserSecondaryLabel,
} from "@/shared/lib/user-display";
import { cn } from "@/shared/lib/utils";
import { toast } from "sonner";

const PROJECT_PROGRESS_BY_STATUS = Object.freeze({
  COMPLETED: 100,
  IN_PROGRESS: 45,
  AWAITING_PAYMENT: 76,
  OPEN: 24,
  DRAFT: 14,
});

const projectStatusToneMap = {
  success: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  warning: "border-transparent bg-primary/10 text-primary",
  slate: "border-border bg-card text-muted-foreground",
};

const projectActionToneMap = {
  amber: "bg-primary text-primary-foreground hover:bg-primary/80 disabled:bg-primary/70",
  slate:
    "border border-border bg-card text-foreground hover:bg-muted disabled:bg-card disabled:text-muted-foreground",
};
const projectFilterOptions = [
  { key: "ongoing", label: "Ongoing Projects" },
  { key: "completed", label: "Completed Projects" },
];
const projectFilterKeys = new Set(projectFilterOptions.map((option) => option.key));

const getDisplayName = (user) => resolveUserDisplayName(user, "Client");

const getInitials = (value = "") => {
  const parts = String(value)
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();

  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const formatProjectDate = (value) => {
  if (!value) return "";

  const parsedDate = new Date(value);
  if (Number.isNaN(parsedDate.getTime())) return "";

  return parsedDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const getFirstNonEmptyText = (...values) => {
  for (const value of values.flat()) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }

  return "";
};

const asPlainObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const getFirstNonEmptyMediaValue = (...values) => {
  for (const value of values.flat()) {
    if (typeof value === "string") {
      const text = value.trim();
      if (text) return text;
      continue;
    }

    if (value && typeof value === "object") {
      const nestedValue = getFirstNonEmptyMediaValue(
        value.uploadedUrl,
        value.url,
        value.src,
        value.value,
      );

      if (nestedValue) {
        return nestedValue;
      }
    }
  }

  return "";
};

const normalizeMediaUrl = (value) => {
  const raw = getFirstNonEmptyMediaValue(value);
  if (!raw) return "";
  if (/^(data:|blob:|https?:\/\/)/i.test(raw)) return raw;
  if (/^\/\//.test(raw)) return `https:${raw}`;
  if (/^[\w-]+(\.[\w-]+)+/i.test(raw)) return `https://${raw}`;

  const backendOrigin = String(API_BASE_URL || "").replace(/\/api$/, "");
  const fallbackOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "";
  const baseOrigin = backendOrigin || fallbackOrigin;

  if (!baseOrigin) return raw;

  const normalizedPath = raw.startsWith("/")
    ? raw
    : `/${raw.replace(/^\.?\//, "")}`;

  return `${baseOrigin}${normalizedPath}`;
};

const resolveFreelancerAvatarSrc = (...freelancers) => {
  for (const freelancer of freelancers) {
    const normalizedFreelancer = asPlainObject(freelancer);
    const freelancerProfile = asPlainObject(normalizedFreelancer?.freelancerProfile);
    const profileDetails = asPlainObject(
      normalizedFreelancer?.profileDetails ||
        freelancerProfile?.profileDetails ||
        freelancerProfile,
    );
    const identityDetails = asPlainObject(profileDetails?.identity);
    const personalDetails = asPlainObject(profileDetails?.personal);
    const accountDetails = asPlainObject(profileDetails?.account);
    const userDetails = asPlainObject(
      normalizedFreelancer?.user || normalizedFreelancer?.userDetails,
    );
    const avatarSrc = normalizeMediaUrl([
      normalizedFreelancer?.avatar,
      normalizedFreelancer?.profilePhoto,
      normalizedFreelancer?.profileImage,
      normalizedFreelancer?.image,
      freelancerProfile?.avatar,
      freelancerProfile?.profilePhoto,
      freelancerProfile?.profileImage,
      freelancerProfile?.image,
      profileDetails?.avatar,
      profileDetails?.profilePhoto,
      profileDetails?.profileImage,
      profileDetails?.image,
      identityDetails?.profilePhoto,
      identityDetails?.avatar,
      identityDetails?.profileImage,
      identityDetails?.image,
      personalDetails?.avatar,
      personalDetails?.profilePhoto,
      personalDetails?.profileImage,
      personalDetails?.image,
      accountDetails?.avatar,
      accountDetails?.profilePhoto,
      accountDetails?.profileImage,
      accountDetails?.image,
      userDetails?.avatar,
      userDetails?.profilePhoto,
      userDetails?.profileImage,
      userDetails?.image,
    ]);

    if (avatarSrc) {
      return avatarSrc;
    }
  }

  return "";
};

const extractLabeledValue = (value = "", labels = []) =>
  extractLabeledLineValue(value, labels);

const cleanDisplayText = (value = "") =>
  String(value || "")
    .replace(/\s*#+\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const normalizeComparableText = (value = "") =>
  String(value || "").trim().toLowerCase();

const toDisplayTitleCase = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/(^|[\s/-])([a-z])/g, (match, prefix, char) => `${prefix}${char.toUpperCase()}`);

const resolveProjectBusinessName = (project = {}, acceptedProposal = null) =>
  getFirstNonEmptyText(
    project?.businessName,
    project?.companyName,
    acceptedProposal?.businessName,
    acceptedProposal?.companyName,
    extractLabeledValue(project?.description || "", [
      "Business Name",
      "Company Name",
      "Brand Name",
    ]),
    extractLabeledValue(
      acceptedProposal?.coverLetter || acceptedProposal?.description || "",
      ["Business Name", "Company Name", "Brand Name"],
    ),
  );

const resolveProjectServiceType = (project = {}, acceptedProposal = null) => {
  const rawService = getFirstNonEmptyText(
    project?.service,
    project?.serviceName,
    project?.serviceKey,
    project?.category,
    acceptedProposal?.service,
    acceptedProposal?.serviceName,
    acceptedProposal?.serviceKey,
    acceptedProposal?.category,
    extractLabeledValue(project?.description || "", [
      "Service Type",
      "Service",
      "Category",
    ]),
    extractLabeledValue(
      acceptedProposal?.coverLetter || acceptedProposal?.description || "",
      ["Service Type", "Service", "Category"],
    ),
    project?.title,
  );

  if (!rawService) return "";

  const trimmed = String(rawService).trim();
  const lower = trimmed.toLowerCase();

  const mapping = {
    website_uiux: "Website Development",
    creative_design: "Creative & Design",
    web_development: "Website Development",
    website_development: "Website Development",
    social_media: "Social Media Marketing",
    social_media_marketing: "Social Media Marketing",
    digital_marketing: "Digital Marketing",
    seo: "Search Engine Optimization",
    content_writing: "Content Writing",
    copywriting: "Copywriting & Content",
    graphic_design: "Graphic Design",
    logo_design: "Logo Design",
    branding: "Branding & Identity",
  };

  if (mapping[lower]) {
    return mapping[lower];
  }
  if (mapping[trimmed]) {
    return mapping[trimmed];
  }

  if (trimmed.includes("_") || trimmed.includes("-")) {
    return trimmed
      .split(/[_-]+/)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  if (
    lower.includes("web") &&
    (lower.includes("develop") || lower.includes("dev"))
  ) {
    return "Website Development";
  }

  return trimmed;
};

const normalizeTimelineValue = (value = "") => {
  const normalizedValue = cleanDisplayText(value);
  if (!normalizedValue) return "";

  const parsedDate = new Date(normalizedValue);
  if (!Number.isNaN(parsedDate.getTime())) {
    return formatProjectDate(normalizedValue);
  }

  return normalizedValue;
};

const resolveProjectTimelineMeta = (project = {}, acceptedProposal = null) => {
  const timelineText = getFirstNonEmptyText(
    project?.timeline,
    acceptedProposal?.timeline,
    extractLabeledValue(project?.description || "", ["Timeline", "Launch Timeline"]),
    extractLabeledValue(
      acceptedProposal?.coverLetter || acceptedProposal?.description || "",
      ["Timeline", "Launch Timeline"],
    ),
  );

  if (timelineText) {
    return {
      label: "Timeline",
      value: normalizeTimelineValue(timelineText),
    };
  }

  const deadlineText = getFirstNonEmptyText(
    project?.deadline,
    project?.dueDate,
    project?.targetDate,
    acceptedProposal?.deadline,
  );

  return {
    label: deadlineText ? "Deadline" : "Timeline",
    value: normalizeTimelineValue(deadlineText),
  };
};

const toTaskIdArray = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || "").trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }

  return [];
};

const clampProgress = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

const resolveProjectProgress = (project) => {
  const explicitProgress = Number(project.progress);
  if (Number.isFinite(explicitProgress) && explicitProgress > 0) {
    return clampProgress(explicitProgress);
  }

  if (project.awaitingFreelancerAcceptance) {
    return 18;
  }

  if (project.initialPaymentPending) {
    return 24;
  }

  return PROJECT_PROGRESS_BY_STATUS[project.rawStatus] ?? 18;
};

const isProjectFullyCompleted = (project) => {
  const normalizedStatus = String(project?.rawStatus || project?.status || "").toUpperCase();
  const paymentPlan =
    project?.paymentPlan && typeof project.paymentPlan === "object"
      ? project.paymentPlan
      : null;

  if (paymentPlan && paymentPlan.isFullyPaid !== true) {
    return false;
  }

  // Fully paid on a service plan can come before the last phase (e.g. paid before going live).
  return normalizedStatus === "COMPLETED" || isPaymentPlanSettledAndDone(paymentPlan);
};

const resolvePendingPaymentLabel = (project) => {
  const installmentSequence = Number(project?.dueInstallment?.sequence || 0);

  if (installmentSequence === 1) {
    return "Pending Payment";
  }

  if (installmentSequence === 3) {
    return "Final Payment Due";
  }

  return "Payment Due";
};

const resolveProjectStatusMeta = (project) => {
  if (isProjectFullyCompleted(project)) {
    return { label: "Completed", tone: "success" };
  }

  if (project.awaitingFreelancerAcceptance) {
    return { label: "Pending Review", tone: "slate" };
  }

  if (project.paymentPending) {
    return { label: resolvePendingPaymentLabel(project), tone: "warning" };
  }

  return { label: "In Progress", tone: "warning" };
};

const resolvePhaseSummary = (phaseLike, fallbackLabel = "Upcoming") => {
  const explicitSummary = [
    phaseLike?.subLabel,
    phaseLike?.subtitle,
    phaseLike?.detail,
    phaseLike?.description,
    phaseLike?.summary,
  ].find((value) => typeof value === "string" && value.trim());

  if (explicitSummary) {
    return explicitSummary.trim();
  }

  const totalTasks = Math.max(0, Number(phaseLike?.totalTasks || phaseLike?.taskCount || 0));
  const completedTasks = Math.max(
    0,
    Number(phaseLike?.verifiedTasks ?? phaseLike?.completedTasks ?? phaseLike?.doneTasks ?? 0),
  );

  if (totalTasks > 0) {
    return `${Math.min(completedTasks, totalTasks)}/${totalTasks} tasks done`;
  }

  return fallbackLabel;
};

const resolveProjectTemplateSource = (project = {}) =>
  getFirstNonEmptyText(
    project?.sourceTitle,
    project?.templateTitle,
    project?.serviceType,
    project?.title,
  );

const resolveProjectSop = (project = {}) =>
  project?.customSop || getSopFromTitle(resolveProjectTemplateSource(project));

const isGenericPhaseLabel = (value = "") => /^phase\s+\d+$/i.test(String(value || "").trim());

const resolveSopPhaseTitle = (sop, index) => {
  const phase = Array.isArray(sop?.phases) ? sop.phases[index] : null;
  return getFirstNonEmptyText(phase?.title, phase?.name, phase?.label);
};

const isPhaseMarkedComplete = (phaseLike, fallbackLabel = "Upcoming") => {
  const normalizedStatus = String(
    phaseLike?.status || phaseLike?.state || phaseLike?.phaseStatus || "",
  ).toUpperCase();
  if (phaseLike?.isComplete || phaseLike?.completed || normalizedStatus === "COMPLETED") {
    return true;
  }

  const explicitProgress = Number(phaseLike?.phaseProgress ?? phaseLike?.progress);
  if (Number.isFinite(explicitProgress) && clampProgress(explicitProgress) >= 100) {
    return true;
  }

  const totalTasks = Math.max(0, Number(phaseLike?.totalTasks || phaseLike?.taskCount || 0));
  const completedTasks = Math.max(
    0,
    Number(phaseLike?.verifiedTasks ?? phaseLike?.completedTasks ?? phaseLike?.doneTasks ?? 0),
  );
  if (totalTasks > 0 && completedTasks >= totalTasks) {
    return true;
  }

  const summary = resolvePhaseSummary(phaseLike, fallbackLabel);
  const taskSummaryMatch = String(summary).match(/(\d+)\s*\/\s*(\d+)\s*tasks?\s*done/i);
  if (taskSummaryMatch) {
    const completedTaskCount = Number(taskSummaryMatch[1]) || 0;
    const totalTaskCount = Number(taskSummaryMatch[2]) || 0;
    return totalTaskCount > 0 && completedTaskCount >= totalTaskCount;
  }

  return normalizeComparableText(summary) === "completed";
};

const resolvePhaseStepsForDisplay = (steps, phaseLike, fallbackLabel = "Upcoming") => {
  const normalizedSteps = Array.isArray(steps) ? steps : [];
  if (!isPhaseMarkedComplete(phaseLike, fallbackLabel)) {
    return normalizedSteps;
  }

  return normalizedSteps.map((step) => ({ ...step, state: "complete" }));
};

const buildDefaultPhases = (count = 4) =>
  Array.from({ length: Math.max(1, count) }, (_, index) => ({
    label: `Phase ${index + 1}`,
    value: Math.round(((index + 1) / Math.max(count, 1)) * 100),
  }));

const buildProjectPhaseSteps = (project) => {
  const sop = resolveProjectSop(project);
  const verifiedTaskIds = new Set(toTaskIdArray(project?.verifiedTasks));
  const completedTaskIds = new Set(toTaskIdArray(project?.completedTasks));

  return (Array.isArray(sop?.phases) ? sop.phases : []).map((phase) => {
    const phaseTasks = Array.isArray(sop?.tasks)
      ? sop.tasks.filter((task) => String(task?.phase) === String(phase?.id))
      : [];

    return phaseTasks.map((task, taskIndex) => {
      const taskKey = `${task.phase}-${task.id}`;
      const isVerified = verifiedTaskIds.has(taskKey);
      const isCompleted = completedTaskIds.has(taskKey);

      return {
        id: taskKey,
        sequence: taskIndex + 1,
        title: task?.title || `Step ${taskIndex + 1}`,
        state: isVerified ? "complete" : isCompleted ? "current" : "pending",
      };
    });
  });
};

const buildProjectPhases = (project) => {
  const phaseSteps = buildProjectPhaseSteps(project);
  const sop = resolveProjectSop(project);
  const paymentPlanPhases = Array.isArray(project?.paymentPlan?.phases)
    ? project.paymentPlan.phases
    : [];

  if (Array.isArray(project?.phases) && project.phases.length > 0) {
    return project.phases.map((phase, index) => {
      const summarySource = paymentPlanPhases[index]
        ? { ...phase, ...paymentPlanPhases[index] }
        : phase;
      const subLabel = resolvePhaseSummary(summarySource);

      return {
        label: isGenericPhaseLabel(phase?.label || phase?.name)
          ? resolveSopPhaseTitle(sop, index) || phase?.label || phase?.name || `Phase ${index + 1}`
          : phase?.label || phase?.name || resolveSopPhaseTitle(sop, index) || `Phase ${index + 1}`,
        value: clampProgress(phase?.progress ?? phase?.value),
        progress: clampProgress(phase?.phaseProgress ?? phase?.progress ?? phase?.value),
        subLabel,
        steps: resolvePhaseStepsForDisplay(phaseSteps[index], summarySource, subLabel),
      };
    });
  }

  if (paymentPlanPhases.length > 0) {
    let completedBefore = 0;

    return paymentPlanPhases.map((phase, index) => {
      const totalTasks = Math.max(0, Number(phase?.totalTasks || 0));
      const verifiedTasks = Math.max(0, Number(phase?.verifiedTasks || 0));
      const phaseCompletion =
        totalTasks > 0 ? Math.min(verifiedTasks / totalTasks, 1) : phase?.isComplete ? 1 : 0;
      const value = Math.round(
        ((completedBefore + phaseCompletion) / paymentPlanPhases.length) * 100,
      );

      if (phase?.isComplete) {
        completedBefore += 1;
      }

      const subLabel = resolvePhaseSummary(phase, phase?.isComplete ? "Completed" : "Pending");

      return {
        label: isGenericPhaseLabel(phase?.name)
          ? resolveSopPhaseTitle(sop, index) || phase?.name || `Phase ${index + 1}`
          : phase?.name || resolveSopPhaseTitle(sop, index) || `Phase ${index + 1}`,
        value,
        progress: Math.round(phaseCompletion * 100),
        subLabel,
        steps: resolvePhaseStepsForDisplay(phaseSteps[index], phase, subLabel),
      };
    });
  }

  if (Array.isArray(project?.milestones) && project.milestones.length > 0) {
    let completedBefore = 0;

    return project.milestones.map((milestone, index) => {
      const isCompleted =
        milestone?.completed || String(milestone?.status || "").toUpperCase() === "COMPLETED";
      const milestoneProgress = isCompleted ? 1 : clampProgress(milestone?.progress) / 100;
      const value = Math.round(
        ((completedBefore + milestoneProgress) / project.milestones.length) * 100,
      );

      if (isCompleted) {
        completedBefore += 1;
      }

      const subLabel = isCompleted
        ? "Completed"
        : clampProgress(milestone?.progress) > 0
          ? `${clampProgress(milestone?.progress)}% complete`
          : "Pending";

      return {
        label: isGenericPhaseLabel(milestone?.label || milestone?.name)
          ? resolveSopPhaseTitle(sop, index) || milestone?.label || milestone?.name || `Phase ${index + 1}`
          : milestone?.label || milestone?.name || resolveSopPhaseTitle(sop, index) || `Phase ${index + 1}`,
        value,
        progress: Math.round(milestoneProgress * 100),
        subLabel,
        steps: resolvePhaseStepsForDisplay(phaseSteps[index], milestone, subLabel),
      };
    });
  }

  return buildDefaultPhases(Number(project?.phaseCount) || 4).map((phase, index) => {
    const subLabel = index === 0 ? "Current phase" : "Upcoming";

    return {
      ...phase,
      label: resolveSopPhaseTitle(sop, index) || phase.label,
      subLabel,
      steps: resolvePhaseStepsForDisplay(phaseSteps[index], phase, subLabel),
    };
  });
};

const resolveCurrentPhaseProgress = (phase, steps, fallbackValue = 0) => {
  const normalizedSteps = Array.isArray(steps) ? steps : [];

  if (normalizedSteps.length > 0) {
    const completedSteps = normalizedSteps.filter(
      (step) => String(step?.state || "").toLowerCase() === "complete",
    ).length;

    return clampProgress((completedSteps / normalizedSteps.length) * 100);
  }

  const taskSummaryMatch = String(phase?.subLabel || "").match(/(\d+)\s*\/\s*(\d+)\s*tasks?\s*done/i);
  if (taskSummaryMatch) {
    const completedTasks = Number(taskSummaryMatch[1]) || 0;
    const totalTasks = Number(taskSummaryMatch[2]) || 0;

    if (totalTasks > 0) {
      return clampProgress((completedTasks / totalTasks) * 100);
    }
  }

  const explicitPhaseProgress = Number(phase?.phaseProgress ?? phase?.progress);
  if (Number.isFinite(explicitPhaseProgress)) {
    return clampProgress(explicitPhaseProgress);
  }

  return clampProgress(fallbackValue);
};

const determineCurrentPhaseIndex = (project, phases) => {
  if (Number.isFinite(project?.currentPhaseIndex) && project.currentPhaseIndex >= 0) {
    return Math.min(project.currentPhaseIndex, Math.max(phases.length - 1, 0));
  }

  if (Array.isArray(phases) && phases.length > 0) {
    const firstIncompleteIndex = phases.findIndex((phase) => {
      if (Array.isArray(phase.steps) && phase.steps.length > 0) {
        return phase.steps.some(
          (step) => String(step?.state || "").toLowerCase() !== "complete",
        );
      }
      return clampProgress(phase.progress) < 100;
    });

    if (firstIncompleteIndex !== -1) {
      return firstIncompleteIndex;
    }
    
    // If all phases are complete, return the last phase index
    if (phases.every(phase => phase.progress >= 100 || (Array.isArray(phase.steps) && phase.steps.length > 0 && phase.steps.every(s => String(s?.state || "").toLowerCase() === "complete")))) {
       return phases.length - 1;
    }
  }

  const paymentPlanPhases = Array.isArray(project?.paymentPlan?.phases)
    ? project.paymentPlan.phases
    : [];
  if (paymentPlanPhases.length > 0) {
    const firstIncompleteIndex = paymentPlanPhases.findIndex((phase) => !phase?.isComplete);
    return firstIncompleteIndex === -1 ? paymentPlanPhases.length - 1 : firstIncompleteIndex;
  }

  if (Array.isArray(project?.phases) && project.phases.length > 0) {
    const firstIncompleteIndex = project.phases.findIndex(
      (phase) => clampProgress(phase?.progress) < 100,
    );
    return firstIncompleteIndex === -1 ? project.phases.length - 1 : firstIncompleteIndex;
  }

  if (Array.isArray(project?.milestones) && project.milestones.length > 0) {
    const firstIncompleteIndex = project.milestones.findIndex((milestone) => {
      const status = String(milestone?.status || "").toUpperCase();
      return !(milestone?.completed || status === "COMPLETED");
    });
    return firstIncompleteIndex === -1 ? project.milestones.length - 1 : firstIncompleteIndex;
  }

  const phaseStep = 100 / Math.max(phases.length, 1);
  return Math.min(Math.floor(resolveProjectProgress(project) / phaseStep), phases.length - 1);
};

export const normalizeClientProjects = (remote = []) =>
  remote
    // Once an expert accepts it is a project (shown with "Pay 20%" until the first
    // payment); drafts and proposals still waiting for an expert stay on the Proposals screen.
    .filter((project) => isClientListedProject(project))
    .map((project) => {
      const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
      const acceptedProposal = proposals.find(
        (proposal) => String(proposal?.status || "").toUpperCase() === "ACCEPTED",
      );
      const rawStatus = String(project?.status || "").toUpperCase();
      const isSubadminAssigned =
        Boolean(project?.isSubAdminAssignment) ||
        String(project?.paymentStatus || "").toUpperCase() === "BYPASSED_SUBADMIN" ||
        Boolean(project?.assignedFreelancerId) ||
        Boolean(project?.assignedFreelancerName);

      const firstProposalFreelancer = proposals.length > 0 ? proposals[0]?.freelancer : null;
      const spotlightFreelancer = acceptedProposal?.freelancer || firstProposalFreelancer || project?.freelancer || null;
      const businessName = resolveProjectBusinessName(project, acceptedProposal);
      const serviceType = resolveProjectServiceType(project, acceptedProposal);
      const timelineMeta = resolveProjectTimelineMeta(project, acceptedProposal);
      const paymentPlan =
        project?.paymentPlan && typeof project.paymentPlan === "object"
          ? project.paymentPlan
          : null;
      const dueInstallment = isSubadminAssigned ? null : (paymentPlan?.nextDueInstallment || null);
      const budgetValue = Number(project?.budget) || 0;
      const freelancerId =
        spotlightFreelancer?.id ||
        spotlightFreelancer?.freelancerId ||
        acceptedProposal?.freelancerId ||
        project?.freelancerId ||
        project?.freelancer?.id ||
        project?.assignedFreelancerId ||
        project?.proposalJson?.assignedFreelancerId ||
        null;

      const resolvedFreelancerName =
        spotlightFreelancer?.fullName ||
        spotlightFreelancer?.name ||
        project?.assignedFreelancerName ||
        project?.proposalJson?.assignedFreelancerName ||
        (spotlightFreelancer?.email ? spotlightFreelancer.email.split("@")[0] : null) ||
        (project?.clientName && project?.clientName !== "Client" ? project.clientName : null) ||
        "Freelancer Candidate";

      const resolvedFreelancerRole =
        spotlightFreelancer?.jobTitle ||
        spotlightFreelancer?.professionalTitle ||
        spotlightFreelancer?.headline ||
        spotlightFreelancer?.specialization ||
        (spotlightFreelancer?.role === "FREELANCER" ? "Freelancer" : "Specialist");

      return {
        id: project?.id,
        rawStatus,
        title:
          (businessName ? toDisplayTitleCase(businessName) : "") ||
          project?.title ||
          serviceType ||
          "Untitled Project",
        serviceType,
        sectionLabel: "Active Project",
        freelancerId,
        freelancer: spotlightFreelancer ? { ...spotlightFreelancer, id: freelancerId, freelancerId } : project?.freelancer || null,
        freelancerName: resolvedFreelancerName,
        freelancerAvatar: resolveFreelancerAvatarSrc(
          spotlightFreelancer,
          acceptedProposal?.freelancer,
          acceptedProposal,
        ),
        freelancerRole: resolvedFreelancerRole,
        freelancerInitial: getInitials(resolvedFreelancerName),
        budgetValue,
        budgetLabel: budgetValue > 0 ? formatINR(budgetValue) : "TBD",
        timelineLabel: timelineMeta.value,
        timelineDisplayLabel: timelineMeta.label,
        paymentPending: Boolean(dueInstallment) || rawStatus === "AWAITING_PAYMENT" || rawStatus === "PENDING_PAYMENT",
        initialPaymentPending: (Boolean(acceptedProposal) && dueInstallment?.sequence === 1) || rawStatus === "AWAITING_PAYMENT" || rawStatus === "PENDING_PAYMENT",
        awaitingFreelancerAcceptance: false,
        dueInstallment,
        progress: Number(project?.progress) || 0,
        paymentPlan,
        phases: Array.isArray(project?.phases) ? project.phases : [],
        milestones: Array.isArray(project?.milestones) ? project.milestones : [],
        phaseCount: Number(project?.phaseCount) || 0,
        currentPhaseIndex: Number(project?.currentPhaseIndex),
        completedTasks: project?.completedTasks ?? null,
        verifiedTasks: project?.verifiedTasks ?? null,
        customSop: project?.customSop ?? null,
        isSubAdminAssignment: Boolean(project?.isSubAdminAssignment) || isSubadminAssigned,
        paymentStatus: project?.paymentStatus || (isSubadminAssigned ? "BYPASSED_SUBADMIN" : "PAID"),
        isSubadminBypassed: isSubadminAssigned,
        sourceTitle: project?.title || serviceType || "",
        templateTitle: project?.title || serviceType || "",
      };
    })
    .filter(Boolean);

export const buildProjectCardModel = (project) => {
  const statusMeta = resolveProjectStatusMeta(project);
  const baseProgressValue = resolveProjectProgress(project);
  const phases = buildProjectPhases(project);
  const currentPhaseIndex = determineCurrentPhaseIndex(project, phases);
  const projectCompleted = isProjectFullyCompleted(project);
  const shouldPromotePendingStep =
    !projectCompleted &&
    !project.initialPaymentPending &&
    !project.awaitingFreelancerAcceptance;
  const currentPhase = phases[currentPhaseIndex] || {
    label: "Phase 1",
    subLabel: "Current phase",
    steps: [],
  };
  const currentPhaseCompleted = isPhaseMarkedComplete(currentPhase, currentPhase?.subLabel);
  const currentPhaseSteps = Array.isArray(currentPhase?.steps)
    ? currentPhase.steps.map((step, stepIndex, collection) => {
        const firstPendingIndex = collection.findIndex(
          (entry) => String(entry?.state || "").toLowerCase() !== "complete",
        );

        return {
          ...step,
          state:
            shouldPromotePendingStep &&
            !currentPhaseCompleted &&
            String(step?.state || "").toLowerCase() === "pending" &&
            firstPendingIndex === stepIndex
              ? "current"
              : step.state,
        };
      })
    : [];
  const phaseProgressValue = resolveCurrentPhaseProgress(
    currentPhase,
    currentPhaseSteps,
    baseProgressValue,
  );
  const totalPhases = Math.max(phases.length, 1);
  const derivedProgressValue =
    projectCompleted
      ? 100
      : Number.isFinite(currentPhaseIndex)
        ? clampProgress(
          ((Math.min(currentPhaseIndex, totalPhases - 1) + phaseProgressValue / 100) /
            totalPhases) *
            100,
        )
        : baseProgressValue;
  const phaseNumber = Math.min(currentPhaseIndex + 1, totalPhases);
  const currentPhaseCountLabel = `Phase ${phaseNumber} of ${totalPhases}`;

  if (project.paymentPending) {
    return {
      ...project,
      statusMeta,
      progressValue: derivedProgressValue,
      phaseProgressValue,
      currentPhaseIndex,
      currentPhaseCountLabel,
      currentPhase,
      currentPhaseSteps,
      dateLabel: project.timelineDisplayLabel || "Timeline",
      dateValue: project.timelineLabel || "To be finalized",
      actionType: "pay",
      actionHref: `/client/project/${project.id}`,
      actionLabel: `Pay ${project.dueInstallment?.percentage || project.paymentPlan?.installments?.[0]?.percentage || "20"}%`,
      actionTone: "amber",
    };
  }

  if (project.awaitingFreelancerAcceptance) {
    return {
      ...project,
      statusMeta,
      progressValue: derivedProgressValue,
      phaseProgressValue,
      currentPhaseIndex,
      currentPhaseCountLabel,
      currentPhase,
      currentPhaseSteps,
      dateLabel: project.timelineDisplayLabel || "Timeline",
      dateValue: project.timelineLabel || "To be finalized",
      actionType: "link",
      actionHref: `/client/proposal?projectId=${encodeURIComponent(project.id)}&tab=pending&action=view`,
      actionLabel: "Review Proposal",
      actionTone: "slate",
    };
  }

  if (projectCompleted) {
    return {
      ...project,
      statusMeta,
      progressValue: derivedProgressValue,
      phaseProgressValue,
      currentPhaseIndex,
      currentPhaseCountLabel,
      currentPhase,
      currentPhaseSteps,
      dateLabel: project.timelineDisplayLabel || "Timeline",
      dateValue: project.timelineLabel || "To be finalized",
      actionType: "link",
      actionHref: `/client/project/${project.id}`,
      actionLabel: "View Summary",
      actionTone: "emerald",
    };
  }

  return {
    ...project,
    statusMeta,
    progressValue: derivedProgressValue,
    phaseProgressValue,
    currentPhaseIndex,
    currentPhaseCountLabel,
    currentPhase,
    currentPhaseSteps,
    dateLabel: project.timelineDisplayLabel || "Timeline",
    dateValue: project.timelineLabel || "To be finalized",
    actionType: "link",
    actionHref: `/client/project/${project.id}`,
    actionLabel: "View Details",
    actionTone: "brand",
  };
};

export const ProjectCardSkeleton = ({ className }) => (
  <div
    className={cn(
      "rounded-[28px] border border-border bg-card p-4 sm:p-5 xl:p-6",
      className,
    )}
  >
    <Skeleton className="h-6 w-32 bg-white/8" />
    <Skeleton className="mt-5 h-10 w-56 bg-white/8" />
    <div className="mt-6 flex items-center gap-3">
      <Skeleton className="size-11 rounded-full bg-white/8" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-36 bg-white/8" />
        <Skeleton className="h-4 w-28 bg-white/8" />
      </div>
    </div>
    <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Skeleton className="h-24 rounded-[14px] bg-white/8" />
      <Skeleton className="h-24 rounded-[14px] bg-white/8" />
    </div>
    <Skeleton className="mt-7 h-2 w-full rounded-full bg-white/8" />
    <div className="mt-6 space-y-3">
      <Skeleton className="h-5 w-40 bg-white/8" />
      <Skeleton className="h-5 w-36 bg-white/8" />
      <Skeleton className="h-5 w-32 bg-white/8" />
    </div>
    <Skeleton className="mt-8 h-12 w-full rounded-[14px] bg-white/8" />
  </div>
);

const ProjectPhaseStep = ({ item }) => {
  const state = String(item?.state || "").toLowerCase();
  const isComplete = state === "complete";
  const isCurrent = state === "current" || state === "in_progress";
  const statusMeta = isComplete
    ? {
        label: "Completed",
        Icon: CheckCircle2,
        badgeClassName: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-[#4ade80]",
        textClassName: "text-foreground",
        iconClassName: "text-[#22c55e]",
      }
    : isCurrent
      ? {
          label: "In Progress",
          Icon: Clock3,
          badgeClassName: "border-primary/25 bg-primary/10 text-primary",
          textClassName: "text-foreground",
          iconClassName: "text-[var(--primary)]",
        }
      : {
          label: "Pending",
          Icon: Circle,
          badgeClassName: "border-border bg-muted/50 text-muted-foreground",
          textClassName: "text-muted-foreground",
          iconClassName: "text-muted-foreground",
        };
  const StatusIcon = statusMeta.Icon;

  return (
    <div className="flex w-full min-w-0 items-start justify-between gap-2.5 sm:items-center sm:gap-3">
      <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center sm:gap-3">
        <StatusIcon className={cn("mt-0.5 size-4 shrink-0 sm:mt-0 sm:size-5", statusMeta.iconClassName)} />

        <span
          title={item.title || item.label}
          className={cn(
            "block min-w-0 flex-1 text-[0.8rem] leading-4 line-clamp-2 sm:text-[0.88rem] sm:leading-5 sm:truncate",
            statusMeta.textClassName,
          )}
        >
          {item.title || item.label}
        </span>
      </div>

      <span
        className={cn(
          "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[0.56rem] font-semibold uppercase tracking-[0.1em] sm:px-2 sm:py-1 sm:text-[0.63rem] sm:tracking-[0.12em]",
          statusMeta.badgeClassName,
        )}
      >
        {statusMeta.label}
      </span>
    </div>
  );
};

export const ProjectProposalCard = ({
  project,
  onPay,
  isPaying,
  className,
  replaceSectionBadgeWithStatus = false,
  onViewFreelancer,
}) => {
  const [showPhaseDetails, setShowPhaseDetails] = useState(false);
  const [hasFreelancerAvatarError, setHasFreelancerAvatarError] = useState(false);
  const detailPanelRef = useRef(null);
  const actionSectionRef = useRef(null);
  const progressText = `${project.phaseProgressValue}%`;

  const detailPanelClassName =
    "border border-primary/10 bg-primary/[0.03] dark:bg-white/[0.02] shadow-none";
  const phaseSteps = Array.isArray(project.currentPhaseSteps) ? project.currentPhaseSteps : [];
  const actionClassName = cn(
    "flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-80",
    projectActionToneMap[project.actionTone] || projectActionToneMap.slate,
  );
  const canRenderFreelancerAvatar =
    Boolean(project.freelancerAvatar) && !hasFreelancerAvatarError;
  const statusBadge = (
    <span
      className={cn(
        "inline-flex h-6 min-w-0 max-w-full shrink items-center gap-1.5 justify-center whitespace-nowrap rounded-full border px-2.5 text-[8px] font-bold uppercase tracking-[0.12em] sm:h-6.5 sm:px-2.5 sm:text-[9px] sm:tracking-[0.12em]",
        projectStatusToneMap[project.statusMeta.tone] || projectStatusToneMap.slate,
      )}
      title={project.statusMeta.label}
    >
      {project.statusMeta.tone === "warning" && (
        <span className="size-1 shrink-0 rounded-full bg-primary animate-pulse" />
      )}
      {project.statusMeta.label}
    </span>
  );

  useEffect(() => {
    setHasFreelancerAvatarError(false);
  }, [project.freelancerAvatar]);

  useEffect(() => {
    if (!showPhaseDetails || typeof window === "undefined") {
      return undefined;
    }

    if (!window.matchMedia("(max-width: 1024px)").matches) {
      return undefined;
    }

    const frameId = window.requestAnimationFrame(() => {
      const detailRect = detailPanelRef.current?.getBoundingClientRect();
      const actionRect = actionSectionRef.current?.getBoundingClientRect();
      const safeTop = 88;
      const safeBottom = window.innerHeight - 112;

      if (detailRect && detailRect.top < safeTop) {
        window.scrollBy({
          top: detailRect.top - safeTop,
          behavior: "smooth",
        });
        return;
      }

      if (actionRect && actionRect.bottom > safeBottom) {
        window.scrollBy({
          top: actionRect.bottom - safeBottom,
          behavior: "smooth",
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [showPhaseDetails]);

  const handleFreelancerClick = (e) => {
    if (onViewFreelancer) {
      e.stopPropagation();
      const freelancerData =
        project.freelancer ||
        ({
          id: project.freelancerId,
          freelancerId: project.freelancerId,
          fullName: project.freelancerName,
          name: project.freelancerName,
          avatar: project.freelancerAvatar,
          jobTitle: project.freelancerRole,
        });
      onViewFreelancer(freelancerData);
    }
  };

  return (
    <article
      className={cn(
        "flex w-full max-w-full min-w-0 flex-col overflow-x-clip overflow-y-hidden rounded-[28px] border border-border bg-card p-4 transition-transform duration-200 hover:-translate-y-1 sm:p-5 xl:p-6",
        className,
      )}
    >
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-end">
          {statusBadge}
        </div>

        <div className="mt-3">
          <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground/80">
            Project Name
          </p>
          <h2 
            className="mt-1 text-[18px] font-semibold tracking-[-0.03em] text-foreground truncate"
            title={project.title}
          >
            {project.title}
          </h2>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <div
            className={cn(
              "flex items-center gap-2.5 flex-1 min-w-0 group/freelancer rounded-lg p-1 -ml-1 transition-all",
              onViewFreelancer && "cursor-pointer hover:bg-muted/60"
            )}
            onClick={handleFreelancerClick}
            role={onViewFreelancer ? "button" : undefined}
            tabIndex={onViewFreelancer ? 0 : undefined}
            onKeyDown={(e) => {
              if (onViewFreelancer && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                handleFreelancerClick(e);
              }
            }}
            title={onViewFreelancer ? `Click to view ${project.freelancerName}'s profile` : undefined}
          >
            <Avatar className="size-9 shrink-0 border border-border group-hover/freelancer:border-primary/50 transition-colors">
              {canRenderFreelancerAvatar ? (
                <img
                  src={project.freelancerAvatar}
                  alt={project.freelancerName}
                  referrerPolicy="no-referrer"
                  className="size-full object-cover"
                  onError={() => setHasFreelancerAvatarError(true)}
                />
              ) : null}
              {!canRenderFreelancerAvatar ? (
                <AvatarFallback className="bg-muted text-xs text-foreground font-semibold">
                  {project.freelancerInitial}
                </AvatarFallback>
              ) : null}
            </Avatar>

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground leading-tight group-hover/freelancer:text-primary transition-colors">
                {project.freelancerName}
              </p>
              <p className="truncate text-xs text-muted-foreground leading-tight mt-0.5">
                {project.freelancerRole}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end min-w-0 max-w-[45%]">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-muted-foreground/80 leading-none mb-1.5">
              Service
            </span>
            <span 
              className="text-right text-xs font-semibold text-primary truncate w-full"
              title={project.serviceType || project.sectionLabel}
            >
              {project.serviceType || project.sectionLabel}
            </span>
          </div>
        </div>

        <div className="mt-4 border-t border-border/60" />

        <button 
          type="button"
          onClick={() => setShowPhaseDetails((current) => !current)}
          aria-expanded={showPhaseDetails}
          aria-label={showPhaseDetails ? "Hide phase details" : "Show phase details"}
          className="group mt-7 flex w-full flex-wrap items-center justify-between gap-3 text-left outline-none"
        >
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors group-hover:text-foreground">
            Current Phase Progress
            <ChevronDown
              className={cn(
                "size-4 transition-transform duration-200",
                showPhaseDetails ? "rotate-180" : "rotate-0",
              )}
            />
          </span>
          <span className="text-sm font-semibold text-[var(--primary)]">{progressText}</span>
        </button>

        <div className="mt-3 h-2 rounded-full bg-muted dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${project.phaseProgressValue}%` }}
          />
        </div>

        <div
          ref={detailPanelRef}
          className={cn(
            "mt-5 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[18px] p-3 sm:p-3.5",
            detailPanelClassName,
          )}
        >
              <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Current Phase
                </p>
                <span className="shrink-0 self-start rounded-full border border-border bg-muted/50 px-2 py-1 text-[0.63rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground sm:self-auto">
                  {project.currentPhaseCountLabel}
                </span>
              </div>
              <p
                title={project.currentPhase?.label || "Phase 1"}
                className="mt-2 line-clamp-2 text-[0.98rem] font-semibold tracking-[-0.02em] text-foreground sm:line-clamp-1"
              >
                {project.currentPhase?.label || "Phase 1"}
              </p>
              {project.currentPhase?.subLabel ? (
                <p
                  title={project.currentPhase.subLabel}
                  className="mt-1 text-sm text-muted-foreground sm:truncate"
                >
                  {project.currentPhase.subLabel}
                </p>
              ) : null}

          {showPhaseDetails ? (
            <>
              {phaseSteps.length > 0 ? (
                <div className="mt-3 max-h-[104px] min-w-0 space-y-2 overflow-y-auto pr-1 [scrollbar-color:rgba(255,255,255,0.16)_transparent] [scrollbar-width:thin] [overscroll-behavior:contain] touch-pan-y [&::-webkit-overflow-scrolling:touch] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/[0.14]">
                  {phaseSteps.map((step) => (
                    <ProjectPhaseStep
                      key={`${project.id}-${step.id || step.title}`}
                      item={step}
                    />
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  No subpoints are available for this phase yet.
                </p>
              )}
            </>
          ) : null}
        </div>

        <div ref={actionSectionRef} className="mt-auto min-w-0 pt-5 sm:pt-6">
          {project.actionType === "pay" ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onPay(project)}
                disabled={isPaying}
                className={actionClassName}
              >
                {isPaying ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <CreditCard className="mr-2 size-4" />
                    {project.actionLabel}
                  </>
                )}
              </button>

              <Link
                to={project.actionHref || `/client/project/${project.id}`}
                className={cn(
                  "flex w-full items-center justify-center rounded-full px-4 py-3 text-sm font-semibold transition-colors",
                  projectActionToneMap.slate,
                )}
              >
                View Details
              </Link>
            </div>
          ) : (
            <Link to={project.actionHref} className={actionClassName}>
              {project.actionLabel}
            </Link>
          )}
        </div>
      </div>
    </article>
  );
};

const EmptyProjectsState = ({
  title = "No projects yet",
  description = "Active and pending collaborations will appear here once freelancers accept your proposals.",
  showAction = true,
}) => (
  <div className="rounded-[28px] border border-border bg-card p-8 text-center">
    <div className="mx-auto flex max-w-md flex-col items-center">
      <div className="flex size-16 items-center justify-center rounded-full bg-white/[0.06] text-[#94a3b8]">
        <ClipboardList className="size-7" />
      </div>
      <h2 className="mt-6 text-[1.35rem] font-semibold tracking-[-0.03em] text-foreground">
        {title}
      </h2>
      <p className="mt-3 text-sm leading-6 text-[#94a3b8]">
        {description}
      </p>
      {showAction ? (
        <Link
          to="/client/proposal"
          className="mt-6 inline-flex items-center justify-center rounded-full bg-[var(--primary)] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-primary/80 dark:text-[#141414]"
        >
          Create New Proposal
        </Link>
      ) : null}
    </div>
  </div>
);

const ProjectCarouselDots = ({ count, activeIndex, onSelect, ariaLabel }) => {
  if (count <= 1) return null;

  const maxVisible = 5;
  let start = 0;
  let end = count;

  if (count > maxVisible) {
    start = Math.max(0, activeIndex - 2);
    end = start + maxVisible;
    if (end > count) {
      end = count;
      start = Math.max(0, end - maxVisible);
    }
  }

  return (
    <div className="mt-2.5 flex items-center justify-center gap-1.5 h-3" aria-label={ariaLabel}>
      {Array.from({ length: count }, (_, index) => {
        if (count > maxVisible && (index < start || index >= end)) {
          return null;
        }

        const isActive = index === activeIndex;

        let scaleClass = "scale-100";
        if (count > maxVisible) {
          const isFirstVisible = index === start;
          const isLastVisible = index === end - 1;
          const hasMoreBefore = start > 0;
          const hasMoreAfter = end < count;

          if ((isFirstVisible && hasMoreBefore) || (isLastVisible && hasMoreAfter)) {
            scaleClass = "scale-[0.6]";
          } else if (
            (index === start + 1 && hasMoreBefore) ||
            (index === end - 2 && hasMoreAfter)
          ) {
            scaleClass = "scale-[0.8]";
          }
        }

        return (
          <button
            key={`client-project-carousel-dot-${index}`}
            type="button"
            onClick={() => onSelect(index)}
            aria-label={`Go to project ${index + 1}`}
            aria-pressed={isActive}
            className={cn(
              "h-1.5 rounded-full transition-all duration-300 shrink-0",
              scaleClass,
              isActive
                ? "w-6 bg-primary shadow-[0_0_0_1px_hsl(var(--primary)/0.32)]"
                : "w-1.5 bg-primary/20 hover:bg-primary/40",
            )}
          />
        );
      })}
    </div>
  );
};

const ClientProjects = () => {
  const { authFetch, isAuthenticated, user } = useAuth();
  const isMobile = useIsMobile();
  const { unreadCount } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [processingProjectId, setProcessingProjectId] = useState(null);
  const [projectCarouselApi, setProjectCarouselApi] = useState(null);
  const [canGoToPreviousProject, setCanGoToPreviousProject] = useState(false);
  const [canGoToNextProject, setCanGoToNextProject] = useState(false);
  const [projectCarouselSnapCount, setProjectCarouselSnapCount] = useState(0);
  const [activeProjectSnap, setActiveProjectSnap] = useState(0);
  const [activeFilter, setActiveFilter] = useState("ongoing");
  const hasUserSelectedFilterRef = React.useRef(false);
  const requestedFilter = String(searchParams.get("filter") || "").toLowerCase();
  const hasRequestedFilter = projectFilterKeys.has(requestedFilter);

  const loadProjects = useCallback(async () => {
    setIsLoading(true);

    try {
      const response = await authFetch("/projects");
      const payload = await response.json().catch(() => null);
      const remote = Array.isArray(payload?.data) ? payload.data : [];
      setProjects(normalizeClientProjects(remote));
    } catch (error) {
      console.error("Failed to load projects from API:", error);
      setProjects([]);
    } finally {
      setIsLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void loadProjects();
  }, [isAuthenticated, loadProjects]);

  useEffect(() => {
    if (!hasRequestedFilter) {
      hasUserSelectedFilterRef.current = false;
      setActiveFilter("ongoing");
      return;
    }

    hasUserSelectedFilterRef.current = true;
    setActiveFilter(requestedFilter);
  }, [hasRequestedFilter, requestedFilter]);

  const handleApproveAndPay = useCallback(
    async (project) => {
      if (!project?.id) return;

      setProcessingProjectId(project.id);

      try {
        const paymentResult = await processProjectInstallmentPayment({
          authFetch,
          projectId: project.id,
          description: `${project.dueInstallment?.label || "Project payment"} for ${
            project.title || "project"
          }`,
        });

        toast.success(paymentResult?.message || "Payment completed successfully.");
        await loadProjects();
      } catch (error) {
        console.error("Project payment failed:", error);
        toast.error(error?.message || "Failed to process payment");
      } finally {
        setProcessingProjectId(null);
      }
    },
    [authFetch, loadProjects],
  );

  const headerDisplayName = useMemo(() => getDisplayName(user), [user]);
  const projectCards = useMemo(
    () => projects.map((project) => buildProjectCardModel(project)),
    [projects],
  );
  const ongoingProjectCount = useMemo(
    () =>
      projectCards.filter((project) => project.statusMeta.label !== "Completed").length,
    [projectCards],
  );
  const completedProjectCount = useMemo(
    () =>
      projectCards.filter((project) => project.statusMeta.label === "Completed").length,
    [projectCards],
  );
  const visibleProjectCards = useMemo(
    () =>
      projectCards.filter((project) =>
        activeFilter === "completed"
          ? project.statusMeta.label === "Completed"
          : project.statusMeta.label !== "Completed",
      ),
    [activeFilter, projectCards],
  );
  const shouldUseProjectCarousel = isMobile && visibleProjectCards.length > 1;

  useEffect(() => {
    if (!projectCarouselApi || !shouldUseProjectCarousel) {
      setCanGoToPreviousProject(false);
      setCanGoToNextProject(false);
      setProjectCarouselSnapCount(0);
      setActiveProjectSnap(0);
      return undefined;
    }

    const syncProjectCarouselState = () => {
      setCanGoToPreviousProject(projectCarouselApi.canScrollPrev());
      setCanGoToNextProject(projectCarouselApi.canScrollNext());
      setProjectCarouselSnapCount(projectCarouselApi.scrollSnapList().length);
      setActiveProjectSnap(projectCarouselApi.selectedScrollSnap());
    };

    syncProjectCarouselState();
    projectCarouselApi.on("select", syncProjectCarouselState);
    projectCarouselApi.on("reInit", syncProjectCarouselState);

    return () => {
      projectCarouselApi.off("select", syncProjectCarouselState);
      projectCarouselApi.off("reInit", syncProjectCarouselState);
    };
  }, [projectCarouselApi, shouldUseProjectCarousel]);

  useEffect(() => {
    if (isLoading) return;
    if (hasUserSelectedFilterRef.current) return;

    if (activeFilter === "ongoing" && ongoingProjectCount === 0 && completedProjectCount > 0) {
      setActiveFilter("completed");
    }

    if (activeFilter === "completed" && completedProjectCount === 0 && ongoingProjectCount > 0) {
      setActiveFilter("ongoing");
    }
  }, [activeFilter, completedProjectCount, isLoading, ongoingProjectCount]);
  const handleSelectFilter = useCallback(
    (nextFilter) => {
      hasUserSelectedFilterRef.current = true;
      setActiveFilter(nextFilter);
      setSearchParams((currentParams) => {
        const nextParams = new URLSearchParams(currentParams);
        nextParams.set("filter", nextFilter);
        return nextParams;
      });
    },
    [setSearchParams],
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen w-full max-w-[1536px] flex-col px-4 sm:px-6 lg:px-[40px] xl:w-[94%] xl:max-w-none">
        <ClientWorkspaceHeader
          profile={{
            avatar: user?.avatar,
            name: headerDisplayName,
            email: resolveUserSecondaryLabel(user),
            initial: getInitials(headerDisplayName),
          }}
          activeWorkspaceKey="projects"
          unreadCount={unreadCount}
        />

        <main className="flex-1 pb-12">
          <ClientPageHeader
            title="Project Proposals"
            dateLabel={false}
            actions={
              <div className="inline-flex h-auto w-full max-w-[22rem] flex-nowrap items-stretch gap-1 rounded-[32px] border border-border bg-background p-1 shadow-none sm:w-auto sm:max-w-none sm:gap-2 sm:p-1.5">
                {projectFilterOptions.map((option) => {
                  const count =
                    option.key === "completed" ? completedProjectCount : ongoingProjectCount;
                  const isActive = activeFilter === option.key;

                  return (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => handleSelectFilter(option.key)}
                      className={cn(
                        "h-10 min-w-0 basis-0 flex-1 whitespace-nowrap rounded-full border border-transparent px-2.5 text-center text-[0.68rem] font-semibold tracking-[-0.01em] transition sm:h-11 sm:basis-auto sm:flex-none sm:px-5 sm:text-[0.95rem] sm:tracking-normal",
                        isActive
                          ? "border-[var(--primary)]/70 bg-[var(--primary)] text-[#141414]"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {option.label} ({count})
                    </button>
                  );
                })}
              </div>
            }
          />

          <section className="mt-12">
            {isLoading ? (
              <div className="grid items-start gap-5 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
                {[1, 2, 3].map((item) => (
                  <ProjectCardSkeleton key={item} />
                ))}
              </div>
            ) : visibleProjectCards.length > 0 ? (
              shouldUseProjectCarousel ? (
                <div className="w-full">
                  <Carousel
                    setApi={setProjectCarouselApi}
                    opts={{
                      align: "start",
                      containScroll: "trimSnaps",
                      slidesToScroll: 1,
                      duration: 34,
                    }}
                    className="w-full"
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="absolute left-0 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 size-8 rounded-full border border-border bg-background/95 text-foreground shadow-none hover:bg-background hover:text-foreground disabled:opacity-100 disabled:text-muted-foreground md:hidden"
                      onClick={() => projectCarouselApi?.scrollPrev()}
                      disabled={!canGoToPreviousProject}
                      aria-label="Show previous project"
                    >
                      <ChevronLeft className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="absolute right-0 top-1/2 z-10 translate-x-1/2 -translate-y-1/2 size-8 rounded-full border border-border bg-background/95 text-foreground shadow-none hover:bg-background hover:text-foreground disabled:opacity-100 disabled:text-muted-foreground md:hidden"
                      onClick={() => projectCarouselApi?.scrollNext()}
                      disabled={!canGoToNextProject}
                      aria-label="Show next project"
                    >
                      <ChevronRight className="size-4" />
                    </Button>

                    <CarouselContent className="items-start [backface-visibility:hidden] [will-change:transform]">
                      {visibleProjectCards.map((project) => (
                        <CarouselItem key={project.id} className="pt-1">
                          <ProjectProposalCard
                            project={project}
                            onPay={handleApproveAndPay}
                            isPaying={processingProjectId === project.id}
                          />
                        </CarouselItem>
                      ))}
                    </CarouselContent>
                  </Carousel>

                  <ProjectCarouselDots
                    count={projectCarouselSnapCount}
                    activeIndex={activeProjectSnap}
                    onSelect={(index) => projectCarouselApi?.scrollTo(index)}
                    ariaLabel="Project carousel pagination"
                  />
                </div>
              ) : (
                <div className="grid items-start gap-5 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
                  {visibleProjectCards.map((project) => (
                    <ProjectProposalCard
                      key={project.id}
                      project={project}
                      onPay={handleApproveAndPay}
                      isPaying={processingProjectId === project.id}
                    />
                  ))}
                </div>
              )
            ) : projectCards.length > 0 ? (
              <EmptyProjectsState
                title={
                  activeFilter === "completed"
                    ? "No completed projects yet"
                    : "No ongoing projects right now"
                }
                description={
                  activeFilter === "completed"
                    ? "Completed projects will appear here after final delivery and payment closure."
                    : "Projects appear here after a freelancer accepts your proposal."
                }
                showAction={false}
              />
            ) : (
              <EmptyProjectsState />
            )}
          </section>
        </main>

        <ClientDashboardFooter variant="workspace" />
      </div>
    </div>
  );
};

export default ClientProjects;

