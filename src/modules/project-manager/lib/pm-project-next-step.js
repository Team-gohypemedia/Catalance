// "What to do next" on the PM project page, and the project's status badge, from the data the page
// loads: GET /pm/projects/:id/details (`details`), GET /projects/:id (`record`: the raw project with
// its status, timeline, closureVerifiedAt, disputes and the computed paymentPlan) and the project's
// upcoming meetings. Pure: no React and no network, so node:test covers it
// (src/shared/lib/__tests__/pm-project-next-step.test.mjs).

import { formatDateIST, formatDayTimeIST, formatRupees } from "./pm-plain.js";

const upper = (value) => String(value ?? "").trim().toUpperCase();
const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value.trim() : "");

// Phase statuses from pm.module.controller.js buildMilestonesForProject.
const DONE_PHASE_STATUSES = new Set(["APPROVED", "COMPLETED", "PAID"]);
// The keys GET /pm/projects/:id/details returns in handoverChecklist.
export const CLOSURE_KEYS = Object.freeze([
  "sourceCodeTransferred",
  "documentationFinalized",
  "finalFilesDelivered",
  "credentialsShared",
  "noPendingIssues",
]);

export const isPhaseDone = (milestone) => DONE_PHASE_STATUSES.has(upper(milestone?.status));

const shorten = (value, max = 140) => {
  const clean = text(value).replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
};

/**
 * The open issue on the project, or null. The details API says "Issue Raised" while any dispute is
 * not RESOLVED; the record lists the disputes ({ id, status }) and the details logs say who raised
 * each one (id "dispute-<id>", actor). → { raisedBy, raisedAt, summary }
 */
export const findOpenDispute = ({ details, record } = {}) => {
  const mappedIssue = upper(details?.project?.status?.label) === "ISSUE RAISED";
  const openIds = asArray(record?.disputes)
    .filter((dispute) => dispute && upper(dispute.status) !== "RESOLVED")
    .map((dispute) => String(dispute.id));
  if (!mappedIssue && openIds.length === 0) return null;

  const logs = asArray(details?.logs).filter((entry) => upper(entry?.type) === "ISSUE RAISED");
  const matching = openIds.length
    ? logs.find((entry) => openIds.includes(String(entry?.id || "").replace(/^dispute-/, "")))
    : null;
  const log = matching || logs[0] || null;
  const actor = text(log?.actor);
  return {
    raisedBy: actor && upper(actor) !== "UNKNOWN" ? actor : "",
    raisedAt: log?.createdAt || null,
    summary: shorten(log?.content),
  };
};

/**
 * Everything the next step and the badge need, in one shape.
 * hasExpert: the page's own answer (it also reads the proposals); defaults to details.freelancerProfile.
 * meetings: this project's upcoming meetings, soonest first.
 */
export const readProjectFacts = ({ details = null, record = null, meetings = [], hasExpert, projectId = "" } = {}) => {
  const project = details?.project || {};
  const milestones = asArray(details?.milestones);
  const checklist = details?.handoverChecklist || null;
  const closureComplete = Boolean(checklist) && CLOSURE_KEYS.every((key) => checklist[key] === true);
  const rawStatus = upper(record?.status);
  const plan = record?.paymentPlan && typeof record.paymentPlan === "object" ? record.paymentPlan : null;
  const partsDone = milestones.filter(isPhaseDone).length;

  return {
    projectId: String(projectId || project.id || record?.id || ""),
    rawStatus,
    mappedStatus: text(project?.status?.label),
    dispute: findOpenDispute({ details, record }),
    paused: rawStatus === "PAUSED",
    finished: rawStatus === "COMPLETED" || closureComplete,
    // closureVerifiedAt is written on every checklist save, so it is the finish date only once the
    // checklist is complete.
    finishedAt: closureComplete ? record?.closureVerifiedAt || null : null,
    closureComplete,
    hasExpert: hasExpert === undefined ? Boolean(details?.freelancerProfile) : Boolean(hasExpert),
    planApproved: Boolean(project.isSopApprovedByPM),
    milestones,
    partsTotal: milestones.length,
    partsDone,
    allPartsDone:
      (milestones.length > 0 && partsDone === milestones.length) || upper(project?.status?.label) === "COMPLETED",
    phaseWaiting: milestones.find((milestone) => milestone?.eligibleForApproval) || null,
    paymentDue: plan && !plan.isSubadminBypassed ? plan.nextDueInstallment || null : null,
    nextMeeting: asArray(meetings)[0] || null,
  };
};

const link = (label, href) => ({ label, kind: "link", href });

