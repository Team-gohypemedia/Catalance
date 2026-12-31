import { asyncHandler } from "../utils/async-handler.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { getSopFromTitle } from "../../../src/shared/data/sopTemplates.js";
import { markFreelancerVerifiedAfterProjectCompletion } from "../lib/freelancer-verification.js";
import { syncFreelancerOpenToWorkStatus } from "../lib/freelancer-open-to-work.js";
import { archiveCompletedProject } from "../services/completed-projects.service.js";
import { resolveProjectPaymentPlan } from "../modules/projects/project-payment-plan.js";
import { loadProjectHealth, resolveViewerScope, scopeWhere } from "../modules/projects/project-health.js";

const PM_ROLE = "PROJECT_MANAGER";
const ADMIN_ROLE = "ADMIN";
const getUserId = (req) => req.user?.id || req.user?.sub || null;

/** True when the account (a User row with role / roles) is an admin. */
export const isAdminAccount = (account) => {
    if (!account) return false;
    const roles = [account.role, ...(Array.isArray(account.roles) ? account.roles : [])]
        .map((entry) => String(entry || "").toUpperCase());
    return roles.includes(ADMIN_ROLE);
};

const loadIsAdmin = async (db, userId) => {
    if (!userId) return false;
    const account = await db.user.findUnique({
        where: { id: userId },
        select: { role: true, roles: true }
    });
    return isAdminAccount(account);
};

/**
 * The assigned Project Manager can manage the project; an admin can manage any project.
 * The role is read from the database (not the token), and only when the user is not the assigned PM.
 */
export const canManageProject = async ({ db = prisma, project, userId }) => {
    if (!project || !userId) return false;
    if (project.managerId && String(project.managerId) === String(userId)) return true;
    return loadIsAdmin(db, userId);
};

const toTaskKeySet = (value) => {
    if (Array.isArray(value)) {
        return new Set(value.map((item) => String(item || "").trim()).filter(Boolean));
    }

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
                return new Set(parsed.map((item) => String(item || "").trim()).filter(Boolean));
            }
        } catch {
            return new Set();
        }
    }

    return new Set();
};

const hasFirstTaskCompletion = (project) => {
    const sop = getSopFromTitle(project?.title || "");
    const firstTask = Array.isArray(sop?.tasks) ? sop.tasks[0] : null;
    if (!firstTask) return false;

    const taskKey = `${firstTask.phase}-${firstTask.id}`;
    return toTaskKeySet(project?.completedTasks).has(taskKey);
};

const getApprovedPhaseSet = (project = {}) =>
    new Set(
        (Array.isArray(project?.milestoneApprovals) ? project.milestoneApprovals : [])
            .map((item) => Number(item?.phase))
            .filter(Number.isFinite)
    );

const countCompletedLifecyclePhases = (project = {}) => {
    const approved = getApprovedPhaseSet(project);
    const phase1Done =
        hasFirstTaskCompletion(project) ||
        approved.has(2) ||
        approved.has(3) ||
        approved.has(4);

    return [phase1Done, approved.has(2), approved.has(3), approved.has(4)].filter(Boolean).length;
};

export const mapAssignedProjectStatus = (project = {}) => {
    const hasIssue = Array.isArray(project?.disputes)
        ? project.disputes.some((item) => String(item?.status || "").toUpperCase() !== "RESOLVED")
        : false;

    if (hasIssue) return "Issue Raised";

    const rawStatus = String(project?.status || "").toUpperCase();
    if (rawStatus === "COMPLETED") return "Completed";
    if (rawStatus === "PAUSED") return "Paused";
    if (rawStatus === "DRAFT") return "Proposal";

    const completedPhases = countCompletedLifecyclePhases(project);
    if (completedPhases >= 4) return "Completed";
    if (rawStatus === "IN_PROGRESS" || completedPhases > 0) return "In Progress";

    return "Started";
};

