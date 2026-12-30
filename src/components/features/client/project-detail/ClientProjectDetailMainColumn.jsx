import { useEffect, useRef, useState } from "react";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Circle from "lucide-react/dist/esm/icons/circle";
import Clock from "lucide-react/dist/esm/icons/clock";
import CreditCard from "lucide-react/dist/esm/icons/credit-card";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Globe from "lucide-react/dist/esm/icons/globe";
import Settings from "lucide-react/dist/esm/icons/settings";
import Files from "lucide-react/dist/esm/icons/files";
import Palette from "lucide-react/dist/esm/icons/palette";
import Cloud from "lucide-react/dist/esm/icons/cloud";
import Code2 from "lucide-react/dist/esm/icons/code-2";
import Terminal from "lucide-react/dist/esm/icons/terminal";
import Database from "lucide-react/dist/esm/icons/database";
import HelpCircle from "lucide-react/dist/esm/icons/help-circle";
import Briefcase from "lucide-react/dist/esm/icons/briefcase";
import Layers from "lucide-react/dist/esm/icons/layers";
import PenTool from "lucide-react/dist/esm/icons/pen-tool";
import Image from "lucide-react/dist/esm/icons/image";
import AIQualityAuditCard from "./AIQualityAuditCard";
import Zap from "lucide-react/dist/esm/icons/zap";


const getMetadataIcon = (label) => {
  const normalized = String(label || "").toLowerCase();
  if (normalized.includes("website type") || normalized.includes("type")) {
    return Globe;
  }
  if (normalized.includes("build")) {
    return Settings;
  }
  if (normalized.includes("page")) {
    return Files;
  }
  if (normalized.includes("design") || normalized.includes("style")) {
    return Palette;
  }
  if (normalized.includes("hosting")) {
    return Cloud;
  }
  if (normalized.includes("frontend") || normalized.includes("framework") || normalized.includes("tech stack")) {
    return Code2;
  }
  if (normalized.includes("backend") || normalized.includes("technology")) {
    return Terminal;
  }
  if (normalized.includes("database")) {
    return Database;
  }
  if (normalized.includes("timeline") || normalized.includes("time") || normalized.includes("duration")) {
    return Clock;
  }
  if (normalized.includes("reference") || normalized.includes("asset") || normalized.includes("image")) {
    return Image;
  }
  if (normalized.includes("engagement") || normalized.includes("model") || normalized.includes("business")) {
    return Briefcase;
  }
  if (normalized.includes("volume") || normalized.includes("quantity") || normalized.includes("size") || normalized.includes("count")) {
    return Layers;
  }
  if (normalized.includes("creative") || normalized.includes("art")) {
    return PenTool;
  }
  return HelpCircle;
};
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/shared/lib/utils";

