// What people are told when a project manager approves, declines or cancels an appointment
// (PATCH /appointments/:id/status). The user decided meeting changes reach people by real email plus a
// message in the project chat, like the PM meeting screens (pm.module.controller.js notifyMeetingParticipants).
//
// Only for an appointment that belongs to a project:
// - email: the person who booked, and the project's client and expert when the meeting is for them
//   (the meeting's participantScope, BOTH when it has none); never the manager who made the change;
// - one chat message in the project chat (the one the client and expert screens read), with the same
//   scope tag, so a client-only meeting stays out of the expert's chat.
// Times: Appointment.date is the India (IST) day and startHour/endHour are IST wall-clock hours (read the
// same way as getMeetingWindow in pm.module.controller.js; exact minutes from the meeting metadata
// when they still fit that block). A failed email never fails the change: it is logged with the
// address masked and reported as false.

import { atIst, istDateKey, istParts } from "../modules/ai-pm/clock.js";
import { describeMailError, maskEmailAddress } from "./mask-email.js";

export const IST_TIME_ZONE = "Asia/Kolkata";
const HOUR_MS = 60 * 60 * 1000;
const PM_ROLE = "PROJECT_MANAGER";
const SCOPES = new Set(["CLIENT", "FREELANCER", "BOTH"]);
export const NOTIFIED_STATUSES = Object.freeze(["APPROVED", "REJECTED", "CANCELLED"]);

const text = (value) => String(value ?? "").trim();

/** "YYYY-MM-DD" of a stored @db.Date value (Prisma gives UTC midnight). */
const storedDayKey = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