export const getDashboard = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }

    const projects = await prisma.project.findMany({
        where: { managerId: userId, deletedAt: null }, // round 4 (D)
        include: {
            owner: { select: { id: true, fullName: true, avatar: true } },
            proposals: {
                where: { status: { in: ["ACCEPTED", "REPLACED"] } },
                include: { freelancer: { select: { id: true, fullName: true, avatar: true } } },
                orderBy: { createdAt: "desc" },
                take: 1
            },
            disputes: { select: { id: true, status: true } }
        },
        orderBy: { updatedAt: "desc" },
        take: 10
    });

    const enrichedProjects = await Promise.all(projects.map(async (p) => {
        const conversation = await prisma.chatConversation.findFirst({
            where: {
                OR: [
                    { service: { startsWith: `CHAT:${p.id}:` } },
                    { service: { contains: p.id } }
                ]
            },
            include: {
                messages: { orderBy: { createdAt: "desc" }, take: 1 },
                _count: { select: { messages: true } }
            },
            orderBy: { updatedAt: "desc" }
        });

        return {
            ...p,
            chatMetrics: {
                totalMessages: conversation?._count?.messages || 0,
                lastMessageSender:
                    String(conversation?.messages?.[0]?.senderRole || "").toUpperCase() === PM_ROLE
                        ? "Project Manager"
                        : conversation?.messages?.[0]?.senderName || conversation?.messages?.[0]?.role || null,
                lastInteractionTime: conversation?.messages?.[0]?.createdAt || p.updatedAt,
            }
        };
    }));

    const activeCount = await prisma.project.count({
        where: { managerId: userId, status: { notIn: ["COMPLETED", "PAUSED"] }, deletedAt: null } // round 4 (D)
    });

    const upcomingMeetingsCount = await prisma.appointment.count({
        where: { managerId: userId, date: { gte: new Date() }, status: "APPROVED" }
    });

    const escalations = await prisma.adminEscalation.findMany({
        where: { raisedById: userId, status: "OPEN" }
    });

    res.json({
        data: {
            projects: enrichedProjects,
            stats: {
                activeCount,
                upcomingMeetingsCount,
                escalationsCount: escalations.length
            }
        }
    });
});

/**
 * GET /pm/projects. An admin (the lead PM) sees every project (?managerId= narrows it to one PM); a
 * project manager sees the projects whose managerId is them. Each project also carries `health` (the
 * shared project health: status STUCK / LATE / ON_TRACK / PAUSED / FINISHED, who it waits on, progress)
 * and `openIssues` ({ disputes, decisions, total }), so "Needs attention" = openIssues.total > 0 or STUCK.
 */
export const createGetAssignedProjects = ({ db = prisma, now = () => new Date() } = {}) => asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }
    const scope = await resolveViewerScope(db, userId, req.query?.managerId);
    const projects = await db.project.findMany({
        where: scopeWhere(scope),
        include: {
            owner: { select: { fullName: true } },
            proposals: {
                where: { status: { in: ["ACCEPTED", "REPLACED"] } },
                include: { freelancer: { select: { fullName: true } } },
                orderBy: { createdAt: "desc" },
                take: 1
            },
            disputes: { select: { id: true, status: true } },
            milestoneApprovals: { select: { phase: true } },
        },
        orderBy: { createdAt: "desc" }
    });
    const healthRows = projects.length
        ? await loadProjectHealth(db, { projectIds: projects.map((project) => project.id) }, { now: now() })
        : [];
    const healthById = new Map(healthRows.map((entry) => [String(entry.project.id), entry.health]));
    res.json({
        data: projects.map((project) => {
            const health = healthById.get(String(project.id)) || null;
            return {
                ...project,
                displayStatus: mapAssignedProjectStatus(project),
                health,
                openIssues: health?.openIssues || { disputes: 0, decisions: 0, total: 0 },
            };
        }),
    });
});

export const getAssignedProjects = createGetAssignedProjects();

