// Round 6 (R3): the words of three emails the team can now edit in Admin → Emails (catalog.js):
//   account.welcome           (user.service.js, when a new account is verified)
//   account.password_reset    (user.service.js; the link is always in it, even when the team's text leaves {link} out)
//   dispute.meeting_reminder  (cron.service.js, ten minutes before a dispute meeting; the link is always in it)
// Pure, so the tests can check them. Today's words are the defaults: the team's subject / text replace them
// through the email gate (email-gate.js), with the placeholders below.

import { escapeHtml } from "./email-text.js";

const nameOf = (value) => String(value || "").trim() || "there";

/** "1 Jan 2027, 11:00 am IST" (meetings are booked in India time). */
export const formatMeetingTime = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const text = date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${text} IST`;
};

/** The welcome email (placeholders: {name} {role}). */
export const buildWelcomeEmail = ({ to, fullName, role }) => {
  const name = nameOf(fullName);
  const roleText = String(role || "member").trim().toLowerCase() || "member";
  return {
    to,
    subject: "Welcome to the Freelancer platform",
    html: `<p>Hi ${escapeHtml(name)},</p><p>Thanks for joining the platform as a ${escapeHtml(roleText)}!</p>`,
    emailKey: "account.welcome",
    emailVars: { name, role: roleText },
  };
};

/**
 * The dispute meeting reminder: one email per person (the client and the expert never see each other's
 * address). Placeholders: {name} {project} {time} {link}.
 */
export const buildDisputeReminderEmails = ({ projectTitle, meetingDate, link, recipients = [] }) => {
  const project = String(projectTitle || "").trim() || "your project";
  const time = formatMeetingTime(meetingDate);
  const seen = new Set();
  return recipients
    .filter((person) => {
      const email = String(person?.email || "").trim().toLowerCase();
      if (!email || seen.has(email)) return false;
      seen.add(email);
      return true;
    })
    .map((person) => ({
      to: person.email,
      subject: `Meeting Reminder: ${project}`,
      title: "Meeting Reminder",
      html: `
    <p>This is a reminder that your dispute resolution meeting for <strong>${escapeHtml(project)}</strong> is scheduled to start in approximately 10 minutes.</p>
    <div style="background-color: #f3f4f6; padding: 16px; border-radius: 8px; margin: 20px 0;">
        <p style="margin: 0; font-weight: bold;">Time: ${escapeHtml(time)}</p>
        <p style="margin: 10px 0 0 0;"><strong>Link:</strong> <a href="${escapeHtml(link)}" style="color: #2563eb;">Join Meeting</a></p>
        <p style="font-size: 12px; color: #6b7280; margin-top: 5px;">${escapeHtml(link)}</p>
    </div>
    <p>Please join on time to resolve the issue promptly.</p>`,
      emailKey: "dispute.meeting_reminder",
      emailVars: { name: nameOf(person.name), project, time, link },
    }));
};