const readMeta = (description) => {
  if (typeof description !== "string" || !description.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(description);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** The whole-hour IST block of an exact start/end (same rounding as toIstHourBlock). */
const istHourBlockOf = (startsAt, endsAt) => {
  const dayKey = istDateKey(startsAt);
  const dayStart = atIst(dayKey, 0).getTime();
  const startHour = istParts(startsAt).hour;
  const endHour = Math.min(24, Math.max(startHour + 1, Math.ceil((endsAt.getTime() - dayStart) / HOUR_MS)));
  return { dayKey, startHour, endHour };
};

/** When the appointment starts and ends, as instants. Invalid dates when the row has no day. */
export const appointmentWindow = (appointment) => {
  const dayKey = storedDayKey(appointment?.date);
  if (!dayKey) return { startsAt: new Date(Number.NaN), endsAt: new Date(Number.NaN) };
  const startHour = Number(appointment.startHour || 0);
  const endHour = Number(appointment.endHour || startHour + 1);

  const meta = readMeta(appointment.description);
  if (meta?.startsAt && meta?.endsAt) {
    const startsAt = new Date(meta.startsAt);
    const endsAt = new Date(meta.endsAt);
    if (!Number.isNaN(startsAt.getTime()) && !Number.isNaN(endsAt.getTime()) && endsAt > startsAt) {
      const block = istHourBlockOf(startsAt, endsAt);
      if (block.dayKey === dayKey && block.startHour === startHour && block.endHour === endHour) {
        return { startsAt, endsAt };
      }
    }
  }
  return { startsAt: atIst(dayKey, startHour), endsAt: atIst(dayKey, endHour) };
};

const istParts12 = (date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IST_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type) => parts.find((entry) => entry.type === type)?.value || "";
  return {
    day: `${part("weekday")} ${part("day")} ${part("month")}`,
    time: `${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}`,
  };
};

/** "Mon 5 Jan, 3:00 pm to 4:00 pm IST" (India time, whatever the server's time zone is). */
export const formatIstWindow = (startsAt, endsAt) => {
  if (!(startsAt instanceof Date) || Number.isNaN(startsAt.getTime())) return "a time to be confirmed";
  const start = istParts12(startsAt);
  if (!(endsAt instanceof Date) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    return `${start.day}, ${start.time} IST`;
  }
  const end = istParts12(endsAt);
  return end.day === start.day
    ? `${start.day}, ${start.time} to ${end.time} IST`
    : `${start.day}, ${start.time} to ${end.day}, ${end.time} IST`;
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);

/** The meeting's participant scope from its metadata ("CLIENT" | "FREELANCER" | "BOTH"). */
export const appointmentScope = (appointment) => {
  const scope = text(readMeta(appointment?.description)?.participantScope).toUpperCase();
  return SCOPES.has(scope) ? scope : "BOTH";
};

// The client and expert chats show a "Meeting Scheduled" card with a Join button for a message that
// says "meeting" and one of these (ChatArea.jsx / FreelancerChat.jsx).
const looksLikeInviteCard = (value) =>
  /meeting/i.test(value) && ["scheduled", "Invitation", "Join", "Project Sync"].some((word) => value.includes(word));

/**
 * Email and chat text for one status change. Approved: the IST time and "link: <link>"; rejected:
 * declined; cancelled: cancelled. Rejected and cancelled chat texts never look like an invite card
 * (the title is left out when it would make them look like one).
 */
export const buildAppointmentStatusNotice = ({ status, title, projectTitle, startsAt, endsAt, meetingLink = null, scope = "BOTH" }) => {
  const kind = text(status).toUpperCase();
  const meetingTitle = text(title) || "Project meeting";
  const quotedTitle = meetingTitle.replace(/"/g, "'");
  const project = text(projectTitle) || "your project";
  const when = formatIstWindow(startsAt, endsAt);
  const link = text(meetingLink) || null;

  let heading;
  let summary;
  let chatLead;
  if (kind === "APPROVED") {
    heading = "Meeting approved";
    summary = `Your project manager approved the meeting for "${project}".`;
    chatLead = `Meeting approved: "${quotedTitle}" is scheduled for ${when}. ${link ? `Join Meeting link: ${link}` : "The link will be shared here."}`;
  } else if (kind === "REJECTED") {
    heading = "Meeting request declined";
    summary = `Your project manager declined the meeting request for "${project}".`;
    chatLead = `Meeting request declined: "${quotedTitle}" (${when}) was declined. You can book another time.`;
    if (looksLikeInviteCard(chatLead)) chatLead = `Meeting request declined: the request for ${when} was declined. You can book another time.`;
  } else {
    heading = "Meeting cancelled";
    summary = `Your project manager cancelled a meeting for "${project}".`;
    chatLead = `Meeting cancelled: "${quotedTitle}" (${when}) has been cancelled.`;
    if (looksLikeInviteCard(chatLead)) chatLead = `Meeting cancelled: the meeting on ${when} has been cancelled.`;
  }

  const lines = [
    summary,
    `Meeting: ${meetingTitle}`,
    `When: ${when}`,
    ...(kind === "APPROVED" ? [`Link: ${link || "it will be shared in the project chat."}`] : []),
  ];
  const linkHtml = link ? `<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>` : "it will be shared in the project chat.";

  return {
    email: {
      subject: `${heading}: ${meetingTitle}`,
      title: heading,
      text: lines.join("\n"),
      html: `
      <p>${escapeHtml(summary)}</p>
      <p><strong>Meeting:</strong> ${escapeHtml(meetingTitle)}<br />
      <strong>When:</strong> ${escapeHtml(when)}${kind === "APPROVED" ? `<br />
      <strong>Link:</strong> ${linkHtml}` : ""}</p>
    `,
    },
    chat: `[SCOPE:${SCOPES.has(scope) ? scope : "BOTH"}] [Project Manager] ${chatLead}`,
  };
};

const acceptedProposalOf = (project) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  return proposals.find((proposal) => proposal?.status === "ACCEPTED") || null;
};

/** The project chat key the client and expert screens read (same rule as the PM module). */
const projectChatServiceKey = (project) => {
  const proposals = Array.isArray(project?.proposals) ? project.proposals : [];
  const active =
    proposals.find((proposal) => proposal?.status === "ACCEPTED") ||
    proposals.find((proposal) => proposal?.status === "REPLACED") ||
    proposals[0] ||
    null;
  const projectId = text(project?.id);
  const ownerId = text(project?.ownerId);
  const freelancerId = text(active?.freelancerId);
  if (projectId && ownerId && freelancerId) return `CHAT:${projectId}:${ownerId}:${freelancerId}`;
  return projectId ? `project:${projectId}` : "";
};

export const APPOINTMENT_PROJECT_SELECT = Object.freeze({
  id: true,
  title: true,
  ownerId: true,
  managerId: true,
  owner: { select: { id: true, email: true } },
  proposals: {
    where: { status: { in: ["ACCEPTED", "REPLACED"] } },
    select: { freelancerId: true, status: true, freelancer: { select: { id: true, email: true } } },
    orderBy: { createdAt: "desc" },
    take: 5,
  },
});

/**
 * Who gets the email: [{ key: "client" | "freelancer" | "booker", id, email }], one per person,
 * never the actor. The booker always (when not the actor); client / expert by the meeting's scope.
 */
export const appointmentEmailRecipients = ({ appointment, project, scope = "BOTH", actorId = null }) => {
  const ownerId = text(project?.ownerId || project?.owner?.id);
  const expert = acceptedProposalOf(project);
  const expertId = text(expert?.freelancerId || expert?.freelancer?.id);
  const booker = appointment?.bookedBy || null;
  const bookerId = text(appointment?.bookedById || booker?.id);

  const keyOf = (id) => (id && id === ownerId ? "client" : id && id === expertId ? "freelancer" : "booker");
  const people = [
    bookerId ? { id: bookerId, email: booker?.email || null } : null,
    (scope === "CLIENT" || scope === "BOTH") && ownerId ? { id: ownerId, email: project?.owner?.email || null } : null,
    (scope === "FREELANCER" || scope === "BOTH") && expertId ? { id: expertId, email: expert?.freelancer?.email || null } : null,
  ];

  const seen = new Set();
  const recipients = [];
  for (const person of people) {
    if (!person || seen.has(person.id) || (actorId && person.id === String(actorId))) continue;
    seen.add(person.id);
    recipients.push({ key: keyOf(person.id), id: person.id, email: person.email || null });
  }
  return recipients;
};

/**
 * Sends the notices for one status change. Never throws. `deps`: { prisma, sendEmail, logger }.
 * → { email: { client?, freelancer?, booker? }: true when sent, chatMessage: boolean }.
 */
export const notifyAppointmentStatusChange = async ({ deps, appointment, status, actorId = null } = {}) => {
  const logger = deps?.logger || console;
  const notified = { email: {}, chatMessage: false };
  const kind = text(status).toUpperCase();
  if (!appointment || !NOTIFIED_STATUSES.includes(kind) || !appointment.projectId) return notified;

  let project = null;
  try {
    project = await deps.prisma.project.findUnique({
      where: { id: String(appointment.projectId) },
      select: APPOINTMENT_PROJECT_SELECT,
    });
  } catch (error) {
    logger.warn?.(`[Appointments] could not load the project for the status notice: ${error?.message || error}`);
    return notified;
  }
  if (!project) return notified;

  const scope = appointmentScope(appointment);
  const { startsAt, endsAt } = appointmentWindow(appointment);
  const notice = buildAppointmentStatusNotice({
    status: kind,
    title: appointment.title,
    projectTitle: project.title,
    startsAt,
    endsAt,
    meetingLink: appointment.meetingLink,
    scope,
  });

  for (const recipient of appointmentEmailRecipients({ appointment, project, scope, actorId })) {
    if (!recipient.email) {
      notified.email[recipient.key] = false;
      continue;
    }
    try {
      const sent = await deps.sendEmail({ to: recipient.email, ...notice.email, emailKey: "appointment.status" }); // round 4 (E2)
      notified.email[recipient.key] = sent === true;
      if (sent !== true) {
        logger.warn?.(`[Appointments] status email to the ${recipient.key} (${maskEmailAddress(recipient.email)}) was not sent.`);
      }
    } catch (error) {
      notified.email[recipient.key] = false;
      logger.warn?.(
        `[Appointments] status email to the ${recipient.key} (${maskEmailAddress(recipient.email)}) failed: ${describeMailError(error)}`
      );
    }
  }

  try {
    const db = deps.prisma;
    const serviceKey = projectChatServiceKey(project);
    if (serviceKey) {
      let conversation = await db.chatConversation.findFirst({
        where: { service: serviceKey },
        orderBy: { updatedAt: "desc" },
      });
      if (!conversation) {
        conversation = await db.chatConversation.create({
          data: { service: serviceKey, projectTitle: project.title || null, createdById: actorId || null },
        });
      }
      await db.chatMessage.create({
        data: {
          conversationId: conversation.id,
          senderId: actorId || null,
          senderRole: PM_ROLE,
          senderName: "Project Manager",
          role: "user",
          content: notice.chat,
        },
      });
      await db.chatConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
      notified.chatMessage = true;
    }
  } catch (error) {
    logger.error?.(`[Appointments] could not post the status message in the project chat: ${error?.message || error}`);
  }

  return notified;
};