/**
 * The most important thing for the PM on this project.
 * → { key, tone, title, detail, action: { label, kind, href?, phase? } | null }
 * kind: link (href), resume, sop-editor, phase (phase), payments, close, meetings.
 * Order: open issue, paused, finished, no expert, work plan not approved, a part waiting for the
 * PM's check, a payment due, everything done but not closed, then the next meeting or nothing.
 */
export const pickNextStep = (facts, { now = Date.now() } = {}) => {
  const f = facts || {};
  const id = encodeURIComponent(f.projectId || "");

  if (f.dispute) {
    return {
      key: "dispute",
      tone: "red",
      title: f.dispute.raisedBy ? `An issue was raised by ${f.dispute.raisedBy}` : "An issue was raised on this project",
      detail: f.dispute.summary
        ? `"${f.dispute.summary}" Help sort it out on the Disputes page.`
        : "Read what happened and help sort it out on the Disputes page.",
      action: link("Open dispute", `/project-manager/disputes?projectId=${id}`),
    };
  }

  if (f.paused) {
    return {
      key: "paused",
      tone: "amber",
      title: "This project is paused",
      detail: "Nothing moves until you resume it.",
      action: { label: "Resume project", kind: "resume" },
    };
  }

  if (f.finished) {
    return {
      key: "finished",
      tone: "green",
      title: f.finishedAt && formatDateIST(f.finishedAt) ? `Finished on ${formatDateIST(f.finishedAt)}` : "This project is finished",
      detail: "The work is done and handed over. Nothing needs you here.",
      action: null,
    };
  }

  if (!f.hasExpert) {
    return {
      key: "find-expert",
      tone: "amber",
      title: "Find an expert",
      detail: "No expert works on this project yet. Invite one from the marketplace.",
      action: link("Invite an expert", `/project-manager/marketplace?projectId=${id}`),
    };
  }

  if (!f.planApproved) {
    return {
      key: "approve-plan",
      tone: "amber",
      title: "Check and approve the work plan",
      detail: "The client and the expert can't start until you approve it.",
      action: { label: "Check the work plan", kind: "sop-editor" },
    };
  }

  if (f.phaseWaiting) {
    const phase = f.phaseWaiting.phase;
    const title = text(f.phaseWaiting.title);
    return {
      key: "check-part",
      tone: "blue",
      title: `Part ${phase} is waiting for your check`,
      detail: `${title ? `"${title}" is ready. ` : ""}Check the work and approve the part.`,
      action: { label: `Open part ${phase}`, kind: "phase", phase },
    };
  }

  if (f.paymentDue) {
    const due = f.paymentDue;
    const label = text(due.label);
    const withGst = Number(due.totalWithGst);
    return {
      key: "payment-due",
      tone: "amber",
      title: `Part ${due.sequence} payment is due (${formatRupees(due.amount)} + GST)`,
      detail: `${label ? `${label}: ` : ""}${
        Number.isFinite(withGst) && withGst > 0 ? `${formatRupees(withGst)} with GST. ` : ""
      }Send the client a payment link if they need one.`,
      action: { label: "Open payments", kind: "payments" },
    };
  }

  if (f.allPartsDone) {
    return {
      key: "close",
      tone: "green",
      title: "Everything is done. Close the project.",
      detail: "Tick the closing checklist so the project is marked finished.",
      action: { label: "Close the project", kind: "close" },
    };
  }

  const when = f.nextMeeting ? formatDayTimeIST(f.nextMeeting.startsAt, now) : "";
  if (when) {
    const title = text(f.nextMeeting.title);
    return {
      key: "moving",
      tone: "blue",
      title: `Work is moving. Next check-in: ${when}`,
      detail: title ? `"${title}"` : "",
      action: { label: "See meetings", kind: "meetings" },
    };
  }

  return {
    key: "idle",
    tone: "grey",
    title: "Nothing needs you right now.",
    detail: "Work is moving. This card shows the next thing to do when something needs you.",
    action: null,
  };
};

/**
 * Props for StatusBadge: { status, label?, tone?, help? }. An open issue, a pause and a finished
 * project come first; "All parts done" when every part is approved but the project is not closed.
 */
export const projectBadge = (facts) => {
  const f = facts || {};
  if (f.dispute) return { status: "ISSUE_RAISED" };
  if (f.paused) return { status: "PAUSED" };
  if (f.finished) return { status: "COMPLETED" };
  if (f.allPartsDone) {
    return {
      status: "IN_PROGRESS",
      label: "All parts done",
      tone: "green",
      help: "Every part is approved. Close the project to finish it.",
    };
  }
  if (f.rawStatus) return { status: f.rawStatus };
  return { status: f.mappedStatus || "IN_PROGRESS" };
};
