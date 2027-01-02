import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link, useNavigate, useSearchParams } from "react-router-dom";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import CalendarPlus from "lucide-react/dist/esm/icons/calendar-plus";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import FreelancerProfileDialog from "@/components/features/client/dashboard/FreelancerProfileDialog";
import { getSopFromTitle } from "@/shared/data/sopTemplates";
import { SopEditorDialog } from "@/modules/project-manager/components/SopEditorDialog";
import { AiPmStartCard } from "@/modules/project-manager/components/AiPmStartCard";
import ChangeExpertDialog from "@/components/features/admin/ChangeExpertDialog"; // WS-E
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import {
  formatDateTimeIST,
  formatDayTimeIST,
  formatRupees,
  formatTimeIST,
  timeAgo,
} from "@/modules/project-manager/lib/pm-plain";
import { pickNextStep, projectBadge, readProjectFacts } from "@/modules/project-manager/lib/pm-project-next-step";
import {
  CLOSURE_ITEMS,
  PROJECT_TABS,
  missingClosureLabels,
  tabFromQuery,
  tabPurpose,
} from "@/modules/project-manager/lib/pm-project-view";
import { normalizeRequirementsText, parseRequirementsIntoSections } from "@/modules/project-manager/lib/pm-project-brief";
import { paidSoFar } from "@/modules/project-manager/lib/pm-project-price";
import { describeAudience } from "@/modules/project-manager/lib/pm-files-display";
import {
  checkChatFile,
  sendProjectMessage as sendProjectMessageWithFile,
  uploadChatFile,
} from "@/modules/project-manager/services/pm-files-api";
import { isUsableMeetingLink } from "@/shared/lib/pm-workspace";
import { NextStepCard } from "@/modules/project-manager/components/project/NextStepCard";
import { ProjectActionsMenu } from "@/modules/project-manager/components/project/ProjectActionsMenu";
import { ProjectOverviewPanel } from "@/modules/project-manager/components/project/ProjectOverviewPanel";
import { WorkPlanPanel } from "@/modules/project-manager/components/project/WorkPlanPanel";
import { ProjectPaymentsPanel } from "@/modules/project-manager/components/project/ProjectPaymentsPanel";
import { ChatComposer, ChatMessageList } from "@/modules/project-manager/components/project/ProjectChat";
import { ClosurePanel } from "@/modules/project-manager/components/project/ClosurePanel";
import { ScheduleMeetingDialog } from "@/modules/project-manager/components/project/ScheduleMeetingDialog";
import { EscalateDialog } from "@/modules/project-manager/components/project/EscalateDialog";
import { EditProjectDialog } from "@/modules/project-manager/components/project/EditProjectDialog";
import { ChangePriceDialog } from "@/modules/project-manager/components/project/ChangePriceDialog";
import { PauseResumeDialog } from "@/modules/project-manager/components/project/PauseResumeDialog";
import { ClientProfileDialog, ProjectBriefDialog } from "@/modules/project-manager/components/project/ProjectBriefDialogs";
import { ProjectHealthCard } from "@/modules/project-manager/components/project/ProjectHealthCard";
import { ManagerHistoryList } from "@/modules/project-manager/components/project/ManagerHistoryList";
import { AssignPmDialog } from "@/modules/project-manager/components/assign/AssignPmDialog";
import { canAssignPm } from "@/modules/project-manager/lib/pm-assign"; // round 7 (S3)
import { clientPagePath, expertPagePath } from "@/modules/project-manager/services/pm-people-api"; // round 7 (S3)
import { GiveBackToAiButton } from "@/modules/project-manager/components/assign/GiveBackToAiButton";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { defaultSopTaskRole } from "@/shared/lib/sop-task-roles";
import { partBlockers } from "@/shared/lib/project-attention"; // round 7 (S1)
import {
  AI_MANAGER_LABEL,
  managedByText,
  pmProjectHealthApi,
} from "@/modules/project-manager/services/pm-project-health-api";


const FINISHED_REASON = "This project is finished.";

// The calm look for the AI project manager card (AiPmStartCard is shared, so it is styled from here):
// no outer margin and the page's card colours; its Start button is an outline button (buttonVariant).
const AI_PM_CARD_CLASS = "empty:hidden [&>div]:mb-0 [&>div]:rounded-2xl [&>div]:border-border/70 [&>div]:bg-card";

const latestTime = (...values) => {
  const times = values.map((value) => new Date(value || "").getTime()).filter((time) => Number.isFinite(time));
  return times.length ? new Date(Math.max(...times)) : null;
};

function TabIntro({ value }) {
  const text = tabPurpose(value);
  return text ? <p className="text-sm text-muted-foreground">{text}</p> : null;
}