const ClientProjectDetailMainColumn = ({
  project,
  paymentPlan,
  projectDetailSnapshot,
  insetPanelClassName,
  panelClassName,
  eyebrowClassName,
  subheadingClassName,
  overallProgress,
  derivedPhases,
  derivedTasks,
  canMarkProjectCompleted,
  showLegacyCompletionPrompt,
  showProjectCompletionMilestone,
  projectCompletionMilestonePhaseId,
  handleMarkProjectCompleted,
  isCompletingProject,
  isInitialPaymentDue,
  dueInstallment,
  handlePayDueInstallment,
  isProcessingInstallment,
  isInitialPaymentPaid,
  initialInstallment,
  currentActivePhase,
  tasksByPhase,
  phaseGateInstallmentsByPhase,
  getPhaseIcon,
  isProjectCompleted,
  handleTaskClick,
  verifyingTaskIds,
  getTaskVerificationLockReason,
  promptVerifyTask,
  formatINR,
}) => {
  const [expandedPhaseId, setExpandedPhaseId] = useState(() =>
    currentActivePhase?.id != null ? String(currentActivePhase.id) : "",
  );
  const [isSpecificationsOpen, setIsSpecificationsOpen] = useState(true);
  const [isDeliverablesOpen, setIsDeliverablesOpen] = useState(true);
  const lastActivePhaseIdRef = useRef(currentActivePhase?.id != null ? String(currentActivePhase.id) : "");

  useEffect(() => {
    const activePhaseId =
      currentActivePhase?.id != null ? String(currentActivePhase.id) : "";

    if (activePhaseId !== lastActivePhaseIdRef.current) {
      setExpandedPhaseId(activePhaseId);
      lastActivePhaseIdRef.current = activePhaseId;
    }
  }, [currentActivePhase?.id]);

  return (
    <div className="space-y-4">
    <Card className={panelClassName}>
      <CardHeader className="pb-3">
        <CardTitle className={eyebrowClassName}>
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75"></span>
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary"></span>
            </span>
            <span>Overview</span>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0 space-y-6">
        <div className="px-2 py-1">
          <p className="text-justify text-sm leading-7 text-muted-foreground dark:text-[#d4d4d8]">
            {projectDetailSnapshot.overview ||
              "Project scope, priorities, and delivery context will appear here once the brief is fully structured."}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {[
            { label: "Service Type", value: projectDetailSnapshot.service },
            { label: "Budget", value: projectDetailSnapshot.budget },
            { label: "Timeline", value: projectDetailSnapshot.timeline },
          ].map((item) => (
            <div
              key={item.label}
              className={cn(
                `${insetPanelClassName} min-w-0 !bg-card`,
                item.label === "Timeline" ? "col-span-2 lg:col-span-1" : "",
              )}
            >
              <p className={eyebrowClassName}>{item.label}</p>
              <p className="mt-3 break-words text-sm font-semibold tracking-[-0.02em] text-foreground dark:text-white sm:text-[15px]">
                {item.value || "Not specified"}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>

    {(() => {
      const filteredSpecs = projectDetailSnapshot.websiteDetails.filter((item) => {
        if (!projectDetailSnapshot.deliverablesItems.length) return true;
        const normalizedLabel = item.label.toLowerCase();
        return ![
          "deliverables",
          "features/deliverables included",
          "pages & features",
        ].includes(normalizedLabel);
      });

      if (filteredSpecs.length === 0) return null;

      return (
        <Card className={panelClassName}>
          <CardHeader className="px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
            <button
              type="button"
              onClick={() => setIsSpecificationsOpen((current) => !current)}
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={isSpecificationsOpen}
            >
              <CardTitle className={eyebrowClassName}>Specifications</CardTitle>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                  isSpecificationsOpen ? "rotate-180" : "",
                )}
              />
            </button>
          </CardHeader>
          {isSpecificationsOpen ? (
            <CardContent className="px-4 pb-4 pt-1 sm:px-6 sm:pb-6">
            <div className="flex flex-col gap-3.5">
              {filteredSpecs.map((item) => {
                const IconComponent = getMetadataIcon(item.label);
                return (
                  <div
                    key={item.label}
                    className="flex items-center gap-4 rounded-[16px] border border-border/50 bg-muted/30 px-4 py-3.5 dark:border-white/[0.04] dark:bg-[#262626]/40"
                  >
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-primary/15 dark:text-primary">
                      <IconComponent className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[0.66rem] font-bold uppercase tracking-[0.15em] text-muted-foreground/80 dark:text-white/45">
                        {item.label}
                      </p>
                      <p className="whitespace-pre-line break-words text-[13px] font-medium leading-snug text-foreground/90 dark:text-white/90">
                        {item.value || "Not specified"}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            </CardContent>
          ) : null}
        </Card>
      );
    })()}

    {projectDetailSnapshot?.externalLink && (
      <AIQualityAuditCard
        projectId={projectDetailSnapshot.id}
        panelClassName={panelClassName}
        eyebrowClassName={eyebrowClassName}
        subheadingClassName={subheadingClassName}
        isFreelancer={false}
      />
    )}

    <Card className={panelClassName}>
      <CardHeader className="px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
        <button
          type="button"
          onClick={() => setIsDeliverablesOpen((current) => !current)}
          className="flex w-full items-center justify-between gap-3 text-left"
          aria-expanded={isDeliverablesOpen}
        >
          <CardTitle className={eyebrowClassName}>Features & Deliverables</CardTitle>
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
              isDeliverablesOpen ? "rotate-180" : "",
            )}
          />
        </button>
      </CardHeader>
      {isDeliverablesOpen ? (
        <CardContent className="pt-0">
        {projectDetailSnapshot.deliverablesItems.length > 0 ? (
          <ul className="space-y-2 px-2 pb-2">
            {projectDetailSnapshot.deliverablesItems.map((item, index) => (
              <li
                key={index}
                className="flex items-start gap-2 text-sm leading-6 text-foreground/85 dark:text-[#e4e4e7]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-2 pb-1 text-sm leading-7 text-muted-foreground dark:text-[#d4d4d8]">
              Feature and deliverable details will appear once the brief is
              structured.
            </p>
          )}
        </CardContent>
      ) : null}
      </Card>

    <Card className={panelClassName}>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-6 pt-5 px-6">
        <CardTitle className={eyebrowClassName}>Project Progress</CardTitle>
        <span className="ml-auto text-right text-[1.1rem] font-semibold leading-tight whitespace-nowrap text-primary">
          {Math.round(overallProgress)}% Complete
        </span>
      </CardHeader>
      <CardContent className="space-y-8 px-6 pb-6 pt-0">
        <div className="relative pt-2">
          <div className="h-[6px] w-full overflow-hidden rounded-full bg-muted-foreground/15 dark:bg-white/[0.06]">
            <div
              className="h-full rounded-full bg-primary/10 transition-all duration-300"
              style={{ width: `${overallProgress}%` }}
            />
          </div>
          <div
            className="absolute top-1/2 h-3.5 w-3.5 -translate-y-[calc(50%-4px)] rounded-full bg-white border border-border dark:border-transparent shadow-sm dark:shadow-[0_0_8px_rgba(255,255,255,0.8)] transition-all duration-300"
            style={{ left: `calc(${overallProgress}% - 7px)` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => {
            const phase = derivedPhases[index];
            const phaseValue = phase?.id != null ? String(phase.id) : "";
            const isCompleted = phase?.status === "completed";
            const isActive = phase?.status === "in-progress";
            const isPending = !isCompleted && !isActive;
            const isExpanded = phaseValue !== "" && expandedPhaseId === phaseValue;

            return (
              <button
                type="button"
                key={phase?.id || `phase-${index}`}
                onClick={() => {
                  if (!phaseValue) return;
                  setExpandedPhaseId(phaseValue);
                }}
                aria-expanded={isExpanded}
                className={cn(
                  "relative flex w-full flex-col justify-between overflow-hidden rounded-[20px] border border-border dark:border-white/[0.08] bg-card p-3.5 sm:p-5 text-left transition-all",
                  phaseValue
                    ? isExpanded
                      ? "cursor-pointer border-border dark:border-white/[0.14] ring-1 ring-border/50 dark:ring-white/[0.10] hover:border-border dark:hover:border-white/[0.14] hover:ring-border/50 dark:hover:ring-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 dark:focus-visible:ring-white/20 focus-visible:ring-offset-0"
                      : "cursor-pointer hover:border-border dark:hover:border-white/[0.14] hover:ring-1 hover:ring-border/50 dark:hover:ring-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 dark:focus-visible:ring-white/20 focus-visible:ring-offset-0"
                    : "",
                  isCompleted ? "shadow-[inset_2px_0_0_0_#10b981]" : "",
                )}
              >
                <div>
                  <div
                    className="mb-2 text-[0.68rem] font-bold uppercase tracking-[0.15em] text-muted-foreground"
                  >
                    Phase {index + 1}
                  </div>
                  <div
                    className="mb-2 sm:mb-4 text-[13px] sm:text-[15px] font-semibold leading-[1.3] sm:leading-[1.4] text-foreground dark:text-white"
                  >
                    {phase?.name || "Phase"}
                  </div>
                </div>
                <div
                  className={`flex items-center gap-2 text-[13px] font-semibold ${
                    isCompleted
                      ? "text-emerald-500"
                      : isActive
                        ? "text-[var(--primary)]"
                        : "text-muted-foreground"
                  }`}
                >
                  {isCompleted ? <CheckCircle2 className="h-4 w-4" /> : null}
                  {isActive ? <Clock className="h-4 w-4" /> : null}
                  {isCompleted
                    ? "Completed"
                    : isActive
                      ? "In progress"
                      : "Pending"}
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>

    <Card className={panelClassName}>
      <CardHeader className="pb-3">
        <CardTitle className={eyebrowClassName}>Project Tasks</CardTitle>
        <CardDescription className={subheadingClassName}>
          {derivedTasks.filter((task) => task.verified).length} of{" "}
          {derivedTasks.length} tasks verified
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
        {showLegacyCompletionPrompt ? (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-600 dark:text-emerald-400">
                  Final Step
                </p>
                <p className="mt-1 text-sm text-foreground">
                  All phases are verified. Mark this project as completed to lock
                  further changes.
                </p>
              </div>
              <Button
                size="sm"
                className="h-8 px-3 sm:self-end"
                onClick={handleMarkProjectCompleted}
                disabled={isCompletingProject}
              >
                {isCompletingProject ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                )}
                {isCompletingProject ? "Saving" : "Mark Project Completed"}
              </Button>
            </div>
          </div>
        ) : null}

        {paymentPlan?.isSubadminBypassed || project?.paymentStatus === "BYPASSED_SUBADMIN" || project?.isSubAdminAssignment ? (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50/80 px-4 py-3">
            <div className="flex items-start gap-2.5">
              <Zap className="mt-0.5 h-4 w-4 fill-amber-600 text-amber-600 shrink-0" />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-900">
                  Subadmin Direct Project Bypass (₹0 Cost)
                </p>
                <p className="mt-0.5 text-xs text-amber-800">
                  All payment gateway requirements have been bypassed by Subadmin. Project is fully active &amp; <strong className="text-emerald-700">IN_PROGRESS</strong>.
                </p>
              </div>
            </div>
          </div>
        ) : isInitialPaymentDue ? (
          <div className="mb-4 rounded-xl border border-primary/20/30 bg-primary/10/10 px-4 py-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-primary">
                  Payment Required Before Phase 1
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {dueInstallment?.label || "Initial project payment"} is due to
                  unlock Phase 1 tasks.
                </p>
              </div>
              <Button
                size="sm"
                onClick={handlePayDueInstallment}
                disabled={isProcessingInstallment}
                className="h-8 px-3 sm:self-end"
              >
                {isProcessingInstallment ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CreditCard className="mr-1 h-3.5 w-3.5" />
                )}
                {isProcessingInstallment
                  ? "Processing"
                  : `Pay ${dueInstallment?.percentage || ""}%`}
              </Button>
            </div>
          </div>
        ) : null}

        {isInitialPaymentPaid ? (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-600 dark:text-emerald-400">
                  Initial Payment Confirmed
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {initialInstallment?.label ||
                    `Initial ${initialInstallment?.percentage || 20}% payment`} is
                  completed. Phase 1 is unlocked.
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {projectDetailSnapshot.isSopApprovedByPM === false ? (
          <div className="mt-4 rounded-2xl border border-dashed border-amber-200 bg-amber-50/50 p-8 flex flex-col items-center justify-center text-center">
            <HelpCircle className="h-10 w-10 text-amber-500 mb-4" />
            <h4 className="text-base font-semibold text-amber-900">SOP Pending Project Manager Approval</h4>
            <p className="text-sm text-amber-700 mt-2 max-w-md">The Project Manager is currently finalizing the project phases and tasks. You will be able to proceed and view tasks once it is approved.</p>
          </div>
        ) : (
        <Accordion
          type="single"
          collapsible
          value={expandedPhaseId || undefined}
          onValueChange={setExpandedPhaseId}
          className="w-full"
        >
          {tasksByPhase.map((phaseGroup) => {
            const phaseInstallments =
              phaseGateInstallmentsByPhase[String(phaseGroup.phaseId)] || [];
            const shouldShowPhaseMilestones =
              phaseGroup.phaseStatus === "completed" &&
              phaseInstallments.length > 0;
            const shouldShowProjectCompletionPrompt =
              showProjectCompletionMilestone &&
              String(projectCompletionMilestonePhaseId) ===
                String(phaseGroup.phaseId);
            const shouldShowPhaseFooter =
              shouldShowPhaseMilestones || shouldShowProjectCompletionPrompt;

            return (
              <div key={phaseGroup.phaseId}>
                <AccordionItem
                  value={String(phaseGroup.phaseId)}
                  className="border-border/60"
                >
                  <AccordionTrigger className="py-3 hover:no-underline">
                    <div className="flex flex-1 items-center gap-3">
                      {getPhaseIcon(phaseGroup.phaseStatus)}
                      <div className="flex-1 text-left">
                        <div className="text-sm font-semibold text-foreground">
                          Phase {phaseGroup.phaseId}: {phaseGroup.phaseName}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {
                            phaseGroup.tasks.filter((task) => task.verified)
                              .length
                          }{" "}
                          of {phaseGroup.tasks.length} verified
                        </div>
                      </div>
                      <Badge
                        variant={
                          phaseGroup.phaseStatus === "completed"
                            ? "default"
                            : "outline"
                        }
                        className={
                          phaseGroup.phaseStatus === "completed"
                            ? "bg-emerald-500 text-white"
                            : ""
                        }
                      >
                        {phaseGroup.phaseStatus === "completed"
                          ? "Completed"
                          : phaseGroup.phaseStatus === "in-progress"
                            ? "In Progress"
                            : "Pending"}
                      </Badge>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-2 pt-2">
                      {phaseGroup.tasks.map((task) => {
                        const isTaskVerificationPending =
                          verifyingTaskIds.has(task.uniqueKey);
                        const taskVerificationLockReason =
                          getTaskVerificationLockReason?.(task.uniqueKey);
                        const isTaskVerificationDisabled =
                          Boolean(taskVerificationLockReason) ||
                          isTaskVerificationPending;

                        return (
                          <div
                            key={task.uniqueKey}
                            className={`flex items-center gap-3 rounded-lg border border-border/60 bg-card p-3 transition-colors ${
                              phaseGroup.isLocked || isProjectCompleted || task.isHeld
                                ? "pointer-events-none bg-muted/50 opacity-50"
                                : "cursor-pointer hover:bg-accent/60"
                            }`}
                            onClick={(event) =>
                              !phaseGroup.isLocked &&
                              !isProjectCompleted &&
                              !task.isHeld &&
                              handleTaskClick(event, task.uniqueKey)
                            }
                          >
                            {task.status === "completed" ? (
                              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />
                            ) : (
                              <Circle className="h-5 w-5 shrink-0 text-muted-foreground" />
                            )}
                            <span
                              className={`flex-1 text-sm flex items-center gap-2 ${
                                task.status === "completed"
                                  ? "line-through text-muted-foreground"
                                  : "text-foreground"
                              }`}
                            >
                              <span>{task.title}</span>
                              {phaseGroup.isLocked ? (
                                <span className="inline-block text-xs font-medium text-primary no-underline">
                                  {phaseGroup.isPaymentLocked
                                    ? "(Payment required)"
                                    : phaseGroup.isHistoricalLock
                                      ? "(Locked after next phase started)"
                                      : "(Locked)"}
                                </span>
                              ) : task.isHeld ? (
                                <Badge variant="outline" className="bg-red-50 text-red-600 border-red-200 uppercase text-[9px] tracking-wider py-0 px-1.5 h-4">
                                  On Hold
                                </Badge>
                              ) : task.verified && task.approvedByPm ? (
                                <span className="inline-block text-xs font-medium text-emerald-600 no-underline">
                                  (Approved by project manager)
                                </span>
                              ) : null}
                            </span>
                            {task.status === "completed" ? (
                              <Button
                                size="sm"
                                variant={task.verified ? "default" : "outline"}
                                disabled={
                                  phaseGroup.isLocked ||
                                  isProjectCompleted ||
                                  isTaskVerificationDisabled ||
                                  task.isHeld
                                }
                                title={
                                  isTaskVerificationPending
                                    ? "Saving verification..."
                                    : taskVerificationLockReason ||
                                      (task.verified
                                        ? "Remove verification"
                                        : "Verify task")
                                }
                                className={`h-7 px-3 text-xs transition-all ${
                                  task.verified
                                    ? "border-transparent bg-emerald-500 text-white hover:bg-emerald-600"
                                    : "border-primary text-primary hover:bg-primary/10"
                                }`}
                                onClick={(event) =>
                                  !phaseGroup.isLocked &&
                                  !isTaskVerificationDisabled &&
                                  promptVerifyTask(
                                    event,
                                    task.uniqueKey,
                                    task.title,
                                    task.verified,
                                  )
                                }
                              >
                                {isTaskVerificationPending ? (
                                  <>
                                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                    Saving
                                  </>
                                ) : task.verified ? (
                                  "Verified"
                                ) : (
                                  "Verify"
                                )}
                              </Button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </AccordionContent>
                </AccordionItem>

                {shouldShowPhaseFooter ? (
                  <div className="mt-4 space-y-3 border-b border-border/60 pb-4">
                    {shouldShowPhaseMilestones
                      ? phaseInstallments.map((installment) => {
                      const isDueNow = Boolean(installment?.isDue);
                      const isPaid = Boolean(installment?.isPaid);
                      const canPayInstallment =
                        isDueNow &&
                        dueInstallment?.sequence === installment.sequence;
                      const milestoneStatusLabel = isPaid
                        ? "Paid"
                        : isDueNow
                          ? "Due now"
                          : "Scheduled";

                      return (
                        <div
                          key={`installment-${phaseGroup.phaseId}-${installment.sequence}`}
                          className={cn(
                            "rounded-2xl border p-4 pb-5 transition-colors sm:rounded-xl sm:px-3.5 sm:py-2",
                            isPaid
                              ? "border-emerald-500/30 bg-emerald-500/10"
                              : isDueNow
                                ? "border-emerald-500/30 bg-accent/90"
                                : "border-border/60 bg-accent/65",
                          )}
                        >
                          <div className="space-y-3 sm:grid sm:gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                            <div className="flex items-start gap-3 sm:items-center sm:gap-2">
                              <div
                                className={cn(
                                  "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border sm:mt-0 sm:h-8 sm:w-8",
                                  isPaid || isDueNow
                                    ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                                    : "border-border/60 bg-background/70 text-muted-foreground",
                                )}
                              >
                                <CreditCard className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
                                    Payment Milestone
                                  </p>
                                  <Badge
                                    variant={isDueNow ? "secondary" : "outline"}
                                    className={cn(
                                      "shrink-0 sm:hidden",
                                      isPaid
                                        ? "border-emerald-500/20 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-500"
                                        : isDueNow
                                          ? "border-emerald-500/20 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                          : "border-border/60 bg-background/70 text-muted-foreground",
                                    )}
                                  >
                                    {milestoneStatusLabel}
                                  </Badge>
                                </div>
                                <p className="pt-1 text-[15px] font-semibold leading-snug text-foreground">
                                  {installment.label}
                                </p>
                                <div className="pt-1.5">
                                  <span className="inline-flex items-center rounded-full border border-border/50 bg-background/50 px-2 py-0 text-[10px] font-medium leading-5 text-muted-foreground">
                                    <span className="sm:hidden">
                                      {installment.percentage}% budget
                                    </span>
                                    <span className="hidden sm:inline">
                                      {installment.percentage}% of project budget
                                    </span>
                                  </span>
                                </div>
                              </div>
                              <Badge
                                variant={isDueNow ? "secondary" : "outline"}
                                className={cn(
                                  "hidden shrink-0 sm:inline-flex sm:self-center",
                                  isPaid
                                    ? "border-emerald-500/20 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-500"
                                    : isDueNow
                                      ? "border-emerald-500/20 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                      : "border-border/60 bg-background/70 text-muted-foreground",
                                )}
                              >
                                {milestoneStatusLabel}
                              </Badge>
                            </div>

                            <div className="border-t border-border/50 pt-3 sm:min-w-[118px] sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 sm:block">
                                <div className="text-left sm:text-right">
                                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                                    Amount
                                  </p>
                                  <p className="text-base font-semibold leading-tight text-foreground sm:text-[17px]">
                                    {formatINR(installment.amount || 0)}
                                  </p>
                                </div>

                                <p className="text-[13px] leading-snug text-muted-foreground sm:hidden">
                                  {installment.dueLabel ||
                                    "This payment unlocks once the phase is fully completed."}
                                </p>
                              </div>

                              <div className="mt-2 flex items-center justify-start sm:mt-1 sm:justify-end">
                                {canPayInstallment ? (
                                  <Button
                                    size="sm"
                                    className="h-7 w-fit px-2.5 text-[11px] sm:self-end"
                                    onClick={handlePayDueInstallment}
                                    disabled={isProcessingInstallment}
                                  >
                                    {isProcessingInstallment ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <CreditCard className="h-3 w-3" />
                                    )}
                                    {isProcessingInstallment
                                      ? "Processing"
                                      : `Pay ${installment.percentage}%`}
                                  </Button>
                                ) : null}
                              </div>
                            </div>

                            <p className="hidden border-t border-border/50 pt-3 text-[13px] leading-snug text-muted-foreground sm:col-span-2 sm:block sm:pt-2.5">
                              {installment.dueLabel ||
                                "This payment unlocks once the phase is fully completed."}
                            </p>
                          </div>
                          </div>
                        );
                      })
                      : null}

                    {shouldShowProjectCompletionPrompt ? (
                      <div className="rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2 transition-colors">
                        <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                          <div className="flex items-start gap-2 sm:items-center">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/12 text-primary">
                              <CheckCircle2 className="h-3 w-3" />
                            </div>
                            <div className="min-w-0 flex-1 space-y-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
                                  Project Completion Approval
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                <p className="text-sm font-semibold leading-tight text-foreground sm:text-[15px]">
                                  Final payment received. Approval required to close the project.
                                </p>
                                <Badge
                                  variant="secondary"
                                  className="border-primary/40 bg-primary/10 px-2 py-0 text-[10px] font-medium leading-5 text-primary"
                                >
                                  Client Approval Required
                                </Badge>
                              </div>
                              <p className="pt-0.5 text-xs leading-snug text-muted-foreground sm:text-[13px]">
                                The project will stay active until you approve completion.
                                Once confirmed, it will be marked completed and further
                                changes will be locked.
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1 sm:items-end">
                            <Button
                              size="sm"
                              className="h-7 w-fit px-2.5 text-[11px] sm:self-end"
                              onClick={handleMarkProjectCompleted}
                              disabled={!canMarkProjectCompleted || isCompletingProject}
                            >
                              {isCompletingProject ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3 w-3" />
                              )}
                              {isCompletingProject
                                ? "Saving"
                                : "Mark Project Completed"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </Accordion>
        )}
      </CardContent>
    </Card>
    </div>
  );
};

export default ClientProjectDetailMainColumn;