export const updateProfileRequest = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }
    const data = req.body;
    const pending = await prisma.profileUpdateRequest.findFirst({
        where: { userId, userRole: PM_ROLE, status: "PENDING" },
        orderBy: { createdAt: "desc" }
    });

    const request = pending
        ? await prisma.profileUpdateRequest.update({
            where: { id: pending.id },
            data: {
                requestedData: data,
                userRole: PM_ROLE
            }
        })
        : await prisma.profileUpdateRequest.create({
            data: {
                userId,
                userRole: PM_ROLE,
                requestedData: data,
                status: "PENDING"
            }
        });

    res.json({
        data: request,
        message: "Profile update request sent to Admin for approval."
    });
});

export const getActiveProfileUpdateRequest = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }

    const request = await prisma.profileUpdateRequest.findFirst({
        where: { userId, userRole: PM_ROLE, status: "PENDING" },
        orderBy: { createdAt: "desc" }
    });

    res.json({ data: request || null });
});

export const createMilestoneApproval = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    const { id: projectId } = req.params;
    const { phase, notes, pmNote } = req.body;

    if (!userId) {
        throw new AppError("Authentication required", 401);
    }

    const phaseNumber = Number(phase);
    if (![2, 3, 4].includes(phaseNumber)) {
        throw new AppError("phase must be 2, 3 or 4.", 400);
    }

    const project = await prisma.project.findUnique({
        where: { id: projectId },
        include: {
            milestoneApprovals: {
                select: { phase: true }
            }
        }
    });

    if (!project || !(await canManageProject({ project, userId }))) {
        throw new AppError("Access denied or project not found.", 403);
    }

    const approvedPhases = new Set(
        (Array.isArray(project.milestoneApprovals) ? project.milestoneApprovals : [])
            .map((item) => Number(item.phase))
    );

    if (phaseNumber === 2 && !hasFirstTaskCompletion(project)) {
        throw new AppError("Phase 2 approval unlocks only after freelancer completes the first task.", 400);
    }
    if (phaseNumber === 3 && !approvedPhases.has(2)) {
        throw new AppError("Phase 3 is locked until Phase 2 is approved.", 400);
    }
    if (phaseNumber === 4 && !approvedPhases.has(3)) {
        throw new AppError("Final Phase is locked until Phase 3 is approved.", 400);
    }

    const exists = await prisma.milestoneApproval.findUnique({
        where: { projectId_phase: { projectId, phase: phaseNumber } }
    });
    if (exists) {
        throw new AppError(`Phase ${phaseNumber} is already approved.`, 409);
    }

    const approval = await prisma.milestoneApproval.create({
        data: {
            projectId,
            managerId: userId,
            phase: phaseNumber,
            notes: String(notes ?? pmNote ?? "").trim() || null
        }
    });

    res.json({ data: approval, message: `Phase ${phaseNumber} approved successfully.` });
});

export const getEscalations = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }
    const escalations = await prisma.adminEscalation.findMany({
        where: { raisedById: userId },
        include: { project: { select: { title: true } } },
        orderBy: { createdAt: "desc" }
    });
    res.json({ data: escalations });
});

export const submitEscalation = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    const projectId = req.params?.id || req.body?.projectId;
    const { reason, description } = req.body;

    if (!userId) {
        throw new AppError("Authentication required", 401);
    }

    if (!projectId) {
        throw new AppError("projectId is required.", 400);
    }
    if (!String(reason || "").trim()) {
        throw new AppError("reason is required.", 400);
    }
    if (!String(description || "").trim()) {
        throw new AppError("description is required.", 400);
    }

    const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, managerId: true }
    });
    if (!project) {
        throw new AppError("Project not found.", 404);
    }
    if (!(await canManageProject({ project, userId }))) {
        throw new AppError("Only the assigned Project Manager or an admin can escalate this project.", 403);
    }

    const escalated = await prisma.adminEscalation.create({
        data: {
            projectId,
            raisedById: userId,
            reason: String(reason).trim() || "General Escalation",
            description: String(description).trim(),
            status: "OPEN"
        }
    });

    res.json({ data: escalated, message: "Escalated to admin." });
});