const ProjectDetailsPage = () => {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { authFetch, user } = useAuth();
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [messageScope, setMessageScope] = useState("BOTH");
  const [pendingFile, setPendingFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [clientProfileOpen, setClientProfileOpen] = useState(false);
  const [freelancerProfileOpen, setFreelancerProfileOpen] = useState(false);
  const [projectSummaryOpen, setProjectSummaryOpen] = useState(false);
  const [meetingDialogOpen, setMeetingDialogOpen] = useState(false);
  const [sopEditorOpen, setSopEditorOpen] = useState(false);
  const [escalateOpen, setEscalateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [priceOpen, setPriceOpen] = useState(false);
  const [pauseDialog, setPauseDialog] = useState({ open: false, mode: "pause" });
  const [assignOpen, setAssignOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closureBlockers, setClosureBlockers] = useState([]);
  const [activePhaseValue, setActivePhaseValue] = useState("");
  const [approvingTaskKey, setApprovingTaskKey] = useState(null);
  const milestoneAccordionRef = useRef(null);
  const [checklist, setChecklist] = useState({
    sourceCodeTransferred: false,
    documentationFinalized: false,
    credentialsShared: false,
    finalFilesDelivered: false,
    noPendingIssues: false,
  });

  const details = useAsyncResource(
    () => pmApi.getProjectDetails(authFetch, projectId),
    [authFetch, projectId]
  );
  // The project record (GET /projects/:id): its real status (paused, completed), deadline, payment
  // plan and manager. The page still works from the details above when it cannot be read.
  const record = useAsyncResource(
    () => pmApi.getProjectRecord(authFetch, projectId).catch(() => null),
    [authFetch, projectId]
  );
  const messages = useAsyncResource(
    () => pmApi.getProjectMessages(authFetch, projectId),
    [authFetch, projectId]
  );
  const notifications = useAsyncResource(
    () => pmApi.getNotifications(authFetch),
    [authFetch]
  );
  // All meetings, so one set for next month also shows here (the list keeps only upcoming ones of this project).
  const meetings = useAsyncResource(
    () => pmApi.getMeetings(authFetch, { view: "all" }),
    [authFetch]
  );

  // The shared project health (GET /pm/projects/:id/health): who the work waits on, tasks done of
  // all tasks, open issues, drafts, silent and who manages the project, the same as every other PM
  // page. null when the server has none yet (404) or it could not be read: the page then keeps its
  // own counts (parts done, per-part "Blocked by").
  const healthResource = useAsyncResource(
    () => pmProjectHealthApi.getHealth(authFetch, projectId).catch(() => null),
    [authFetch, projectId]
  );
  // Who managed the project, from when and why (null on an older server: the list is hidden).
  const managerHistory = useAsyncResource(
    () => pmProjectHealthApi.getManagerHistory(authFetch, projectId).catch(() => null),
    [authFetch, projectId]
  );
  // The AI project manager entry of this project, if the AI runs here (status, taken over).
  const aiProjects = useAsyncResource(
    () => aiPmApi.listProjects(authFetch).catch(() => null),
    [authFetch]
  );

  const refreshDetails = () => details.refresh().catch(() => null);
  const refreshMessages = () => messages.refresh().catch(() => null);
  const refreshHealth = () => healthResource.silentRefresh().catch(() => null);
  const reloadProject = () => {
    refreshDetails();
    record.refresh().catch(() => null);
    refreshHealth();
  };
  const reloadManager = () => {
    reloadProject();
    managerHistory.silentRefresh().catch(() => null);
    aiProjects.silentRefresh().catch(() => null);
  };

  useEffect(() => {
    if (details.data?.handoverChecklist) {
        setChecklist(prev => ({ ...prev, ...details.data.handoverChecklist }));
    }
  }, [details.data]);

  // ?tab= keeps the open tab in the address, so a link or a reload opens the same tab.
  const activeTab = tabFromQuery(searchParams);
  const setActiveTab = useCallback(
    (value) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (!value || value === "overview") next.delete("tab");
          else next.set("tab", value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // The refunds link (?refund=1) opens Payments; writing the tab keeps it open when the refund window closes.
  useEffect(() => {
    if (searchParams.get("refund") === "1" && !searchParams.get("tab")) {
      setActiveTab("payments");
    }
  }, [searchParams, setActiveTab]);

  const handlePickFile = (file) => {
    const check = checkChatFile(file);
    if (!check.ok) {
      toast.error(check.message);
      return;
    }
    setPendingFile({ file, uploaded: null });
  };

  const handleRemoveFile = () => {
    if (sending) return;
    setPendingFile(null);
  };

  const handleSendMessage = async () => {
    if (sending) return;
    const draftFile = pendingFile;
    if (!composer.trim() && !draftFile) return;

    // Everyone and no file: the same call as always.
    if (messageScope === "BOTH" && !draftFile) {
      setSending(true);
      try {
          await pmApi.sendProjectMessage(authFetch, projectId, composer);
          setComposer("");
          refreshMessages();
          toast.success("Message sent");
      } catch (e) {
          toast.error(e.message || "Failed to send message");
      } finally {
          setSending(false);
      }
      return;
    }

    if (messageScope === "FREELANCER" && !freelancerProfile) {
      toast.error("No expert works on this project yet. Choose Everyone or Client only.");
      return;
    }

    const text = composer.trim();
    setSending(true);
    let attachment = draftFile?.uploaded || null;
    try {
      if (draftFile && !attachment) {
        setUploading(true);
        try {
          attachment = await uploadChatFile(authFetch, draftFile.file);
        } catch (uploadError) {
          toast.error("The file could not be uploaded", {
            description: `${uploadError?.message || "Please try again."} Your message is still here.`,
          });
          return;
        } finally {
          setUploading(false);
        }
        // Keep the upload, so trying again does not send the file up twice.
        setPendingFile((current) => (current?.file === draftFile.file ? { ...current, uploaded: attachment } : current));
      }

      const result = await sendProjectMessageWithFile(authFetch, projectId, {
        content: text,
        attachment,
        scope: messageScope,
      });

      if (attachment && !result.attachmentSaved) {
        // The text went out but the server did not keep the file: keep the file to send again.
        if (text) setComposer("");
        toast.error("The file was not attached", {
          description: text
            ? "Your text was sent, but the server did not keep the file. The file is still here, so you can send it again later."
            : "The server did not keep the file. It is still here, so you can send it again later.",
        });
      } else {
        setComposer("");
        setPendingFile(null);
        toast.success("Message sent");
      }
      refreshMessages();
    } catch (error) {
      if (attachment && Number(error?.status) === 400) {
        toast.error("The message with the file was not sent", {
          description: `${error.message || "The server refused it."} Your message and file are still here.`,
        });
      } else {
        toast.error(error?.message || "The message was not sent.", {
          description: "Your message is still here. Please try again.",
        });
      }
    } finally {
      setSending(false);
    }
  };

  const handleApproveMilestone = async (phase) => {
    try {
        await pmApi.approveMilestone(authFetch, projectId, phase, "Approved via PM Dashboard");
        refreshDetails();
        toast.success(`Part ${phase} approved`);
    } catch (e) {
        toast.error(e.message || "The part could not be approved.");
    }
  };

  const handleFinalizeHandover = async () => {
    if (closing) return;
    setClosing(true);
    try {
        const result = await pmApi.finalizeHandover(authFetch, projectId, checklist);
        setClosureBlockers([]);
        if (result?.completed === true) {
            if (result.alreadyCompleted) {
                toast.info(result.message || "This project is already completed.");
            } else {
                const warnings = Array.isArray(result.warnings) ? result.warnings.filter(Boolean) : [];
                toast.success(
                    result.message || "Project closed and marked as completed.",
                    warnings.length ? { description: warnings.join(" ") } : undefined
                );
            }
            reloadProject();
        } else if (result?.completed === false) {
            const missingLabels = missingClosureLabels(result.missing);
            toast.info("Checklist saved. The project is still open.", {
                description: missingLabels.length
                    ? `Still missing: ${missingLabels.join(", ")}.`
                    : result.message,
            });
        } else {
            toast.success(result?.message || "Checklist saved.");
            refreshDetails();
        }
    } catch (e) {
        const blockers = e?.payload?.details?.blockers;
        setClosureBlockers(Array.isArray(blockers) ? blockers.filter((item) => typeof item === "string" && item.trim()) : []);
        toast.error("The project was not closed.", {
            description: e.message || "The checklist could not be saved.",
        });
    } finally {
        setClosing(false);
    }
  };

  const handleViewFreelancerProfile = () => {
    if (!viewingFreelancerProfile) {
      toast.info("The expert's profile is not available yet.");
      return;
    }
    setFreelancerProfileOpen(true);
  };

  const handleViewClientProfile = () => {
    const hasClientData = Boolean(
      clientProfile?.clientName || clientProfile?.id || clientProfile?.email
    );
    if (!hasClientData) {
      toast.info("The client's profile is not available yet.");
      return;
    }
    setClientProfileOpen(true);
  };

  const handleViewProject = () => {
    setProjectSummaryOpen(true);
  };

  // round 7 (S2): no "approve / pause the work plan" (user decision: no project manager approval of the plan).

  const handleApproveTask = async (taskId, phaseId) => {
    const taskKey = `${phaseId}-${taskId}`;
    if (approvingTaskKey) return;
    setApprovingTaskKey(taskKey);
    try {
      await pmApi.approveTask(authFetch, projectId, { taskId, phaseId });
      toast.success("Task approved. The client now sees it as checked.");
      refreshDetails();
    } catch (err) {
      toast.error(err.message || "The task could not be approved.");
    } finally {
      setApprovingTaskKey(null);
    }
  };

  const handleHoldTask = async (taskId, phaseId, isHeld) => {
    const previousData = details.data;
    if (previousData?.project?.customSop?.tasks) {
      const newTasks = previousData.project.customSop.tasks.map((t) => {
        if (String(t.id) === String(taskId) && String(t.phase) === String(phaseId)) {
          return { ...t, isHeld };
        }
        return t;
      });
      details.setData({
        ...previousData,
        project: {
          ...previousData.project,
          customSop: {
            ...previousData.project.customSop,
            tasks: newTasks,
          },
        },
      });
    }

    try {
      await pmApi.holdTask(authFetch, projectId, { taskId, phaseId, isHeld });
      toast.success(isHeld ? "Task put on hold." : "Hold ended. The task is open again.");
    } catch (err) {
      if (previousData) {
        details.setData(previousData);
      }
      toast.error(err.message || "The task could not be changed.");
    }
  };

  const project = details.data?.project || {};
  const projectRecord = record.data && typeof record.data === "object" ? record.data : null;
  const clientProfile = details.data?.clientProfile || {};
  // The API may send "Not specified" when there is no company: then nothing is shown.
  const clientCompany = (() => {
    const company = String(clientProfile.company || "").trim();
    return company && !/^not specified$/i.test(company) ? company : "";
  })();
  const serverChecklist = details.data?.handoverChecklist || null;
  // All items are saved as true only by a closure that completed the project.
  const isProjectClosed = Boolean(serverChecklist) && CLOSURE_ITEMS.every((item) => serverChecklist[item.key] === true);
  const allClosureItemsChecked = CLOSURE_ITEMS.every((item) => Boolean(checklist[item.key]));
  const wantsChangeExpert = searchParams.get("changeExpert") === "1";
  const dismissChangeExpertNotice = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("changeExpert");
    setSearchParams(next, { replace: true });
  };
  const rawFreelancer = details.data?.freelancerProfile || details.data?.freelancer || null;

  const freelancerProfile = useMemo(() => {
    if (rawFreelancer) {
      const name = rawFreelancer.freelancerName || rawFreelancer.fullName || rawFreelancer.name || "Expert";
      return {
        ...rawFreelancer,
        id: rawFreelancer.id || "",
        freelancerName: name,
        avatar: rawFreelancer.avatar || "",
        rating: Number(rawFreelancer.rating || 0),
        reviewsCount: Number(rawFreelancer.reviewsCount || rawFreelancer.reviewCount || 0),
        skills: Array.isArray(rawFreelancer.skills) ? rawFreelancer.skills : [],
        email: rawFreelancer.email || "",
      };
    }

    const proj = details.data?.project || {};
    const proposals = Array.isArray(details.data?.proposals)
      ? details.data.proposals
      : Array.isArray(proj.proposals)
      ? proj.proposals
      : [];

    const acceptedProposal =
      proposals.find((p) => String(p?.status || "").toUpperCase() === "ACCEPTED") ||
      proposals.find((p) => String(p?.status || "").toUpperCase() === "REPLACED") ||
      proposals.find((p) => p?.freelancer);

    const fallbackFreelancer = proj.freelancer || proj.assignedFreelancer || acceptedProposal?.freelancer;

    if (fallbackFreelancer) {
      const name =
        typeof fallbackFreelancer === "string"
          ? fallbackFreelancer
          : fallbackFreelancer.fullName || fallbackFreelancer.name || fallbackFreelancer.freelancerName || "Expert";

      if (name && name !== "Unassigned") {
        return {
          id: typeof fallbackFreelancer === "object" ? fallbackFreelancer.id || "" : "",
          freelancerName: name,
          avatar: typeof fallbackFreelancer === "object" ? fallbackFreelancer.avatar || "" : "",
          rating: typeof fallbackFreelancer === "object" ? Number(fallbackFreelancer.rating || 0) : 0,
          reviewsCount: typeof fallbackFreelancer === "object" ? Number(fallbackFreelancer.reviewsCount || 0) : 0,
          skills: typeof fallbackFreelancer === "object" && Array.isArray(fallbackFreelancer.skills) ? fallbackFreelancer.skills : [],
          email: typeof fallbackFreelancer === "object" ? fallbackFreelancer.email || "" : "",
        };
      }
    }

    return null;
  }, [rawFreelancer, details.data]);
  const requirementsText = useMemo(
    () =>
      normalizeRequirementsText(
        clientProfile.requirements || project.description || ""
      ),
    [clientProfile.requirements, project.description]
  );
  const requirementsSections = useMemo(
    () => parseRequirementsIntoSections(requirementsText || ""),
    [requirementsText]
  );
  const freelancerAssignmentHistory = Array.isArray(details.data?.freelancerAssignmentHistory)
    ? details.data.freelancerAssignmentHistory
    : [];
  const viewingFreelancerProfile = useMemo(() => {
    if (!freelancerProfile) return null;

    const skills = Array.isArray(freelancerProfile.skills)
      ? freelancerProfile.skills
      : [];
    const portfolioProjects = Array.isArray(freelancerProfile.portfolioProjects)
      ? freelancerProfile.portfolioProjects
      : [];
    const displayName = freelancerProfile.freelancerName || "Expert";

    return {
      id: freelancerProfile.id || "",
      fullName: displayName,
      name: displayName,
      avatar: freelancerProfile.avatar || "",
      rating: Number(freelancerProfile.rating || 0),
      reviewCount: Number(freelancerProfile.reviewsCount || 0),
      reviewsCount: Number(freelancerProfile.reviewsCount || 0),
      skills,
      portfolio: freelancerProfile.portfolio || "",
      freelancerProjects: portfolioProjects,
      profileDetails: {
        role: "Expert",
        fullName: displayName,
        skills,
        experienceYears: Number(freelancerProfile.experienceYears || 0),
        portfolio: freelancerProfile.portfolio || "",
        portfolioProjects,
      },
    };
  }, [freelancerProfile]);
  const milestoneRows = useMemo(
    () => (Array.isArray(details.data?.milestones) ? details.data.milestones : []),
    [details.data?.milestones]
  );
  const conversationRows = messages.data?.messages || [];
  const recentAlerts = notifications.data?.recentAlerts;
  const projectMeetings = useMemo(() => {
    const rows = Array.isArray(meetings.data?.meetings) ? meetings.data.meetings : [];
    const now = Date.now();
    return rows
      .filter((meeting) => String(meeting?.projectId || "") === String(projectId || ""))
      .filter((meeting) => !["REJECTED", "CANCELLED"].includes(String(meeting?.status || "").toUpperCase()))
      .filter((meeting) => {
        const endsAt = new Date(meeting?.endsAt || meeting?.startsAt).getTime();
        return Number.isNaN(endsAt) || endsAt >= now;
      })
      .sort((left, right) => new Date(left.startsAt) - new Date(right.startsAt));
  }, [meetings.data?.meetings, projectId]);

  const projectNotifications = useMemo(() => {
    const normalizedProjectId = String(projectId || "");
    const alerts = Array.isArray(recentAlerts) ? recentAlerts : [];
    return alerts.filter((alert) => {
      if (!alert || typeof alert !== "object") return false;
      const payload = alert.data;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
      const relatedProjectId =
        payload.projectId ?? payload.relatedProjectId ?? payload.project?.id;
      return String(relatedProjectId || "") === normalizedProjectId;
    });
  }, [recentAlerts, projectId]);

  const sopTemplate = useMemo(() => project?.customSop || getSopFromTitle(project.title), [project?.customSop, project.title]);
  const completedTaskSet = useMemo(() => {
    let tasks = project?.completedTasks;
    if (typeof tasks === "string") {
      try {
        tasks = JSON.parse(tasks);
      } catch {
        tasks = [];
      }
    }
    return new Set(Array.isArray(tasks) ? tasks : []);
  }, [project?.completedTasks]);
  const verifiedTaskSet = useMemo(() => {
    let tasks = project?.verifiedTasks;
    if (typeof tasks === "string") {
      try {
        tasks = JSON.parse(tasks);
      } catch {
        tasks = [];
      }
    }
    return new Set(Array.isArray(tasks) ? tasks : []);
  }, [project?.verifiedTasks]);

  const managerName = projectRecord?.manager?.fullName || "";
  const assigneeNames = useMemo(
    () => ({
      CLIENT: clientProfile.clientName || "Client",
      FREELANCER: freelancerProfile?.freelancerName || "No expert yet",
      PROJECT_MANAGER: managerName || user?.fullName || "Project manager",
    }),
    [clientProfile.clientName, freelancerProfile?.freelancerName, managerName, user?.fullName]
  );

  const sopTaskRows = useMemo(() => {
    const tasks = Array.isArray(sopTemplate?.tasks) ? sopTemplate.tasks : [];

    return tasks.map((task, index) => {
      const key = `${task.phase}-${task.id}`;
      const isVerified = verifiedTaskSet.has(key);
      const isCompleted = completedTaskSet.has(key);
      // The same rule as the AI project manager and the project health (src/shared/lib/sop-task-roles.js).
      const leadRole = task.assignedRole || defaultSopTaskRole(task.phase);
      const phaseName =
        sopTemplate?.phases?.find((phase) => String(phase.id) === String(task.phase))?.name ||
        `Part ${task.phase}`;

      return {
        id: key,
        originalTaskId: task.id,
        serial: index + 1,
        phaseId: task.phase,
        phaseName: String(phaseName).replace(/\s*\(\s*Phase-\d+\s*\)/i, "").trim(),
        title: task.title,
        leadRole,
        leadName: assigneeNames[leadRole],
        timeline: task.timeline,
        status: isVerified ? "VERIFIED" : isCompleted ? "COMPLETED" : "PENDING",
        isHeld: !!task.isHeld,
      };
    });
  }, [assigneeNames, completedTaskSet, sopTemplate, verifiedTaskSet]);

  const roleProgressRows = useMemo(() => {
    const roleOrder = ["CLIENT", "FREELANCER", "PROJECT_MANAGER"];
    return roleOrder.map((role) => {
      const roleTasks = sopTaskRows.filter((task) => task.leadRole === role);
      const verified = roleTasks.filter((task) => task.status === "VERIFIED").length;
      const completed = roleTasks.filter((task) => task.status === "COMPLETED").length;
      const pending = roleTasks.filter((task) => task.status === "PENDING").length;

      return {
        role,
        assignee: assigneeNames[role] || role,
        total: roleTasks.length,
        verified,
        completed,
        pending,
      };
    });
  }, [assigneeNames, sopTaskRows]);

  const totalTaskSummary = useMemo(() => {
    const verified = sopTaskRows.filter((task) => task.status === "VERIFIED").length;
    const completed = sopTaskRows.filter((task) => task.status === "COMPLETED").length;
    const pending = sopTaskRows.filter((task) => task.status === "PENDING").length;

    return {
      role: "ALL",
      assignee: "Everyone",
      total: sopTaskRows.length,
      verified,
      completed,
      pending,
    };
  }, [sopTaskRows]);

  // round 7 (S1): one blocker for the whole plan, the same person Home and the Overview name
  // (src/shared/lib/project-attention.js). The server's health decides; the page's own task rows only
  // when there is none. Later parts wait for the current part; earlier parts block nothing.
  const planHealth = healthResource.data?.health || null;
  const hasExpertHired = Boolean(freelancerProfile);
  const planBlockers = useMemo(() => {
    const sopPhases = Array.isArray(sopTemplate?.phases) ? sopTemplate.phases : [];
    const phaseOrder = (sopPhases.length ? sopPhases.map((phase) => phase?.id) : milestoneRows.map((milestone) => milestone.phase))
      .map((id) => String(id ?? "").trim())
      .filter(Boolean);
    return partBlockers({ phaseOrder, health: planHealth, rows: sopTaskRows, hasExpert: hasExpertHired });
  }, [sopTemplate?.phases, milestoneRows, planHealth, sopTaskRows, hasExpertHired]);

  const phaseInsightRows = useMemo(() => {
    const blockerNames = {
      CLIENT: assigneeNames.CLIENT,
      EXPERT: hasExpertHired ? assigneeNames.FREELANCER : "No expert yet",
      PM: assigneeNames.PROJECT_MANAGER,
    };
    const blockerNotes = {
      CLIENT: "This part waits for the client: an approval, a payment or something they must send.",
      EXPERT: "This part waits for the expert's work.",
      PM: hasExpertHired ? "This part waits for the project manager." : "This part waits for the project manager to hire an expert.",
    };
    const currentMilestone = milestoneRows.find((milestone) => String(milestone.phase ?? "") === String(planBlockers.currentPhaseId ?? ""));
    const currentPartName = currentMilestone
      ? String(currentMilestone.title || "").trim() || `Part ${currentMilestone.phase}`
      : "";
    const tasksByPhase = sopTaskRows.reduce((acc, task) => {
      const phaseKey = String(task.phaseId || "");
      if (!acc[phaseKey]) acc[phaseKey] = [];
      acc[phaseKey].push(task);
      return acc;
    }, {});

    return milestoneRows.map((milestone) => {
      const phaseKey = String(milestone.phase || "");
      const allPhaseTasks = tasksByPhase[phaseKey] || [];
      const phaseTasks = allPhaseTasks.filter((task) => !task.isHeld);
      const verifiedCount = phaseTasks.filter((task) => task.status === "VERIFIED").length;
      const completedPendingVerification = phaseTasks.filter((task) => task.status === "COMPLETED");
      const pendingTasks = phaseTasks.filter((task) => task.status === "PENDING");
      const pendingLeads = Array.from(new Set(pendingTasks.map((task) => task.leadName).filter(Boolean)));

      // Everyone this part waits on, by the shared rule: a done task that is not checked waits on the
      // client; a task still to do waits on its lead. Both are named when both hold, so the part never
      // blames only one side.
      // round 7 (S1): "Blocked by" names one person, from planBlockers (the same as Home and the Overview).
      let stuckOn = "Nothing";
      let stuckNote = "All tasks in this part are clear.";
      const notes = [];
      if (completedPendingVerification.length > 0) {
        notes.push(`${completedPendingVerification.length} ${completedPendingVerification.length === 1 ? "task is" : "tasks are"} done and waiting for a check by the client.`);
      }
      if (pendingTasks.length > 0) {
        notes.push(`${pendingTasks.length} ${pendingTasks.length === 1 ? "task" : "tasks"} still to do in this part${pendingLeads.length ? ` (${pendingLeads.join(", ")})` : ""}.`);
      }
      const part = planBlockers.parts[phaseKey] || null;
      if (part?.state === "current" && part.party) {
        stuckOn = blockerNames[part.party] || "The people on this part";
        stuckNote = notes.join(" ") || blockerNotes[part.party] || "";
      } else if (part?.state === "later" && currentPartName) {
        stuckOn = currentPartName;
        stuckNote = `This part starts after "${currentPartName}" is done.${notes.length ? ` ${notes.join(" ")}` : ""}`;
      } else if (notes.length) {
        stuckOn = "Nobody right now"; // round 7: not "Nothing" beside open tasks
        stuckNote = notes.join(" "); // open tasks, but the project waits on nobody (not started, paused)
      }

      return {
        ...milestone,
        tasks: allPhaseTasks,
        totalTasks: phaseTasks.length,
        verifiedCount,
        stuckOn,
        stuckNote,
        verifierName: clientProfile.clientName || "Client",
      };
    });
  }, [milestoneRows, sopTaskRows, clientProfile.clientName, assigneeNames, hasExpertHired, planBlockers]);

  useEffect(() => {
    if (phaseInsightRows.length === 0) {
      setActivePhaseValue("");
      return;
    }

    setActivePhaseValue((currentValue) => {
      if (
        currentValue &&
        phaseInsightRows.some((row) => `phase-${row.phase}` === currentValue)
      ) {
        return currentValue;
      }
      return `phase-${phaseInsightRows[0].phase}`;
    });
  }, [phaseInsightRows]);

  useEffect(() => {
    if (!activePhaseValue) return;

    const handleOutsideClick = (event) => {
      const wrapper = milestoneAccordionRef.current;
      if (wrapper && !wrapper.contains(event.target)) {
        setActivePhaseValue("");
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [activePhaseValue]);

  const completedPhases = useMemo(
    () =>
      phaseInsightRows.filter(
        (milestone) =>
          milestone.status === "Approved" || milestone.status === "Completed"
      ).length,
    [phaseInsightRows]
  );

  const editInitial = useMemo(
    () => ({
      title: String(projectRecord?.title ?? project.title ?? ""),
      description: String(projectRecord?.description ?? project.description ?? ""),
      timeline: String(projectRecord?.timeline ?? ""),
    }),
    [projectRecord?.title, projectRecord?.description, projectRecord?.timeline, project.title, project.description]
  );

  if (details.loading && !details.data) {
    return (
      <PmShell title="Loading project" subtitle="Getting the latest details...">
        <p className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Loading the project...
        </p>
      </PmShell>
    );
  }

  if (!details.data) {
    return (
      <PmShell title="Project not found" subtitle={details.error?.message || "This project could not be opened."}>
        <div className="p-16 text-center">
          <Button onClick={() => navigate("/project-manager/projects")}>Back to projects</Button>
        </div>
      </PmShell>
    );
  }

  const healthData = healthResource.data || null;
  const health = healthData?.health || null;
  const facts = readProjectFacts({
    details: details.data,
    record: projectRecord,
    meetings: projectMeetings,
    hasExpert: Boolean(freelancerProfile),
    projectId,
    health,
  });
  const nextStep = pickNextStep(facts);
  const badge = projectBadge(facts);
  const isFinished = Boolean(facts.finished);
  const isPaused = Boolean(facts.paused);
  const finishedReason = isFinished ? FINISHED_REASON : "";
  const projectTitle = project.title || projectRecord?.title || "Untitled project";
  const clientName = clientProfile.clientName || "Client";
  const expertName = freelancerProfile?.freelancerName || "";
  const price = projectRecord?.budget ?? project.budget ?? null;
  const paymentPlan = projectRecord?.paymentPlan && typeof projectRecord.paymentPlan === "object" ? projectRecord.paymentPlan : null;
  const spent = projectRecord?.spent ?? null;
  const lastMessage = conversationRows.length ? conversationRows[conversationRows.length - 1] : null;
  const lastUpdate = latestTime(project.updatedAt, projectRecord?.updatedAt, lastMessage?.createdAt);
  const hasUnreadUpdates = projectNotifications.some((alert) => !alert.read);
  const managerId = projectRecord?.managerId || projectRecord?.manager?.id || "";
  const seesOnlyOwnMeetings = Boolean(managerId && user?.id && String(managerId) !== String(user.id));
  const chatPeople = expertName
    ? `You, ${clientName} (client) and ${expertName} (expert)`
    : `You and ${clientName} (client). No expert yet.`;
  // The AI project manager on this project (from the AI list), and who manages the project now.
  const aiEntry = Array.isArray(aiProjects.data)
    ? aiProjects.data.find((entry) => String(entry?.projectId) === String(projectId)) || null
    : null;
  const aiRunning = Boolean(aiEntry) && String(aiEntry.status || "").toUpperCase() !== "STOPPED";
  // "Give back to AI" only when the AI runs here and a person has taken over its chat
  // (AiPmProject.takeoverById: "Take over" on the AI page or "Assign human PM" both set it).
  const aiTakenOver = aiRunning && Boolean(aiEntry.takenOver);
  // Without the shared health: the AI manages while it is running and nobody took over (the health's rule).
  const aiManages = Boolean(aiEntry) && String(aiEntry.status || "").toUpperCase() === "ACTIVE" && !aiEntry.takenOver;
  const fallbackManager = aiManages ? AI_MANAGER_LABEL : managerName || "No project manager yet";
  const managedBy = health?.managedBy
    ? managedByText(health.managedBy, managerName || "A project manager")
    : fallbackManager;
  const healthNames = {
    client: healthData?.client?.name || clientProfile.clientName || "",
    expert: healthData?.expert?.name || expertName,
    manager: healthData?.manager?.name || health?.managedBy?.pmName || managerName,
  };

  const openChangeExpert = () => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("changeExpert", "1");
        return next;
      },
      { replace: true }
    );
  };

  const inviteExpert = () => navigate(`/project-manager/marketplace?projectId=${projectId}`);

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(String(project.id || projectId));
      toast.success("Project ID copied");
    } catch {
      toast.error("The project ID could not be copied.");
    }
  };

  const openPhase = (phase) => {
    setActiveTab("work-plan");
    setActivePhaseValue(`phase-${phase}`);
    setTimeout(() => {
      document.getElementById(`part-${phase}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
  };

  const handleStepAction = (action) => {
    switch (action?.kind) {
      case "resume":
        setPauseDialog({ open: true, mode: "resume" });
        break;
      case "sop-editor":
      case "work-plan":
        setActiveTab("work-plan");
        break;
      case "messages":
        // "Message the expert" / "Message the client": open the chat with that audience chosen.
        if (action.scope === "CLIENT" || (action.scope === "FREELANCER" && freelancerProfile)) {
          setMessageScope(action.scope);
        }
        setActiveTab("messages");
        break;
      case "phase":
        openPhase(action.phase);
        break;
      case "payments":
      case "close":
      case "meetings":
        setActiveTab(action.kind);
        break;
      default:
        break;
    }
  };

  return (
    <PmShell title={projectTitle} hideHeader className="min-h-screen bg-background text-foreground">
      <header className="space-y-3 pt-2">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Link to="/project-manager" className="shrink-0 hover:text-foreground">Dashboard</Link>
          <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
          <Link to="/project-manager/projects" className="shrink-0 hover:text-foreground">Projects</Link>
          <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
          <span className="min-w-0 truncate font-medium text-foreground" aria-current="page">{projectTitle}</span>
        </nav>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 break-words text-xl font-semibold leading-tight text-foreground sm:text-2xl">
                {projectTitle}
              </h1>
              <StatusBadge {...badge} />
            </div>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
              <span>
                Client: <span className="font-medium text-foreground">{clientName}</span>
              </span>
              <span aria-hidden="true">·</span>
              {expertName ? (
                <span>
                  Expert: <span className="font-medium text-foreground">{expertName}</span>
                </span>
              ) : (
                <span>No expert yet</span>
              )}
              <span aria-hidden="true">·</span>
              <span>
                Price <span className="font-medium text-foreground">{formatRupees(price)}</span>
              </span>
              {lastUpdate ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span title={formatDateTimeIST(lastUpdate)}>Last update {timeAgo(lastUpdate)}</span>
                </>
              ) : null}
            </p>
            {health || !aiProjects.loading ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
                <span>
                  Managed by <span className="font-medium text-foreground">{managedBy}</span>
                </span>
                {aiTakenOver && !isFinished ? <GiveBackToAiButton projectId={String(projectId)} onDone={reloadManager} /> : null}
              </div>
            ) : null}
          </div>

          <ProjectActionsMenu
            onSchedule={() => setMeetingDialogOpen(true)}
            onEditDetails={() => setEditOpen(true)}
            onChangePrice={() => setPriceOpen(true)}
            onPause={() => setPauseDialog({ open: true, mode: "pause" })}
            onResume={() => setPauseDialog({ open: true, mode: "resume" })}
            onChangeExpert={openChangeExpert}
            onInviteExpert={inviteExpert}
            onEscalate={() => setEscalateOpen(true)}
            onCopyId={handleCopyId}
            onAssignPm={canAssignPm(user) ? () => setAssignOpen(true) : undefined /* round 7 (S3): only an admin */}
            isPaused={isPaused}
            isFinished={isFinished}
            hasExpert={Boolean(freelancerProfile)}
          />
        </div>
      </header>

      {wantsChangeExpert && !freelancerProfile ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/10 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle className="size-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-foreground">No expert to change yet</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                No expert is hired on this project, so there is no one to replace. Invite an expert from the marketplace instead.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="h-9 rounded-full px-4" onClick={inviteExpert}>
              Invite an expert
            </Button>
            <Button variant="outline" className="h-9 rounded-full px-4" onClick={dismissChangeExpertNotice}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full min-w-0 gap-5">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 rounded-2xl border border-border/70 bg-card p-1 shadow-xs sm:w-fit">
          {PROJECT_TABS.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="h-8 flex-none rounded-full px-3.5 text-sm font-medium text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground data-[state=active]:shadow-none"
              aria-describedby={tab.value === "updates" && hasUnreadUpdates ? "pm-updates-new" : undefined}
            >
              {tab.label}
              {tab.value === "updates" && hasUnreadUpdates ? (
                <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        {hasUnreadUpdates ? (
          <span id="pm-updates-new" className="sr-only">
            There are new updates on this project.
          </span>
        ) : null}

        <TabsContent value="overview" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="overview" />
          <NextStepCard step={nextStep} onAction={handleStepAction} />
          <ProjectHealthCard health={health} names={healthNames} />
          <div className={AI_PM_CARD_CLASS}>
            <AiPmStartCard
              projectId={projectId}
              hasFreelancer={Boolean(freelancerProfile)}
              buttonVariant="outline"
              counts={health ? { decisions: health.openIssues.decisions, drafts: health.drafts } : null}
            />
          </div>
          <ProjectOverviewPanel
            clientName={clientName}
            clientCompany={clientCompany}
            clientAvatar={clientProfile.avatar || ""}
            onClientProfile={handleViewClientProfile}
            clientPageHref={clientProfile.id ? clientPagePath(clientProfile.id) : "" /* round 7 (S3) */}
            expertPageHref={freelancerProfile?.id ? expertPagePath(freelancerProfile.id) : "" /* round 7 (S3) */}
            expert={freelancerProfile}
            expertHistory={freelancerAssignmentHistory}
            onExpertProfile={handleViewFreelancerProfile}
            onChangeExpert={openChangeExpert}
            onInviteExpert={inviteExpert}
            expertChangeBlocked={finishedReason}
            requirementsText={requirementsText}
            onFullBrief={handleViewProject}
            partsDone={facts.partsDone}
            partsTotal={facts.partsTotal}
            tasks={health ? health.tasks : null}
            progressPercent={health ? health.progressPercent : null}
            progressLoading={healthResource.loading && !healthResource.data}
            onOpenWorkPlan={() => setActiveTab("work-plan")}
            nextMeeting={projectMeetings[0] || null}
            meetingsLoading={meetings.loading && !meetings.data}
            onOpenMeetings={() => setActiveTab("meetings")}
            onSchedule={() => setMeetingDialogOpen(true)}
            messages={conversationRows}
            messagesLoading={messages.loading && !messages.data}
            onOpenMessages={() => setActiveTab("messages")}
          />
        </TabsContent>

        <TabsContent value="work-plan" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="work-plan" />
          <WorkPlanPanel
            projectId={projectId}
            onEditPlan={() => setSopEditorOpen(true)}
            phaseRows={phaseInsightRows}
            completedPhases={completedPhases}
            activePhaseValue={activePhaseValue}
            onActivePhaseChange={setActivePhaseValue}
            accordionRef={milestoneAccordionRef}
            onApproveMilestone={handleApproveMilestone}
            onHoldTask={handleHoldTask}
            onApproveTask={handleApproveTask}
            approvingTaskKey={approvingTaskKey}
            taskRows={sopTaskRows}
            roleRows={roleProgressRows}
            totalSummary={totalTaskSummary}
          />
        </TabsContent>

        <TabsContent value="payments" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="payments" />
          <ProjectPaymentsPanel
            projectId={projectId}
            price={price}
            plan={paymentPlan}
            paid={paidSoFar(paymentPlan, spent)}
            priceDisabledReason={finishedReason}
            onChangePrice={() => setPriceOpen(true)}
            onChanged={reloadProject}
          />
        </TabsContent>

        <TabsContent value="messages" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="messages" />
          <section
            aria-labelledby="pm-chat-title"
            className="flex h-[clamp(520px,72vh,780px)] min-w-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h3 id="pm-chat-title" className="text-sm font-semibold text-foreground">Project chat</h3>
                <p className="text-xs text-muted-foreground break-words">{chatPeople}</p>
              </div>
              <Button asChild variant="ghost" size="sm" className="rounded-full">
                <Link to={`/project-manager/messages?projectId=${projectId}`}>
                  Open full chat
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
            <ChatMessageList messages={conversationRows} loading={messages.loading} />
            <ChatComposer
              value={composer}
              onChange={setComposer}
              scope={messageScope}
              onScopeChange={setMessageScope}
              pendingFile={pendingFile}
              onPickFile={handlePickFile}
              onRemoveFile={handleRemoveFile}
              onSend={handleSendMessage}
              sending={sending}
              uploading={uploading}
              clientName={clientProfile.clientName || ""}
              expertName={expertName}
            />
          </section>
        </TabsContent>

        <TabsContent value="meetings" className="mt-0 min-w-0 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <TabIntro value="meetings" />
            <Button type="button" className="h-9 w-fit rounded-full px-4" onClick={() => setMeetingDialogOpen(true)}>
              <CalendarPlus className="size-4" aria-hidden="true" />
              Plan a meeting
            </Button>
          </div>
          {seesOnlyOwnMeetings ? (
            <p className="rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              You see only the meetings you are part of. Meetings the project manager set up without you are not listed here.
            </p>
          ) : null}
          <section aria-label="Upcoming meetings" className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
            <h3 className="mb-3 text-sm font-semibold text-foreground">Upcoming meetings</h3>
            {meetings.loading && !meetings.data ? (
              <p className="text-sm text-muted-foreground">Loading meetings...</p>
            ) : projectMeetings.length > 0 ? (
              <ul className="divide-y divide-border/70">
                {projectMeetings.map((meeting) => {
                  const joinLink = isUsableMeetingLink(meeting.meetingLink) ? String(meeting.meetingLink).trim() : "";
                  const endsAt = formatTimeIST(meeting.endsAt);
                  return (
                    <li key={meeting.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground break-words">{meeting.title || "Project meeting"}</p>
                        <p className="text-sm text-muted-foreground">
                          {formatDayTimeIST(meeting.startsAt)}
                          {endsAt ? ` to ${endsAt}` : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">With: {describeAudience(meeting.participantScope)}</p>
                      </div>
                      {joinLink ? (
                        <Button asChild variant="outline" size="sm" className="w-fit rounded-full">
                          <a href={joinLink} target="_blank" rel="noopener noreferrer" aria-label={`Join ${meeting.title || "the meeting"}`}>
                            Join
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                          </a>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No meetings planned for this project yet.</p>
            )}
          </section>
        </TabsContent>

        <TabsContent value="close" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="close" />
          <ClosurePanel
            checklist={checklist}
            onToggle={(key, value) => setChecklist((p) => ({ ...p, [key]: Boolean(value) }))}
            closing={closing}
            isProjectClosed={isProjectClosed}
            allChecked={allClosureItemsChecked}
            onFinalize={handleFinalizeHandover}
            blockers={closureBlockers}
          />
        </TabsContent>

        <TabsContent value="updates" className="mt-0 min-w-0 space-y-5">
          <TabIntro value="updates" />
          <section aria-label="Project updates" className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
            {notifications.loading && !notifications.data ? (
              <p className="py-10 text-center text-sm text-muted-foreground">Loading updates...</p>
            ) : projectNotifications.length > 0 ? (
              <ul className="divide-y divide-border/70">
                {projectNotifications.map((alert) => (
                  <li key={alert.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${alert.read ? "bg-muted-foreground/30" : "bg-primary"}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-foreground break-words">{alert.title}</p>
                        {!alert.read ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">New</span>
                        ) : null}
                      </div>
                      {alert.message ? <p className="text-sm text-muted-foreground break-words">{alert.message}</p> : null}
                      <p className="text-xs text-muted-foreground" title={formatDateTimeIST(alert.createdAt)}>
                        {timeAgo(alert.createdAt)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">No updates for this project yet.</p>
            )}
          </section>
          {managerHistory.loading || Array.isArray(managerHistory.data) ? (
            <ManagerHistoryList entries={managerHistory.data} loading={managerHistory.loading} currentText={managedBy} />
          ) : null}
        </TabsContent>
      </Tabs>

      <ScheduleMeetingDialog
        open={meetingDialogOpen}
        onOpenChange={setMeetingDialogOpen}
        projectId={projectId}
        expertId={freelancerProfile?.id || ""}
        onScheduled={() => {
          meetings.refresh().catch(() => null);
          refreshMessages();
        }}
      />

      <EscalateDialog open={escalateOpen} onOpenChange={setEscalateOpen} projectId={projectId} />

      <AssignPmDialog
        open={assignOpen}
        onOpenChange={setAssignOpen}
        projectId={String(projectId)}
        projectTitle={projectTitle}
        currentManagerId={managerId || health?.managedBy?.pmId || ""}
        onAssigned={reloadManager}
      />

      <EditProjectDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        projectId={projectId}
        initial={editInitial}
        timelineKnown={Boolean(projectRecord)}
        onSaved={reloadProject}
      />

      <ChangePriceDialog
        open={priceOpen}
        onOpenChange={setPriceOpen}
        projectId={projectId}
        currentPrice={price}
        currentPlan={paymentPlan}
        spent={spent}
        onSaved={reloadProject}
        onSendLink={() => {
          setPriceOpen(false);
          setActiveTab("payments");
        }}
      />

      <PauseResumeDialog
        open={pauseDialog.open}
        onOpenChange={(open) => {
          if (!open) setPauseDialog((current) => ({ ...current, open: false }));
        }}
        mode={pauseDialog.mode}
        projectId={projectId}
        onDone={() => {
          reloadProject();
          refreshMessages();
        }}
      />

      <ProjectBriefDialog
        open={projectSummaryOpen}
        onOpenChange={setProjectSummaryOpen}
        title={projectTitle}
        clientName={clientProfile.clientName || ""}
        expertName={expertName}
        price={price}
        sections={requirementsSections}
        description={project.description || ""}
        onOpenClient={() => {
          setProjectSummaryOpen(false);
          handleViewClientProfile();
        }}
      />

      <ClientProfileDialog
        open={clientProfileOpen}
        onOpenChange={setClientProfileOpen}
        client={clientProfile}
        company={clientCompany}
        price={price}
        sections={requirementsSections}
        requirementsText={requirementsText}
        onOpenBrief={() => {
          setClientProfileOpen(false);
          setProjectSummaryOpen(true);
        }}
      />

      <FreelancerProfileDialog
        open={freelancerProfileOpen}
        onOpenChange={setFreelancerProfileOpen}
        viewingFreelancer={viewingFreelancerProfile}
      />

      {/* Change expert (money split, admin approval after 2 PM changes). The menu and the expert card
          open it with ?changeExpert=1, which other screens link to as well; its own button is not shown. */}
      {freelancerProfile ? (
        <div className="hidden">
          <ChangeExpertDialog
            projectId={projectId}
            currentExpert={{ id: freelancerProfile?.id, fullName: freelancerProfile?.freelancerName }}
            onChanged={() => {
              refreshDetails();
              refreshMessages();
            }}
            buttonLabel="Change expert"
          />
        </div>
      ) : null}

      <footer className="flex items-center gap-2 border-t border-border/70 pt-6 text-xs text-muted-foreground">
        <span className="flex size-6 items-center justify-center rounded bg-primary text-[10px] font-bold text-primary-foreground" aria-hidden="true">
          C
        </span>
        <span>(c) {new Date().getFullYear()} Catalance Platform. All rights reserved.</span>
      </footer>
      <SopEditorDialog
        open={sopEditorOpen}
        onOpenChange={setSopEditorOpen}
        project={project}
        currentSop={sopTemplate}
        onSaved={() => refreshDetails()}
      />
    </PmShell>
  );
};

export default ProjectDetailsPage;