/**
 * Internal reviews of an expert. An admin sees all of them. A Project Manager sees all of them only
 * when the expert has a proposal (invited, hired or replaced) on a project this PM manages;
 * otherwise only the reviews this PM wrote.
 */
export const createGetInternalReviews = ({ db = prisma } = {}) => asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    if (!userId) {
        throw new AppError("Authentication required", 401);
    }
    const freelancerId = String(req.params?.freelancerId || "").trim();
    if (!freelancerId) {
        throw new AppError("freelancerId is required.", 400);
    }

    let where = { freelancerId };
    if (!(await loadIsAdmin(db, userId))) {
        const sharedProposal = await db.proposal.findFirst({
            where: { freelancerId, project: { managerId: userId } },
            select: { id: true }
        });
        if (!sharedProposal) {
            where = { freelancerId, managerId: userId };
        }
    }

    const reviews = await db.internalFreelancerReview.findMany({
        where,
        include: { manager: { select: { fullName: true } }, project: { select: { title: true } } },
        orderBy: { createdAt: "desc" }
    });
    res.json({
        data: reviews.map((review) => ({
            ...review,
            pmId: review.managerId,
            comment: review.notes
        }))
    });
});

export const getInternalReviews = createGetInternalReviews();

export const submitInternalReview = asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    const freelancerId = req.params?.freelancerId || req.body?.freelancerId;
    const { projectId, rating, strengths, issues, notes, comment } = req.body;

    if (!userId) {
        throw new AppError("Authentication required", 401);
    }
    if (!freelancerId) {
        throw new AppError("freelancerId is required.", 400);
    }
    if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) {
        throw new AppError("rating must be between 1 and 5.", 400);
    }
    if (!String(comment ?? notes ?? "").trim()) {
        throw new AppError("comment is required.", 400);
    }

    if (projectId) {
        const project = await prisma.project.findUnique({
            where: { id: projectId },
            select: { id: true, managerId: true }
        });
        if (!project || !(await canManageProject({ project, userId }))) {
            throw new AppError("Only the assigned Project Manager or an admin can review for this project.", 403);
        }
    }

    const review = await prisma.internalFreelancerReview.create({
        data: {
            freelancerId,
            managerId: userId,
            projectId: projectId || null,
            rating: Number(rating) || null,
            strengths,
            issues,
            notes: String(comment ?? notes ?? "").trim()
        }
    });
    res.json({
        data: {
            ...review,
            pmId: review.managerId,
            comment: review.notes
        },
        message: "Internal review submitted."
    });
});

export const createInternalReview = submitInternalReview;

// Closure checklist, in the order the PM page shows it. The page sends these keys (pm-api.js finalizeHandover).
export const CLOSURE_CHECKLIST = Object.freeze([
    Object.freeze({ key: "handoverConfirmed", label: "Handover done" }),
    Object.freeze({ key: "deliverablesConfirmed", label: "Deliverables approved" }),
    Object.freeze({ key: "finalFilesDelivered", label: "Final files delivered" }),
    Object.freeze({ key: "receiptConfirmed", label: "Client confirmed receipt" }),
    Object.freeze({ key: "noIssuesConfirmed", label: "No open issues" })
]);

const OPEN_EXPERT_PAYMENT_STATUSES = ["PENDING", "PROCESSING"];
const OPEN_PAYOUT_REQUEST_STATUSES = ["PENDING", "APPROVED"];
const OPEN_REFUND_STATUSES = ["CREATING", "PENDING"];

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * What stops the project from being closed: open disputes and unfinished money (docs/project-manager-module.md
 * section 5). Returns plain sentences; an empty list means the project can be closed.
 */
export const findClosureBlockers = async ({ db, project, resolvePaymentPlan = resolveProjectPaymentPlan, logger = console }) => {
    const projectId = project.id;
    // Refunds live in a newer table (migration 20261230151000): without it there are none to wait for.
    const countRefunds = (where) => (db.projectRefund?.count ? db.projectRefund.count({ where }) : Promise.resolve(0));
    const [openDisputes, openExpertPayments, failedPayouts, openPayoutRequests, runningRefunds, processedRefunds] = await Promise.all([
        db.dispute.count({ where: { projectId, status: { not: "RESOLVED" } } }),
        db.payment.count({ where: { projectId, status: { in: OPEN_EXPERT_PAYMENT_STATUSES } } }),
        db.payment.findMany({ where: { projectId, status: { in: ["FAILED", "COMPLETED"] } }, select: { status: true, payoutKey: true, payoutSequence: true } }),
        db.payoutRequest.count({ where: { projectId, status: { in: OPEN_PAYOUT_REQUEST_STATUSES } } }),
        countRefunds({ projectId, status: { in: OPEN_REFUND_STATUSES } }),
        countRefunds({ projectId, status: "PROCESSED" })
    ]);
    // A failed payout counts only while no later payout for the same part was completed.
    const payoutKeyOf = (row) => row.payoutKey || (row.payoutSequence != null ? `seq:${row.payoutSequence}` : null);
    const completedKeys = new Set((failedPayouts || []).filter((row) => row.status === "COMPLETED").map(payoutKeyOf).filter(Boolean));
    const unresolvedFailed = (failedPayouts || []).filter((row) => row.status === "FAILED" && !(payoutKeyOf(row) && completedKeys.has(payoutKeyOf(row)))).length;

    const blockers = [];
    if (openDisputes > 0) {
        blockers.push(`${plural(openDisputes, "dispute is", "disputes are")} still open. Resolve them first.`);
    }
    if (openExpertPayments > 0) {
        blockers.push(`${plural(openExpertPayments, "payment to the expert is", "payments to the expert are")} not finished (pending or processing).`);
    }
    if (unresolvedFailed > 0) {
        blockers.push(`${plural(unresolvedFailed, "payment to the expert has", "payments to the expert have")} failed and not been paid again.`);
    }
    if (openPayoutRequests > 0) {
        blockers.push(`${plural(openPayoutRequests, "payout request from the expert is", "payout requests from the expert are")} still waiting for the admin.`);
    }
    if (runningRefunds > 0) {
        blockers.push(`${plural(runningRefunds, "refund to the client is", "refunds to the client are")} still running.`);
    }

    // The client must have paid in full (the AI PM hands over on the same rule). A processed refund lowers
    // what the client has paid, so after one the plan cannot tell what is still owed: that check is skipped.
    if (processedRefunds === 0) {
        try {
            const plan = resolvePaymentPlan(project);
            if (plan && !plan.isFullyPaid && !plan.isSubadminBypassed && Number(plan.remainingAmount) > 0) {
                blockers.push(
                    `The client still has INR ${Number(plan.remainingAmount).toLocaleString("en-IN")} (before GST) to pay.`
                );
            }
        } catch (planError) {
            logger.warn?.(`[Closure] Could not read the payment plan of project ${projectId}: ${planError?.message || planError}`);
        }
    }

    return blockers;
};

/** Freelancer side effects of a completed project. They never fail the closure; problems are logged. */
const runFreelancerCompletionEffects = async ({ freelancerId, projectId, markVerified, syncOpenToWork, logger }) => {
    if (!freelancerId) return;
    try {
        const verified = await markVerified(freelancerId);
        if (verified) {
            logger.log?.(`[Verification] Marked freelancer ${freelancerId} as verified after PM closed project ${projectId}.`);
        }
    } catch (verificationError) {
        logger.error?.(`[Verification] Failed to mark freelancer ${freelancerId} as verified after PM closed project ${projectId}:`, verificationError);
    }
    try {
        await syncOpenToWork(freelancerId);
    } catch (syncError) {
        logger.error?.(`[Closure] Failed to update open-to-work for freelancer ${freelancerId} after project ${projectId}:`, syncError);
    }
};

/**
 * POST /pm/projects/:id/finalize-handover (and /closure-verify). Saves the checklist; when every item is
 * confirmed and nothing blocks closure, marks the project COMPLETED. Answers
 * { data: project, completed, missing: [keys], message, warnings? }; a blocked closure is a 400 whose
 * details.blockers lists the reasons. The assigned PM or an admin may call it.
 */
export const createVerifyProjectClosure = ({
    db = prisma,
    archiveProject = archiveCompletedProject,
    markVerified = markFreelancerVerifiedAfterProjectCompletion,
    syncOpenToWork = syncFreelancerOpenToWorkStatus,
    resolvePaymentPlan = resolveProjectPaymentPlan,
    logger = console,
    now = () => new Date()
} = {}) => asyncHandler(async (req, res) => {
    const userId = getUserId(req);
    const projectId = req.params?.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};

    if (!userId) {
        throw new AppError("Authentication required", 401);
    }

    const project = await db.project.findUnique({
        where: { id: projectId },
        include: {
            proposals: {
                where: { status: "ACCEPTED" },
                orderBy: { createdAt: "desc" }
            }
        }
    });
    if (!project) {
        throw new AppError("Project not found.", 404);
    }
    if (!(await canManageProject({ db, project, userId }))) {
        throw new AppError("Only the assigned Project Manager or an admin can finalize project closure.", 403);
    }

    const acceptedProposal = Array.isArray(project.proposals) ? project.proposals[0] || null : null;
    const freelancerId = acceptedProposal?.freelancerId || null;

    if (String(project.status || "").toUpperCase() === "COMPLETED") {
        // Closing again only re-runs the freelancer updates (an earlier closure could stop before them).
        await runFreelancerCompletionEffects({ freelancerId, projectId, markVerified, syncOpenToWork, logger });
        res.json({
            data: project,
            completed: true,
            alreadyCompleted: true,
            missing: [],
            message: "This project is already completed."
        });
        return;
    }

    const checks = Object.fromEntries(
        CLOSURE_CHECKLIST.map(({ key }) => [key, body[key] === true || body[key] === "true"])
    );
    const missing = CLOSURE_CHECKLIST.filter(({ key }) => !checks[key]);

    if (missing.length === 0) {
        const blockers = await findClosureBlockers({ db, project, resolvePaymentPlan, logger });
        if (blockers.length > 0) {
            throw new AppError(`The project cannot be closed yet. ${blockers.join(" ")}`, 400, { blockers });
        }
    }

    const closedAt = now();
    const updated = await db.project.update({
        where: { id: projectId },
        data: {
            closureHandoverConfirmed: checks.handoverConfirmed,
            closureDeliverablesConfirmed: checks.deliverablesConfirmed && checks.finalFilesDelivered,
            closureReceiptConfirmed: checks.receiptConfirmed,
            closureNoIssuesConfirmed: checks.noIssuesConfirmed,
            closureVerifiedById: userId,
            closureVerifiedAt: closedAt,
            ...(missing.length === 0 ? { status: "COMPLETED" } : {})
        }
    });

    if (missing.length > 0) {
        res.json({
            data: updated,
            completed: false,
            missing: missing.map(({ key }) => key),
            message: `Checklist saved. Still missing: ${missing.map(({ label }) => label).join(", ")}.`
        });
        return;
    }

    const warnings = [];
    try {
        await archiveProject({ projectId, completedAt: updated?.updatedAt || closedAt });
    } catch (archiveError) {
        logger.error?.(`[Closure] Failed to archive completed project ${projectId}:`, archiveError);
        warnings.push("The project is completed, but saving it to the completed projects history failed. Ask an admin to check it.");
    }
    await runFreelancerCompletionEffects({ freelancerId, projectId, markVerified, syncOpenToWork, logger });

    res.json({
        data: updated,
        completed: true,
        missing: [],
        message: "Project closed and marked as completed.",
        ...(warnings.length ? { warnings } : {})
    });
});

export const verifyProjectClosure = createVerifyProjectClosure();
